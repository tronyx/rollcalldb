// Turns a shop's products (ShopProduct, see shops.mjs) into filaments: one
// group per product line and color, with the sizes the shop sells it in and
// only the values the shop states. Each shop in watch/shops.json can override
// how its titles and options are read; everything else uses the defaults
// here. A value is never guessed: when the shop doesn't say, it's left out,
// and a filament without a color, weight or diameter is skipped with a reason.

/**
 * @typedef {import('./shops.mjs').ShopProduct} ShopProduct
 * @typedef {{ weight_g: number, diameter_mm: number }} Size
 * @typedef {{ key: string, productIds: string[], url: string, brand: string,
 *   material: string, product: string, color: string, hex?: string, sizes: Size[],
 *   nozzle?: [number, number], bed?: [number, number],
 *   from: Record<string, 'option' | 'title' | 'description' | 'type' | 'shop'> }} Group
 * @typedef {{ brand: string, include?: string, exclude?: string, colorOption?: string,
 *   title?: string | string[], titleCase?: boolean, strip?: string, hexInBody?: string,
 *   product?: string, diameter?: number }} ShopRules
 */

// Products that are never one filament in one color.
const ALWAYS_EXCLUDE =
	/\bsamples?\b|\bpacks?\b|\bbundles?\b|\bmystery\b|\bgift\b|\brolls\b|\bkits?\b|\bcombo\b|\bvariety\b|\bassort|\bmix\s*&\s*match\b|\bdeals?\b|\bbox\b|\bsets?\b|\bpellets?\b|\bresin\b|\bcoil\b|\bscraps?\b|\bshort spools?\b|\bmoq\b|\bsubscription\b|\bseconds\b|\boutlet\b|\d\s*[x×*]\s*\d|\bprinter\b(?!\s+filament)/i;

const DEFAULT_INCLUDE = 'filament';
const DEFAULT_COLOR_OPTION = '^(colou?rs?|filament colou?r|colou?r code|kolor|farbe|颜色)$';

// Option names that are about shipping or packaging, never the filament.
const IGNORED_OPTION =
	/ship|warehouse|deliver|region|country|packag|quantity|qty|include|type$|theme/i;

// The order matters: the first that matches wins.
const MATERIALS = [
	['PLA+', /\bPLA\s*(?:\+|plus\b|pro\s*\+)/i],
	['PETG+', /\bPETG\s*(?:\+|plus\b)/i],
	['ABS+', /\bABS\s*(?:\+|plus\b)/i],
	['PC', /\bPC[-\s]?(?:ABS|PBT)\b/i],
	['PCTG', /\bPCTG\b/i],
	['PETG', /\b(?:HT|r|re)?PET-?G\b/i],
	['PLA', /\b(?:HT|r|re)?PLA\b/i],
	['ABS', /\bABS\b/i],
	['ASA', /\bASA\b/i],
	['TPU', /\bTPU\b/i],
	['TPE', /\bTPE\b/i],
	['PEBA', /\bPEBA\b/i],
	['PPA', /\bPPA\b|\bPAHT\b/i],
	['PA', /\bPA\s?(?:6|12|11|66)?\b|\bnylon\b/i],
	['PC', /\bPC\b|\bpolycarbonate\b/i],
	['PET', /\bPET\b/i],
	['PVA', /\bPVA\b/i],
	['BVOH', /\bBVOH\b/i],
	['HIPS', /\bHIPS\b/i],
	['PP', /\bPP\b|\bpolypropylene\b/i],
	['PEEK', /\bPEEK\b/i],
	['PEI', /\bPEI\b|\bultem\b/i],
	['PVDF', /\bPVDF\b/i]
];
const FILLED = new Set(['PLA', 'PETG', 'PCTG', 'PET', 'ABS', 'ASA', 'PA', 'PPA', 'PC', 'PP']);

/** The material a name states, with -CF or -GF for a filled one; null when none. */
export function materialOf(text) {
	const hit = MATERIALS.find(([, re]) => re.test(text));
	if (!hit) return null;
	const base = hit[0];
	if (!FILLED.has(base)) return base;
	if (/[-\s]CF\d*\b|carbon[\s-]*fib(?:er|re)/i.test(text)) return `${base}-CF`;
	if (/[-\s]GF\d*\b|glass[\s-]*fib(?:er|re)/i.test(text)) return `${base}-GF`;
	return base;
}

