import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kindOf, readAndCheck } from '../scripts/lib/files.mjs';
import {
	applyByHand,
	checkByHand,
	isRecent,
	joinLinks,
	linksOf,
	wordsOf
} from '../scripts/lib/links.mjs';

const SHOP = { brand: 'Acme', url: 'https://acme.test' };
const OFD_ID = 'c473a05c-0ab3-57a9-9d62-e091d85f2dea';

/** A product with a color option; each variant is [id, color, size?, available?]. */
const product = (title, variants, change = {}) => ({
	id: title,
	handle: title,
	title,
	type: 'Filament',
	url: `https://acme.test/products/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
	body: '',
	options: ['Color', 'Size'],
	variants: variants.map(([id, color, size = '1.75mm / 1kg', available = true]) => ({
		id,
		sku: '',
		values: [color, size],
		link: `?variant=${id}`,
		available
	})),
	...change
});
const record = (product, color, change = {}) => ({
	id: `${product}/${color}`,
	source: 'ofd',
	brand: 'Acme',
	material: 'PLA',
	product,
	color,
	...change
});
const linkOf = (products, r, shop = SHOP) => linksOf(shop, products, [r]).get(r.id);

test('words: case, accents, signs, sizes and spellings do not matter; a plus does', () => {
	const key = (s) => [...wordsOf(s)].sort().join(' ');
	assert.equal(key('PolyLite™ PLA'), key('polylite pla'));
	assert.equal(key('High-Speed PLA Gray 1.75mm 1kg'), key('HS PLA Grey'));
	assert.equal(key('PLA Plus'), key('PLA+'));
	assert.notEqual(key('PLA+'), key('PLA'));
	assert.notEqual(key('PLA+ 2.0'), key('PLA+'));
	assert.equal(key('Crème'), 'creme');
	assert.equal(key('黑色'), '黑色');
});

test('a color is linked by its variant, whichever side names the line', () => {
	const shop = [
		product('Acme Matte PLA Filament', [
			['1', 'Matte Black'],
			['2', 'Matte White']
		]),
		product('Acme PLA Filament', [
			['3', 'Black'],
			['4', 'White']
		])
	];
	const matte = 'https://acme.test/products/acme-matte-pla-filament';
	assert.deepEqual(linkOf(shop, record('PLA Matte', 'White')), {
		page: matte,
		color_url: `${matte}?variant=2`
	});
	const spoolman = record('PLA', 'Matte Black', { source: 'spoolmandb' });
	assert.equal(linkOf(shop, spoolman).color_url, `${matte}?variant=1`);
	assert.equal(
		linkOf(shop, record('PLA', 'Black')).color_url,
		'https://acme.test/products/acme-pla-filament?variant=3'
	);
});

test('another product line or material is never linked', () => {
	const shop = [
		product('Acme PLA Filament', [
			['1', 'Black'],
			['2', 'White']
		])
	];
	const abs = product('Acme ABS Filament', [
		['3', 'Black'],
		['4', 'White']
	]);
	shop.push(abs);
	for (const r of [
		record('PLA Silk', 'Black'),
		record('PLA+', 'Black'),
		record('PETG', 'Black', { material: 'PETG' }),
		record('PLA', 'Silk Black', { source: 'spoolmandb' }),
		record('PLA-GF12', 'Black', { source: 'spoolmandb', material: 'PLA-GF12' }),
		record('PC+ABS', 'Black', { source: 'spoolmandb', material: 'PC-ABS' }),
		record('PLA', 'Black', { brand: 'Other' })
	]) {
		assert.equal(linkOf(shop, r), undefined, `${r.brand} ${r.product} ${r.color}`);
	}
});

test('a color the page does not list gives the page, only when it sells several colors', () => {
	const several = product('Acme PLA Filament', [
		['1', 'Black'],
		['2', 'White']
	]);
	assert.deepEqual(linkOf([several], record('PLA', 'Red')), { page: several.url });
	const one = product('Acme PLA Filament', [['1', 'Black']]);
	assert.equal(linkOf([one], record('PLA', 'Red')), undefined);
});

test('a page that names no material is not offered for a color it does not list', () => {
	const refill = product('Acme Refill Filament 1KG, Refill Freely', [
		['1', 'PLA Black'],
		['2', 'PETG White']
	]);
	assert.equal(linkOf([refill], record('PLA', 'Red', { source: 'spoolmandb' })), undefined);
});

test('a single 1.75 mm spool comes first, then one in stock; sold out still links', () => {
	const p = product('Acme PLA Filament', [
		['1', 'Black', '2.85mm / 1kg'],
		['2', 'Black', '1.75mm / 5kg'],
		['3', 'Black', '1.75mm / 1kg', false],
		['4', 'Black', '1.75mm / 1kg'],
		['5', 'White', '1.75mm / 1kg', false]
	]);
	assert.match(linkOf([p], record('PLA', 'Black')).color_url, /variant=4$/);
	assert.match(linkOf([p], record('PLA', 'White')).color_url, /variant=5$/);
	const bulk = product('Acme PLA Filament 10 kg', [
		['8', 'Black', ''],
		['9', 'White', '']
	]);
	assert.match(linkOf([bulk, p], record('PLA', 'Black')).color_url, /variant=4$/);
});

test('two colors of one page with the same words give the page only', () => {
	const p = product('Acme Silk PLA Filament', [
		['1', 'Black White'],
		['2', 'White Black']
	]);
	assert.deepEqual(linkOf([p], record('Silk PLA', 'Black-White')), { page: p.url });
});

test('a product page for one color, with the color in its title', () => {
	const p = product('Navy Blue PLA Filament', [['1', '']], {
		options: ['Size'],
		variants: [{ id: '1', sku: '', values: ['1.75mm - 1KG'], link: '?variant=1' }]
	});
	assert.deepEqual(linkOf([p], record('PLA', 'Navy Blue')), { page: p.url, color_url: p.url });
	assert.equal(linkOf([p], record('PLA', 'Navy')), undefined);
});

test("a shop's other brands keep their name as the product line", () => {
	const shop = { ...SHOP, brands: ['AcmeLite'] };
	const products = [
		product('AcmeLite PLA Filament', [
			['1', 'Red'],
			['2', 'Blue']
		]),
		product('Acme PLA Filament', [
			['3', 'Red'],
			['4', 'Blue']
		])
	];
	assert.match(
		linkOf(products, record('PLA', 'Red', { brand: 'AcmeLite' }), shop).color_url,
		/variant=1$/
	);
	assert.match(linkOf(products, record('AcmeLite PLA', 'Red'), shop).color_url, /variant=1$/);
	assert.match(linkOf(products, record('PLA', 'Red'), shop).color_url, /variant=3$/);
});

const link = (n, checked) => ({ page: `https://acme.test/products/${n}`, checked });
const many = (n, checked) =>
	Object.fromEntries(Array.from({ length: n }, (_, i) => [`id${i}`, link(i, checked)]));

test('a shop that was read gives only its new links', () => {
	const { links, notes } = joinLinks(
		[{ shop: SHOP, links: new Map([['a', { page: 'https://acme.test/products/a' }]]) }],
		{ b: link('b', '2027-01-04') },
		new Set(['a', 'b']),
		'2027-01-11'
	);
	assert.deepEqual(links, { a: link('a', '2027-01-11') });
	assert.deepEqual(notes, []);
});

test('a shop that failed keeps its links, with their date, for 28 days', () => {
	const previous = {
		kept: link('kept', '2027-01-04'),
		old: link('old', '2027-01-03'),
		gone: link('gone', '2027-01-04'),
		other: { page: 'https://other.test/products/x', checked: '2027-01-04' }
	};
	const { links, notes } = joinLinks(
		[{ shop: SHOP, failed: 'HTTP 403' }],
		previous,
		new Set(['kept', 'old', 'other']),
		'2027-02-01'
	);
	assert.deepEqual(links, { kept: previous.kept });
	assert.deepEqual(notes, ['Acme: HTTP 403; kept 1 earlier links']);
});

test('a shop that suddenly gives under half its links counts as failed', () => {
	const previous = many(10, '2027-01-04');
	const ids = new Set(Object.keys(previous));
	const some = (n) => new Map(Object.entries(previous).slice(0, n));
	const few = joinLinks([{ shop: SHOP, links: some(4) }], previous, ids, '2027-01-11');
	assert.deepEqual(few.links, previous);
	assert.match(few.notes[0], /only 4 links, down from 10/);
	const half = joinLinks([{ shop: SHOP, links: some(5) }], previous, ids, '2027-01-11');
	assert.equal(Object.keys(half.links).length, 5);
});

test('links are reused only while they are recent; no date is not', () => {
	const now = new Date('2027-01-11T10:00:00Z');
	assert.equal(isRecent('2027-01-06T10:00:00Z', 6, now), true);
	assert.equal(isRecent('2027-01-05T10:00:00Z', 6, now), false);
	assert.equal(isRecent(null, 6, now), false);
	assert.equal(isRecent(undefined, 6, now), false);
});

test('links set or blocked by hand win', () => {
	const links = {
		a: { ...link('a', '2027-01-04'), color_url: 'https://acme.test/products/a?variant=1' },
		b: link('b', '2027-01-04')
	};
	const out = applyByHand(
		links,
		{
			a: { block: 'color', reason: 'x' },
			b: { block: 'all', reason: 'x' },
			c: { page: 'https://acme.test/products/c', reason: 'x' },
			d: { block: 'color', reason: 'x' }
		},
		'2027-01-11'
	);
	assert.deepEqual(out, { a: link('a', '2027-01-04'), c: link('c', '2027-01-11') });
	assert.ok(links.a.color_url, 'the links given are not changed');
});

test('data/links.json: its kind, and what is checked', () => {
	assert.equal(kindOf('data/links.json'), 'links');
	const fields = (obj) => checkByHand(obj, 'data/links.json').map((p) => p.field);
	const ok = { page: 'https://acme.test/a', reason: 'The shop renamed it.' };
	assert.deepEqual(fields({ [OFD_ID]: ok, 'spoolmandb:acme_pla_red': ok }), []);
	assert.deepEqual(fields({ 'rollcall:data/additions/acme/red.json': ok }), []);
	assert.deepEqual(fields([]), ['(file)']);
	assert.deepEqual(fields({ red: ok }), ['red']);
	assert.deepEqual(fields({ [OFD_ID]: { page: ok.page } }), [`${OFD_ID}.reason`]);
	assert.deepEqual(fields({ [OFD_ID]: { reason: 'x' } }), [`${OFD_ID}.page`]);
	assert.deepEqual(fields({ [OFD_ID]: { block: 'some', reason: 'x' } }), [`${OFD_ID}.block`]);
	assert.deepEqual(fields({ [OFD_ID]: { ...ok, block: 'all' } }), [`${OFD_ID}.block`]);
	assert.deepEqual(fields({ [OFD_ID]: { ...ok, note: 'x' } }), [`${OFD_ID}.note`]);
	for (const page of [
		'http://acme.test/a',
		'acme.test',
		'https://www.amazon.com/dp/B0',
		'https://amazon.co.uk/dp/B0',
		'https://amzn.to/x',
		'https://a.co/x'
	]) {
		assert.deepEqual(fields({ [OFD_ID]: { page, reason: 'x' } }), [`${OFD_ID}.page`], page);
	}
});

test("the repository's own data/links.json is fine", () => {
	const file = new URL('../data/links.json', import.meta.url);
	assert.deepEqual(readAndCheck('data/links.json').problems, []);
	assert.ok(JSON.parse(readFileSync(file, 'utf8')));
});
