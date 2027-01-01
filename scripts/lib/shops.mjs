// Reads a brand's shop: Shopify's public products.json or the WooCommerce
// Store API. Both are turned into the same small shape (ShopProduct), which
// is all the shop watch looks at. Only public JSON is read, one request at a
// time with a pause between them, and a shop whose robots.txt disallows the
// path is not read at all.

export const USER_AGENT = 'rollcalldb-shop-watch (+https://github.com/tronyx/rollcalldb)';
export const PAUSE_MS = 1000;
const TIMEOUT_MS = 30_000;
// A shop with more pages than this is not a filament shop the watch can use.
const MAX_PAGES = 40;

/**
 * @typedef {{ id: string, sku: string, values: string[], link?: string,
 *   available?: boolean }} ShopVariant `link` is what opens the variant, after the product's address
 * @typedef {{ id: string, handle: string, title: string, type: string, url: string,
 *   body: string, options: string[], variants: ShopVariant[],
 *   description_diameters?: number[] }} ShopProduct
 * @typedef {{ brand: string, url: string, platform: 'shopify' | 'woocommerce' }} ShopRef
 */

const PATHS = {
	shopify: (page) => `/products.json?limit=250&page=${page}`,
	woocommerce: (page) => `/wp-json/wc/store/v1/products?per_page=100&page=${page}`
};

/**
 * Whether robots.txt lets any user agent fetch the path: the rules under
 * `User-agent: *`, longest matching rule wins, Allow wins a tie. `*` in a
 * rule matches anything and `$` ends it. No rules means allowed.
 * @param {string} robots
 * @param {string} path
 */