// 1.75 mm, 1,75mm, 1.75±0.02mm; a bare 3 only where `loose` is off.
const DIAMETER = /(?<![\d.,])(1[.,]75|2[.,]85|3(?:[.,]00?)?)\s*(?:±\s*0[.,]\d+\s*)?mm\b/gi;
const WEIGHT = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(kg|kgs|g|gr|lbs?)\b/gi;

/**
 * Each diameter (1.75, 2.85, 3) the text names, once, in order. In running
 * text (`prose`) a bare "3 mm" is too often something else, so only 1.75
 * and 2.85 count there.
 */
export function diametersIn(text, prose = false) {
	const out = [];
	for (const m of String(text).matchAll(DIAMETER)) {
		const d = Number(m[1].replace(',', '.'));
		if (prose && d === 3) continue;
		if (!out.includes(d)) out.push(d);
	}
	return out;
}

/** Each net weight in grams the text names (1kg, 500 g, 5lb), once, in order. */
export function weightsIn(text) {
	const out = [];
	const found = [...String(text).matchAll(WEIGHT)];
	// "1KG/2.2LB": the pounds only repeat the metric weight.
	const metric = found.some((m) => !m[2].toLowerCase().startsWith('l'));
	for (const m of found) {
		const n = Number(m[1].replace(',', '.'));
		const unit = m[2].toLowerCase();
		if (metric && unit.startsWith('l')) continue;
		const g = unit.startsWith('k') ? n * 1000 : unit.startsWith('l') ? n * 453.59237 : n;
		// "2.2 lbs" stands for 1 kg: a pound weight within 1% of a whole kilogram is that kilogram.
		const kg = Math.round(g / 1000) * 1000;
		const rounded = unit.startsWith('l')
			? kg > 0 && Math.abs(g - kg) <= kg * 0.01
				? kg
				: Math.round(g)
			: Math.round(g * 10) / 10;
		if (rounded >= 50 && rounded <= 10000 && !out.includes(rounded)) out.push(rounded);
	}
	return out;
}

