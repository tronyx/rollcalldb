// Finds each catalog filament's page in its maker's shop, without fetching or
// writing anything: which product and color of the shop a record is, the link
// that opens it, and how new links join the ones published before.
//
// A link to the wrong color is worse than none, so names have to say exactly
// the same thing: the same set of words once the brand, sizes and words such
// as "filament" are left out ("PLA Matte" / "Black" is "Matte PLA" / "Matte
// Black", and neither is "PLA" / "Black"). Nothing is matched by likeness.

import {
	cleanColor,
	diametersIn,
	isCandidate,
	materialOf,
	productFromTitle,
	tidyColor
} from './shopParse.mjs';

/**
 * @typedef {import('./shops.mjs').ShopProduct} ShopProduct
 * @typedef {import('./shopParse.mjs').ShopRules & { url: string, brands?: string[] }} Shop
 * @typedef {{ id: string, source: string, brand: string, material: string,
 *   product: string, color: string }} CatalogRecord
 * @typedef {{ page: string, color_url?: string, checked: string }} Link
 * @typedef {{ page?: string, color_url?: string, block?: 'all' | 'color', reason: string }} HandLink
 * @typedef {{ path: string, field: string, message: string }} Problem
 */

/** A shop that can't be read keeps its links this long after they were last checked. */
export const KEEP_DAYS = 28;
/** A shop giving under half of this many links or more is taken as broken, not emptied. */
const SHRINK_MIN = 10;

const DEFAULT_COLOR_OPTION = '^(colou?rs?|filament colou?r|colou?r code|kolor|farbe)$';
const MATERIAL_WORDS =
	'filament|\\b(?:PLA|PETG|PCTG|ABS|ASA|TPU|PA\\d*|PC|PEBA|HIPS|PVA|PVB|PEI|PEEK)\\b';