export function robotsAllows(robots, path) {
	const rules = [];
	let inStar = false;
	let lastWasAgent = false;
	for (const raw of String(robots ?? '').split(/\r?\n/)) {
		const line = raw.replace(/#.*/, '').trim();
		const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
		if (!m) continue;
		const field = m[1].toLowerCase();
		const value = m[2].trim();
		if (field === 'user-agent') {
			// Consecutive User-agent lines share one group.
			if (!lastWasAgent) inStar = false;
			if (value === '*') inStar = true;
			lastWasAgent = true;
			continue;
		}
		lastWasAgent = false;
		if (!inStar || (field !== 'allow' && field !== 'disallow') || value === '') continue;
		rules.push({ allow: field === 'allow', pattern: value });
	}
	let best = null;
	for (const rule of rules) {
		if (!ruleMatches(rule.pattern, path)) continue;
		if (
			best === null ||
			rule.pattern.length > best.pattern.length ||
			(rule.pattern.length === best.pattern.length && rule.allow)
		) {
			best = rule;
		}
	}
	return best === null || best.allow;
}

function ruleMatches(pattern, path) {
	const anchored = pattern.endsWith('$');
	const body = anchored ? pattern.slice(0, -1) : pattern;
	const re = body
		.split('*')
		.map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
		.join('.*');
	return new RegExp(`^${re}${anchored ? '$' : ''}`).test(path);
}

const str = (v) => (v === null || v === undefined ? '' : String(v));

/** Shopify's products.json product as a ShopProduct. */
export function fromShopify(p, base) {
	const options = (p.options ?? []).map((o) => str(o.name).trim());
	return {
		id: str(p.id),
		handle: str(p.handle),
		title: str(p.title).trim(),
		type: str(p.product_type).trim(),
		url: `${base}/products/${str(p.handle)}`,
		body: str(p.body_html),
		options,
		variants: (p.variants ?? []).map((v) => ({
			id: str(v.id),
			sku: str(v.sku).trim(),
			values: options.map((_, i) => str(v[`option${i + 1}`]).trim()),
			link: `?variant=${str(v.id)}`,
			...(typeof v.available === 'boolean' ? { available: v.available } : {})
		}))
	};
}

const decodeEntities = (s) =>
	str(s)
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&quot;/g, '"')
		.replace(/&#039;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&');

/** What selects a WooCommerce variation on its page: one parameter per attribute. */
function variationLink(variation, attrs) {
	const query = new URLSearchParams();
	for (const x of variation.attributes ?? []) {
		const name = decodeEntities(x.name).trim();
		const attr = attrs.find((a) => decodeEntities(a.name).trim() === name);
		const key = str(attr?.taxonomy) || name.toLowerCase().replace(/\s+/g, '-');
		if (str(x.value)) query.set(`attribute_${key}`, str(x.value));
	}
	return query.size > 0 ? `?${query}` : '';
}

/**
 * The WooCommerce Store API's product as a ShopProduct. Its variations only
 * carry ids and attribute values, which is all the watch needs; a product
 * without variations is one variant.
 */
export function fromWooCommerce(p) {
	const attrs = (p.attributes ?? []).filter((a) => a.has_variations !== false);
	const options = attrs.map((a) => decodeEntities(a.name).trim());
	const variations = p.variations ?? [];
	const variants =
		variations.length > 0
			? variations.map((v) => ({
					id: str(v.id),
					sku: '',
					values: attrs.map((a) => {
						const hit = (v.attributes ?? []).find(
							(x) => decodeEntities(x.name).trim() === decodeEntities(a.name).trim()
						);
						const slug = str(hit?.value);
						const term = (a.terms ?? []).find((t) => t.slug === slug);
						return decodeEntities(term?.name ?? slug).trim();
					}),
					link: variationLink(v, attrs)
				}))
			: [
					{
						id: str(p.id),
						sku: str(p.sku).trim(),
						values: attrs.map((a) => decodeEntities(a.terms?.[0]?.name ?? '').trim()),
						link: ''
					}
				];
	return {
		id: str(p.id),
		handle: str(p.slug),
		title: decodeEntities(p.name).trim(),
		type: (p.categories ?? []).map((c) => decodeEntities(c.name)).join(', '),
		url: str(p.permalink),
		body: `${str(p.short_description)}\n${str(p.description)}`,
		options,
		variants
	};
}

/** A shop's products from its saved answer: products.json, or the Store API's list. */
export function savedProducts(shop, json) {
	return shop.platform === 'shopify'
		? (json.products ?? []).map((p) => fromShopify(p, shop.url.replace(/\/+$/, '')))
		: json.map(fromWooCommerce);
}

async function getText(url, fetchImpl) {
	const res = await fetchImpl(url, {
		headers: { 'user-agent': USER_AGENT, accept: 'application/json, text/plain;q=0.9' },
		redirect: 'follow',
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	return {
		status: res.status,
		type: res.headers.get('content-type') ?? '',
		text: await res.text()
	};
}

/**
 * Every product the shop lists, in its order. Throws with a short reason when
 * the shop can't be read, so the caller can skip it for the week.
 * @param {ShopRef} shop
 * @param {{ fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void> }} [io]
 * @returns {Promise<ShopProduct[]>}
 */
export async function fetchShop(shop, io = {}) {
	const fetchImpl = io.fetchImpl ?? fetch;
	const sleep = io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
	const base = shop.url.replace(/\/+$/, '');
	const pathFor = PATHS[shop.platform];
	if (!pathFor) throw new Error(`unknown platform "${shop.platform}"`);

	// A robots.txt that can't be read counts as allowing everything.
	let robots = '';
	try {
		const r = await getText(`${base}/robots.txt`, fetchImpl);
		if (r.status === 200) robots = r.text;
	} catch {
		robots = '';
	}
	if (!robotsAllows(robots, pathFor(1))) throw new Error('robots.txt disallows the product list');

	const products = [];
	for (let page = 1; page <= MAX_PAGES; page++) {
		await sleep(PAUSE_MS);
		const r = await getText(`${base}${pathFor(page)}`, fetchImpl);
		if (r.status !== 200) throw new Error(`page ${page} answered HTTP ${r.status}`);
		let json;
		try {
			json = JSON.parse(r.text);
		} catch {
			throw new Error(`page ${page} is not JSON`);
		}
		const list = shop.platform === 'shopify' ? json?.products : json;
		if (!Array.isArray(list)) throw new Error(`page ${page} has no product list`);
		if (list.length === 0) return products;
		for (const p of list) {
			products.push(shop.platform === 'shopify' ? fromShopify(p, base) : fromWooCommerce(p));
		}
	}
	throw new Error(`more than ${MAX_PAGES} pages`);
}