/** The text of an HTML description, tags dropped and spaces folded. */
export function plainText(html) {
	return String(html ?? '')
		.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;|&#160;/g, ' ')
		.replace(/&deg;|&#176;/g, '°')
		.replace(/&ndash;|&#8211;/g, '–')
		.replace(/&amp;/g, '&')
		.replace(/[ \t ]+/g, ' ')
		.replace(/\s*\n\s*/g, '\n')
		.trim();
}

const DEG = '\\s*(?:°\\s*C|℃|º\\s*C|deg(?:rees)?\\s*C)';
const DASH = '\\s*(?:-|–|—|~|to)\\s*';
const NOZZLE = new RegExp(
	`(?:nozzle|printing|print|extru(?:der|sion|ding)|hot\\s?end)[^\\n.]{0,40}?(\\d{3})(?:${DEG})?${DASH}(\\d{3})${DEG}`,
	'i'
);
const BED = new RegExp(
	`(?:\\bbed|platform|build\\s?plate)[^\\n.]{0,40}?(\\d{1,3})(?:${DEG})?${DASH}(\\d{2,3})${DEG}`,
	'i'
);

/** Nozzle and bed ranges a description states plainly, as [min, max] in °C. */
export function temperaturesIn(text) {
	const out = {};
	const n = NOZZLE.exec(text);
	if (n) {
		const lo = Number(n[1]);
		const hi = Number(n[2]);
		if (lo >= 150 && hi <= 450 && lo <= hi) out.nozzle = [lo, hi];
	}
	const b = BED.exec(text);
	if (b) {
		const lo = Number(b[1]);
		const hi = Number(b[2]);
		if (lo >= 0 && hi <= 150 && lo <= hi) out.bed = [lo, hi];
	}
	return out;
}

const HEX_IN_VALUE = /#\s*([0-9a-f]{6})\b/i;

/** A color option value without the hex code or other notes some shops add. */
export function cleanColor(value) {
	return String(value)
		.replace(/\(?\s*(?:hex\s*code\s*)?#\s*[0-9a-f]{6}\b\s*\)?/gi, ' ')
		.replace(/\s+-\s*\d+\s*A\b/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * A color without the material in front ("PLA+ Midnight" is "Midnight") or a
 * weight or diameter at the end ("Black-1KG").
 */
export function tidyColor(color, material) {
	let c = String(color)
		.replace(/^(?:\s*\d+(?:[.,]\d+)?\s*(?:kg|g|mm)\b[\s,/-]*)+/i, '')
		.replace(/[\s-]*\b\d+(?:[.,]\d+)?\s*(?:kg|g|mm)\b\s*$/i, '')
		.trim();
	const lead = new RegExp(
		`^${material.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w+])[\\s-]+`,
		'i'
	);
	const rest = c.replace(lead, '').trim();
	if (rest) c = rest;
	return c;
}

/** "COOL GRAY" as "Cool Gray"; words with digits or that are a material stay as they are. */
export function titleCase(text) {
	return String(text).replace(/[A-Za-z][A-Za-z']*/g, (w) =>
		materialOf(w) !== null && w.length <= 5
			? w.toUpperCase()
			: w[0].toUpperCase() + w.slice(1).toLowerCase()
	);
}

// What's dropped from a title to leave the product line.
const NOISE = [
	/™|®|©/g,
	/\(.*?\)|【.*?】|\[.*?\]/g,
	/\b3D\s*(?:printer|printing)?\b/gi,
	/\bfilaments?\b/gi,
	/\bspools?\b|\breels?\b|\brefills?\b/gi,
	/(?<![\d.])\d+(?:\.\d+)?\s*(?:mm|kg|g|lbs?)\b/gi,
	/±\s*\d+(?:\.\d+)?\s*mm/gi,
	/\s+[-–|,/]\s*$/g
];

/** A product line from a title: the part before the first comma, " - " or "|", without the brand and noise. */
export function productFromTitle(title, brand, strip) {
	let text = String(title).split(/,|\s[-–|]\s|\|/)[0];
	if (strip) text = text.replace(new RegExp(strip, 'gi'), ' ');
	// The brand's words, except one that is a material ("Voxel PLA").
	for (const word of brand.split(/\s+/).filter((w) => materialOf(w) === null)) {
		text = text.replace(
			new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'),
			' '
		);
	}
	for (const re of NOISE) text = text.replace(re, ' ');
	return text
		.replace(/\s+/g, ' ')
		.replace(/^[\s\-–,:]+|[\s\-–,:]+$/g, '')
		.trim();
}

/**
 * Whether a product is one the watch looks at for this shop: it matches the
 * shop's include pattern and none of the exclusions. Only these are recorded.
 * @param {ShopRules} rules
 * @param {ShopProduct} p
 */
export function isCandidate(rules, p) {
	const label = `${p.type} ${p.title}`;
	if (!new RegExp(rules.include ?? DEFAULT_INCLUDE, 'i').test(label)) return false;
	if (ALWAYS_EXCLUDE.test(p.title)) return false;
	return !(rules.exclude && new RegExp(rules.exclude, 'i').test(label));
}

const groupKey = (product, color) =>
	`${product}|${color}`
		.toLowerCase()
		.replace(/[^\p{L}\p{N}|+]+/gu, ' ')
		.trim();

/**
 * The filaments in a shop's products.
 * @param {ShopRules} rules
 * @param {ShopProduct[]} products
 * @returns {{ groups: Group[], skipped: { title: string, url: string, reason: string }[] }}
 */
export function filamentsOf(rules, products) {
	const colorOption = new RegExp(rules.colorOption ?? DEFAULT_COLOR_OPTION, 'i');
	const titleRes = (
		Array.isArray(rules.title) ? rules.title : rules.title ? [rules.title] : []
	).map((t) => new RegExp(t, 'i'));
	const hexInBody = rules.hexInBody ? new RegExp(rules.hexInBody, 'i') : null;
	const fix = (s) => (rules.titleCase ? titleCase(s) : s);

	/** @type {Map<string, Group>} */
	const groups = new Map();
	const skipped = [];
	const skip = (p, reason) => skipped.push({ title: p.title, url: p.url, reason });

	for (const p of products) {
		if (!isCandidate(rules, p)) continue;

		let fromTitle = null;
		for (const re of titleRes) {
			fromTitle = re.exec(p.title)?.groups ?? null;
			if (fromTitle) break;
		}
		if (titleRes.length > 0 && !fromTitle) {
			skip(p, "the title does not match the shop's title pattern");
			continue;
		}
		const product = fix(
			rules.product ??
				(fromTitle?.product !== undefined
					? productFromTitle(fromTitle.product, rules.brand, rules.strip)
					: productFromTitle(p.title, rules.brand, rules.strip))
		);
		const material = materialOf(product) ?? materialOf(p.title) ?? materialOf(p.type) ?? null;
		if (!material) {
			skip(p, 'no material in the name');
			continue;
		}
		if (!product) {
			skip(p, 'no product name left once the title is cleaned');
			continue;
		}

		const colorAt = p.options.findIndex((name) => colorOption.test(name.trim()));
		const body = plainText(p.body);
		const temps = temperaturesIn(body);
		// A hex in the description belongs to the product, so only to a product with one color.
		const colors =
			colorAt >= 0 ? new Set(p.variants.map((v) => cleanColor(v.values[colorAt] ?? ''))).size : 1;
		const bodyHex = hexInBody && colors === 1 ? hexInBody.exec(body)?.[1] : undefined;
		const titleDiameters = diametersIn(p.title);
		const titleWeights = weightsIn(p.title);
		// A recorded listing has no description, only the diameters read from it.
		const bodyDiameters = p.description_diameters ?? diametersIn(body, true);

		for (const v of p.variants) {
			// A sample coil is not a size the filament is sold in.
			if (v.values.some((x) => /\bcoils?\b|\bsamples?\b/i.test(x))) continue;
			let color;
			let colorFrom;
			let hex;
			if (colorAt >= 0 && v.values[colorAt]) {
				const raw = v.values[colorAt].replace(/\s*\d+(?:[.,]\d+)?\s*kg\s*\/\s*roll\b/i, '');
				hex = HEX_IN_VALUE.exec(raw)?.[1];
				color = cleanColor(raw);
				colorFrom = 'option';
			} else if (fromTitle?.color) {
				color = fromTitle.color.trim();
				colorFrom = 'title';
			}
			if (!color) {
				skip(p, 'no color');
				break;
			}
			color = fix(tidyColor(color, material));
			// "ABS-GF25 Black" in the product ABS-GF25 is "Black".
			if (color.toLowerCase().startsWith(`${product.toLowerCase()} `)) {
				color = color.slice(product.length).trim();
			}
			if (!color) {
				skip(p, 'no color');
				break;
			}
			if (!hex && bodyHex) hex = bodyHex;

			// Size: the variant's own option values first, then the title, then (diameter only) the description.
			const other = v.values.filter(
				(_, i) => i !== colorAt && !IGNORED_OPTION.test(p.options[i] ?? '')
			);
			const optionText = other.join(' / ');
			let diameters = diametersIn(optionText);
			let diameterFrom = 'option';
			if (diameters.length === 0) {
				diameters = titleDiameters;
				diameterFrom = 'title';
			}
			if (diameters.length === 0) {
				diameters = bodyDiameters;
				diameterFrom = 'description';
			}
			// The shop's own rule: set only for a shop that sells one diameter.
			if (diameters.length === 0 && rules.diameter) {
				diameters = [rules.diameter];
				diameterFrom = 'shop';
			}
			let weights = weightsIn(optionText.replace(DIAMETER, ' '));
			let weightFrom = 'option';
			if (weights.length === 0) {
				weights = titleWeights;
				weightFrom = 'title';
			}
			if (diameters.length !== 1 || weights.length !== 1) {
				skip(
					p,
					diameters.length !== 1
						? `${diameters.length === 0 ? 'no' : 'more than one'} diameter for ${color}`
						: `${weights.length === 0 ? 'no' : 'more than one'} weight for ${color}`
				);
				continue;
			}

			const key = groupKey(product, color);
			let g = groups.get(key);
			if (!g) {
				g = {
					key,
					productIds: [],
					url: p.url,
					brand: rules.brand,
					material,
					product,
					color,
					sizes: [],
					from: {
						product: rules.product ? 'type' : 'title',
						color: colorFrom,
						weight_g: weightFrom,
						diameter_mm: diameterFrom
					}
				};
				if (hex) {
					g.hex = `#${hex.toUpperCase()}`;
					g.from.color_hex =
						colorFrom === 'option' && HEX_IN_VALUE.test(v.values[colorAt] ?? '')
							? 'option'
							: 'description';
				}
				if (temps.nozzle) {
					g.nozzle = temps.nozzle;
					g.from.nozzle_temp_c = 'description';
				}
				if (temps.bed) {
					g.bed = temps.bed;
					g.from.bed_temp_c = 'description';
				}
				groups.set(key, g);
			}
			if (!g.productIds.includes(p.id)) g.productIds.push(p.id);
			const size = { weight_g: weights[0], diameter_mm: diameters[0] };
			if (
				!g.sizes.some((s) => s.weight_g === size.weight_g && s.diameter_mm === size.diameter_mm)
			) {
				g.sizes.push(size);
			}
		}
	}

	for (const g of groups.values()) {
		g.sizes.sort((a, b) => a.diameter_mm - b.diameter_mm || a.weight_g - b.weight_g);
	}
	// One reason per product and reason is enough.
	const seen = new Set();
	const unique = skipped.filter((s) => {
		const k = `${s.url}|${s.reason}`;
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	return { groups: [...groups.values()], skipped: unique };
}