/** The words of a name that say which filament it is, each once. */
export function wordsOf(text) {
	return new Set(
		String(text ?? '')
			.replace(/[™®©]/g, ' ')
			.normalize('NFKD')
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.replace(/['’`]/g, '')
			.replace(/high[\s-]*speed/g, ' hs ')
			.replace(/carbon[\s-]*fib(?:er|re)/g, ' cf ')
			.replace(/glass[\s-]*fib(?:er|re)/g, ' gf ')
			.replace(/glow[\s-]*in[\s-]*(?:the[\s-]*)?dark/g, ' glow ')
			.replace(/\bht(pla|petg)/g, 'ht $1')
			.replace(/\bvoxel(?=pla|petg)/g, 'voxel ')
			.replace(/\b(pla|petg|abs|asa|tpu)\s*(?:\+(?![a-z])|plus\b)/g, ' $1plus ')
			.replace(/\bgray\b/g, 'grey')
			.replace(/\b\d+(?:[.,]\d+)?\s*(?:mm|kg|g|lbs?)\b/g, ' ')
			.replace(
				/\b(?:filaments?|3d|printer|printing|spools?|reusable|refills?|colou?rs?|with|and|for)\b/g,
				' '
			)
			// "PLA+ 2.0" is not "PLA+ 2".
			.replace(/(\d)\.(\d)/g, '$1p$2')
			.split(/[^\p{L}\p{N}]+/u)
			.filter(Boolean)
	);
}

const keyOf = (words) => [...words].sort().join(' ');
const nameKey = (s) =>
	String(s)
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, '');
const isMaterial = (word) => materialOf(word.replace(/plus$/, '+')) !== null;

/** Without the brand's own words, except one that is a material ("Voxel PLA"). */
function withoutBrand(words, brand) {
	const out = new Set(words);
	for (const w of wordsOf(brand)) if (!isMaterial(w)) out.delete(w);
	return out;
}

// Words that name a kind of filament rather than a color. A page is only
// offered for a color it doesn't list when none of them is left unexplained:
// "Silk Red" has no page in a shop that only has plain PLA.
const LINE_WORDS =
	/^(?:silk|matte|hs|[cg]f\d*|filled|plus|basic|pro|professional|glow|galaxy|marble|wood|rainbow|translucent|transparent|tough|lite|easy|rapid|rapido|luminous|metallic|metal|sparkle|glitter|twinkling|dual|tri|triple|gradient|\w+plus|hf|ht|starlight|satin|neon|pastel|\d+p\d+|crystal|recycled|eco|rock|speed|high|fiber|super|standard|prime|original|extrafill|meta|classic|antistring|burnt|titanium|polylite|panchroma|polyterra|polymax|polysonic|fiberon|aero|cope|air|cream|\d+[ad])$/;

// Ten spools, a 5 kg reel or an offer page: the same filament, not the page to open first.
const BULK =
	/\b(?:[2-9]|\d\d+)(?:\.\d+)?\s*kg\b|price per spool|minimum order|master reel|special offers|\bpack\b|bundle sale/i;

/**
 * One variant of a product as something to link to.
 * @typedef {{ page: string, colorUrl: string, words: Set<string>, pageWords: Set<string> | null,
 *   rawColor: string, colors: number, rank: number }} Offer
 */

/** @param {Shop} shop @param {ShopProduct[]} products @returns {Offer[]} */
export function offersOf(shop, products) {
	const colorOption = new RegExp(shop.colorOption ?? DEFAULT_COLOR_OPTION, 'i');
	const include = [shop.include ?? 'filament', MATERIAL_WORDS].join('|');
	const offers = [];
	for (const p of products) {
		if (!p.url.startsWith('https://') || !isCandidate({ ...shop, include }, p)) continue;
		const colorAt = p.options.findIndex((name) => colorOption.test(name.trim()));
		const line = productFromTitle(p.title.replace(/"/g, ' '), shop.brand, shop.strip);
		// With no color option the title holds the color, so all of it counts.
		const name =
			colorAt >= 0
				? line
				: p.title
						.replace(/\bAMS Compatible\b/i, ' ')
						.replace(/\|.*$/, ' ')
						.replace(/\((?!pro\)).*?\)/gi, ' ');
		const pageWords = withoutBrand(wordsOf(name), shop.brand);
		const colorOf = (v) =>
			colorAt >= 0 ? tidyColor(cleanColor(v.values[colorAt] ?? ''), materialOf(line) ?? '~') : '';
		const colors = new Set(p.variants.map((v) => colorOf(v).toLowerCase())).size;
		for (const v of p.variants) {
			if (v.values.some((x) => /\bcoils?\b|\bsamples?\b/i.test(x))) continue;
			const color = colorOf(v);
			if (colorAt >= 0 && !color) continue;
			const text = `${p.title} ${v.values.join(' / ')}`;
			const diameters = [diametersIn(v.values.join(' / ')), diametersIn(p.title)].find(
				(d) => d.length > 0
			);
			offers.push({
				page: p.url,
				colorUrl: p.variants.length > 1 ? `${p.url}${v.link ?? ''}` : p.url,
				words: new Set([...pageWords, ...withoutBrand(wordsOf(color), shop.brand)]),
				// A page that names no material ("Refill Filament") could be any filament's.
				pageWords: colorAt >= 0 && [...pageWords].some(isMaterial) ? pageWords : null,
				rawColor: color.toLowerCase(),
				colors,
				rank:
					(BULK.test(text) ? 0 : 16) +
					(!diameters || diameters.includes(1.75) ? 8 : 0) +
					(v.available === false ? 0 : 4) +
					(/\brefills?\b/i.test(text) ? 0 : 2)
			});
		}
	}
	return offers;
}

/** The words of a catalog record: all of them, and the ones of its product line. */
function recordWords(shop, r) {
	// "PolyLite" and "Panchroma" are lines of Polymaker's shop, and brands in a catalog.
	const line = nameKey(r.brand) === nameKey(shop.brand) ? '' : `${r.brand} `;
	const product = withoutBrand(wordsOf(line + r.product), shop.brand);
	const color = withoutBrand(wordsOf(r.color), shop.brand);
	if (![...product, ...color].some(isMaterial)) {
		for (const w of wordsOf(r.material)) product.add(w);
	}
	return { all: new Set([...product, ...color]), product };
}

const best = (offers) => offers.reduce((a, b) => (b.rank > a.rank ? b : a));

/**
 * The links one shop gives: for each record of its brands, the page and, when
 * the shop has exactly that color, the link that opens it.
 * @param {Shop} shop
 * @param {ShopProduct[]} products
 * @param {CatalogRecord[]} records
 * @returns {Map<string, { page: string, color_url?: string }>} by record id
 */
export function linksOf(shop, products, records) {
	const offers = offersOf(shop, products);
	const byWords = Map.groupBy(offers, (o) => keyOf(o.words));
	// Only pages with a choice of colors: a page for one color would show the wrong one.
	const pages = [
		...Map.groupBy(
			offers.filter((o) => o.pageWords && o.colors > 1),
			(o) => keyOf(o.pageWords)
		)
	].map(([key, list]) => ({ key, words: list[0].pageWords, list }));
	const brands = new Set([shop.brand, ...(shop.brands ?? [])].map(nameKey));

	const links = new Map();
	for (const r of records) {
		if (!brands.has(nameKey(r.brand))) continue;
		const { all, product } = recordWords(shop, r);
		const same = byWords.get(keyOf(all));
		if (same) {
			const pick = best(same);
			// Two colors of one page with the same words ("Black White" and
			// "White Black"): which one it is can't be told.
			const unclear = same.some((o) => o.page === pick.page && o.rawColor !== pick.rawColor);
			if (!unclear) links.set(r.id, { page: pick.page, color_url: pick.colorUrl });
			else links.set(r.id, { page: pick.page });
			continue;
		}
		const productKey = keyOf(product);
		const fits = pages.filter(
			(p) =>
				// SpoolmanDB names no product line, only words in front of the color.
				(r.source === 'spoolmandb' || p.key === productKey) &&
				[...p.words].every((w) => all.has(w)) &&
				// A PC+ABS is neither the PC nor the ABS.
				[...all].every((w) => p.words.has(w) || !(LINE_WORDS.test(w) || isMaterial(w)))
		);
		if (fits.length === 0) continue;
		const most = Math.max(...fits.map((p) => p.words.size));
		links.set(r.id, {
			page: best(fits.filter((p) => p.words.size === most).flatMap((p) => p.list)).page
		});
	}
	return links;
}

/** Whether links made at this time are less than that many days old. */
export const isRecent = (generatedAt, days, now) =>
	now - Date.parse(generatedAt ?? '') < days * 86_400_000;

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
const isFrom = (shop, url) => {
	try {
		return new URL(url).host === new URL(shop.url).host;
	} catch {
		return false;
	}
};
const sorted = (map) =>
	Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * The links to publish: each shop's new ones, or, for a shop that couldn't be
 * read or gave far fewer than before, its old ones until they are KEEP_DAYS
 * old. A filament no longer in the catalogs, and a shop no longer listed,
 * lose theirs.
 * @param {{ shop: Shop, links?: Map<string, { page: string, color_url?: string }>, failed?: string }[]} shops
 * @param {Record<string, Link>} previous
 * @param {Set<string>} ids every record in the catalogs
 * @param {string} today YYYY-MM-DD
 * @returns {{ links: Record<string, Link>, notes: string[] }}
 */
export function joinLinks(shops, previous, ids, today) {
	const out = new Map();
	const notes = [];
	for (const { shop, links, failed } of shops) {
		const old = Object.entries(previous).filter(([, l]) => isFrom(shop, l.page));
		const shrunk = links && old.length >= SHRINK_MIN && links.size * 2 < old.length;
		if (links && !shrunk) {
			for (const [id, l] of links) out.set(id, { ...l, checked: today });
			continue;
		}
		const kept = old.filter(([id, l]) => ids.has(id) && daysBetween(l.checked, today) <= KEEP_DAYS);
		for (const [id, l] of kept) out.set(id, l);
		notes.push(
			`${shop.brand}: ${failed ?? `only ${links.size} links, down from ${old.length}`}; kept ${kept.length} earlier links`
		);
	}
	return { links: sorted(out), notes };
}

/**
 * The links with the hand-made ones from data/links.json applied: they win.
 * @param {Record<string, Link>} links
 * @param {Record<string, HandLink>} byHand
 * @param {string} today
 * @returns {Record<string, Link>}
 */
export function applyByHand(links, byHand, today) {
	const out = new Map(Object.entries(links));
	for (const [id, h] of Object.entries(byHand)) {
		if (h.block === 'all') out.delete(id);
		else if (h.block === 'color') {
			const had = out.get(id);
			if (had) out.set(id, { page: had.page, checked: had.checked });
		} else {
			const link = { page: h.page };
			if (h.color_url) link.color_url = h.color_url;
			out.set(id, { ...link, checked: today });
		}
	}
	return sorted(out);
}

const ID =
	/^(?:spoolmandb:\S.*|rollcall:data\/additions\/[^/]+\/[^/]+\.json|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const AMAZON = /(?:^|\.)(?:amazon\.[a-z.]+|amzn\.[a-z]+|a\.co)$/i;

/** The problems in data/links.json. @returns {Problem[]} */
export function checkByHand(obj, path) {
	const problems = [];
	const add = (field, message) => problems.push({ path, field, message });
	if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
		add('(file)', 'must be an object of links by filament id');
		return problems;
	}
	for (const [id, h] of Object.entries(obj)) {
		if (!ID.test(id)) add(id, 'is not the id of a filament');
		if (h === null || typeof h !== 'object' || Array.isArray(h)) {
			add(id, 'must be an object');
			continue;
		}
		for (const k of Object.keys(h)) {
			if (!['page', 'color_url', 'block', 'reason'].includes(k)) add(`${id}.${k}`, 'is not known');
		}
		if (typeof h.reason !== 'string' || h.reason.trim() === '') {
			add(`${id}.reason`, 'is required: say why the link is set by hand');
		}
		if ('block' in h) {
			if (!['all', 'color'].includes(h.block)) add(`${id}.block`, 'must be "all" or "color"');
			if ('page' in h || 'color_url' in h) add(`${id}.block`, "can't be used with a link");
		} else if (!('page' in h)) add(`${id}.page`, 'is required, unless the link is blocked');
		for (const k of ['page', 'color_url']) {
			if (!(k in h)) continue;
			let url = null;
			try {
				url = new URL(h[k]);
			} catch {
				// Reported below.
			}
			if (url?.protocol !== 'https:') add(`${id}.${k}`, 'must be an https:// address');
			else if (AMAZON.test(url.hostname)) {
				add(`${id}.${k}`, "must be on the maker's own site, not Amazon");
			}
		}
	}
	return problems;
}
