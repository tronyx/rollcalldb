import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	PAUSE_MS,
	USER_AGENT,
	fetchShop,
	fromShopify,
	fromWooCommerce,
	robotsAllows
} from '../scripts/lib/shops.mjs';

const shopifyProduct = (change = {}) => ({
	id: 101,
	title: 'Overture Matte PLA 3D Printer Filament 1.75mm',
	handle: 'overture-matte-pla',
	product_type: '3D Printer Filament',
	body_html: '<p>Nozzle: 190-230°C</p>',
	options: [{ name: 'Color' }, { name: 'Weight' }],
	variants: [
		{ id: 1, sku: 'M-BLK', option1: 'Black', option2: '1 kg', option3: null, price: '19.99' },
		{ id: 2, sku: 'M-WHT', option1: 'White', option2: '1 kg', option3: null, price: '19.99' }
	],
	...change
});

/** A fetch that serves fixed answers by path and records what was asked. */
function fakeFetch(answers) {
	const asked = [];
	const impl = async (url, init) => {
		const path = new URL(url).pathname + new URL(url).search;
		asked.push({ path, init });
		const a = answers[path] ?? answers['*'];
		if (a instanceof Error) throw a;
		const [status, body, type = 'application/json'] = a ?? [404, 'not found', 'text/html'];
		return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
			status,
			headers: { 'content-type': type }
		});
	};
	return { impl, asked };
}
const noSleep = async () => {};

test('robots.txt: only the * group counts, the longest rule wins, Allow wins a tie', () => {
	assert.equal(robotsAllows('', '/products.json'), true);
	assert.equal(robotsAllows('User-agent: *\nDisallow: /products', '/products.json?page=1'), false);
	assert.equal(robotsAllows('User-agent: Googlebot\nDisallow: /', '/products.json'), true);
	assert.equal(
		robotsAllows('User-agent: *\nDisallow: /\nAllow: /products.json', '/products.json?limit=250'),
		true
	);
	assert.equal(robotsAllows('User-agent: *\nDisallow: /*.json$', '/products.json'), false);
	assert.equal(robotsAllows('User-agent: *\nDisallow: /*.json$', '/products.json?limit=250'), true);
	assert.equal(robotsAllows('User-agent: *\nDisallow: /*.json', '/products.json?x'), false);
	assert.equal(
		robotsAllows('User-agent: bot\nUser-agent: *\nDisallow: /wp-json/', '/wp-json/wc/store'),
		false
	);
	assert.equal(robotsAllows('User-agent: *\nDisallow:', '/products.json'), true);
});

test('a Shopify product keeps names, options and variant values, not prices', () => {
	const p = fromShopify(shopifyProduct(), 'https://overture3d.com');
	assert.equal(p.id, '101');
	assert.equal(p.url, 'https://overture3d.com/products/overture-matte-pla');
	assert.deepEqual(p.options, ['Color', 'Weight']);
	assert.deepEqual(p.variants, [
		{ id: '1', sku: 'M-BLK', values: ['Black', '1 kg'], link: '?variant=1' },
		{ id: '2', sku: 'M-WHT', values: ['White', '1 kg'], link: '?variant=2' }
	]);
	assert.equal(p.type, '3D Printer Filament');
});

test('a WooCommerce product reads its variations through the attribute terms', () => {
	const p = fromWooCommerce({
		id: 7,
		name: 'PETG Hyper Speed &#8211; Pastel',
		slug: 'petg-hs-pastel',
		permalink: 'https://azurefilm.com/product/petg-hs-pastel/',
		short_description: '<p>Short</p>',
		description: '<p>Long</p>',
		categories: [{ name: 'PETG' }],
		attributes: [
			{
				name: 'Color',
				taxonomy: 'pa_color',
				has_variations: true,
				terms: [
					{ name: 'Pastel Mint', slug: 'pastel-mint' },
					{ name: 'Pastel Pink', slug: 'pastel-pink' }
				]
			},
			{ name: 'Brand', has_variations: false, terms: [{ name: 'AzureFilm', slug: 'azurefilm' }] }
		],
		variations: [
			{ id: 71, attributes: [{ name: 'Color', value: 'pastel-pink' }] },
			{ id: 72, attributes: [{ name: 'Color', value: 'pastel-mint' }] }
		]
	});
	assert.equal(p.title, 'PETG Hyper Speed – Pastel');
	assert.deepEqual(p.options, ['Color']);
	assert.deepEqual(
		p.variants.map((v) => v.values[0]),
		['Pastel Pink', 'Pastel Mint']
	);
	assert.equal(p.url, 'https://azurefilm.com/product/petg-hs-pastel/');
	assert.equal(p.variants[0].link, '?attribute_pa_color=pastel-pink');
});

test('a WooCommerce product without variations is one variant', () => {
	const p = fromWooCommerce({
		id: 8,
		name: 'PLA Black',
		sku: 'PLA-B',
		attributes: [{ name: 'Weight', terms: [{ name: '1 kg', slug: '1-kg' }] }],
		variations: []
	});
	assert.deepEqual(p.variants, [{ id: '8', sku: 'PLA-B', values: ['1 kg'], link: '' }]);
});

test('fetchShop reads every page until an empty one, with a pause and the user agent', async () => {
	const { impl, asked } = fakeFetch({
		'/robots.txt': [200, 'User-agent: *\nDisallow: /cart', 'text/plain'],
		'/products.json?limit=250&page=1': [200, { products: [shopifyProduct()] }],
		'/products.json?limit=250&page=2': [200, { products: [shopifyProduct({ id: 102 })] }],
		'/products.json?limit=250&page=3': [200, { products: [] }]
	});
	const pauses = [];
	const products = await fetchShop(
		{ brand: 'Overture', url: 'https://overture3d.com/', platform: 'shopify' },
		{ fetchImpl: impl, sleep: async (ms) => pauses.push(ms) }
	);
	assert.deepEqual(
		products.map((p) => p.id),
		['101', '102']
	);
	assert.deepEqual(pauses, [PAUSE_MS, PAUSE_MS, PAUSE_MS]);
	assert.ok(asked.every((a) => a.init.headers['user-agent'] === USER_AGENT));
	assert.ok(!USER_AGENT.includes('@'));
});

test('fetchShop stops on robots.txt, an HTTP error or an answer that is not JSON', async () => {
	const shop = { brand: 'X', url: 'https://x.test', platform: 'shopify' };
	const robots = fakeFetch({
		'/robots.txt': [200, 'User-agent: *\nDisallow: /products', 'text/plain']
	});
	await assert.rejects(fetchShop(shop, { fetchImpl: robots.impl, sleep: noSleep }), /robots\.txt/);
	assert.equal(robots.asked.length, 1);

	const http = fakeFetch({ '/products.json?limit=250&page=1': [503, 'busy', 'text/plain'] });
	await assert.rejects(fetchShop(shop, { fetchImpl: http.impl, sleep: noSleep }), /HTTP 503/);

	const html = fakeFetch({ '/products.json?limit=250&page=1': [200, '<html>', 'text/html'] });
	await assert.rejects(fetchShop(shop, { fetchImpl: html.impl, sleep: noSleep }), /not JSON/);

	const shape = fakeFetch({ '/products.json?limit=250&page=1': [200, { items: [] }] });
	await assert.rejects(
		fetchShop(shop, { fetchImpl: shape.impl, sleep: noSleep }),
		/no product list/
	);
});

test('a robots.txt that cannot be read counts as allowing the shop', async () => {
	const { impl } = fakeFetch({
		'/robots.txt': new Error('network down'),
		'/wp-json/wc/store/v1/products?per_page=100&page=1': [200, []]
	});
	const products = await fetchShop(
		{ brand: 'X', url: 'https://x.test', platform: 'woocommerce' },
		{ fetchImpl: impl, sleep: noSleep }
	);
	assert.deepEqual(products, []);
});

test('watch/shops.json: every shop is complete and its patterns compile', () => {
	const shops = JSON.parse(readFileSync(new URL('../watch/shops.json', import.meta.url), 'utf8'));
	const brands = new Set();
	for (const s of shops) {
		assert.equal(typeof s.brand, 'string', JSON.stringify(s));
		assert.ok(!brands.has(s.brand.toLowerCase()), `${s.brand} is listed twice`);
		brands.add(s.brand.toLowerCase());
		assert.match(s.url, /^https:\/\/[^/]+$/, s.brand);
		assert.ok(['shopify', 'woocommerce'].includes(s.platform), s.brand);
		assert.equal(typeof s.enabled, 'boolean', s.brand);
		if (!s.enabled) assert.equal(typeof s.note, 'string', `${s.brand} is off without a note`);
		for (const key of ['include', 'exclude', 'colorOption', 'strip', 'hexInBody']) {
			if (s[key] !== undefined)
				assert.doesNotThrow(() => new RegExp(s[key], 'i'), `${s.brand} ${key}`);
		}
		for (const t of [s.title ?? []].flat()) {
			assert.doesNotThrow(() => new RegExp(t, 'i'), `${s.brand} title`);
		}
		if (s.links !== undefined) assert.equal(typeof s.links, 'boolean', s.brand);
		if (s.brands !== undefined)
			assert.ok(
				s.brands.every((b) => typeof b === 'string'),
				s.brand
			);
		if (s.diameter !== undefined) assert.ok([1.75, 2.85, 3].includes(s.diameter), s.brand);
	}
});
