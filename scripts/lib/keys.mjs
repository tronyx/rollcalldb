// Name matching, ported from Rollcall's backend/src/catalog.rs (match_key,
// ofd_keys, material_code, product_name) and the helpers they use. The
// same words must give the same keys on both sides: test/fixtures/match-keys.json
// holds the outputs of the Rust code and Rollcall's tests check it too.

// Rust's char::is_alphanumeric: Alphabetic or Numeric (Nd, Nl, No).
const ALPHANUMERIC = /[\p{Alphabetic}\p{N}]/u;
// Rust's char::is_whitespace (White_Space); JS \s differs at U+FEFF and U+0085.
const WS_CLASS = '\\t-\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000';
const LEADING_WS = new RegExp(`^[${WS_CLASS}]+`);
const TRAILING_WS = new RegExp(`[${WS_CLASS}]+$`);
const WS_RUN = new RegExp(`[${WS_CLASS}]+`);

export const rustTrim = (s) => s.replace(LEADING_WS, '').replace(TRAILING_WS, '');
const splitWhitespace = (s) => s.split(WS_RUN).filter((w) => w !== '');

// eq_ignore_ascii_case: only A-Z fold.
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * The words of a name with "Plus" as "+" and a "+" joined to the word
 * before it: "PLA Plus" and "PLA +" are both "PLA+".
 */
const plusWords = (p) =>
	splitWhitespace(
		splitWhitespace(p)
			.map((w) => (asciiLower(w) === 'plus' ? '+' : w))
			.join(' ')
			.replace(/ \+/g, '+')
	);

/** Only letters, digits and "+", lowercase: PLA and PLA+ are two materials. */
const squash = (p) =>
	Array.from(plusWords(p).join(' '))
		.filter((c) => c === '+' || ALPHANUMERIC.test(c))
		// One character at a time, like Rust: no final-sigma rule.
		.map((c) => c.toLowerCase())
		.join('');

/** Brand, material and color with only letters and digits, lowercase, joined by `|`. */
export function matchKey(brand, material, color) {
	return [brand, material, color].map(squash).join('|');
}

/**
 * A product line as names compare, like Rollcall's findMatch
 * (frontend/src/lib/util/shareFilament.ts) and its catalog search: without
 * the brand's words and the material word, squashed like a key ("Sunlu PLA
 * Matte" and "PLA Matte" are both "matte"). Only the material, or no product
 * name, is no line ('').
 */
export function productLine(product, brand, material) {
	const drop = new Set(
		[...splitWhitespace(brand), material, keyMaterial(material, product)].map(squash)
	);
	return plusWords(product ?? '')
		.map(squash)
		.filter((w) => w && !drop.has(w))
		.join('');
}

/** A record's product line: SpoolmanDB names none, its product being the material. */
export const recordLine = (source, brand, material, product) =>
	source === 'spoolmandb' ? '' : productLine(product, brand, material);

/**
 * Two product lines are of one filament when they're the same or either is
 * none: "PLA Matte" and "PLA Silk" in Black are two filaments.
 */
export const sameLine = (a, b) => a === '' || b === '' || a === b;

/**
 * The material as keys see it: a product named "Standard PLA+" or "PLA
 * Plus" is a PLA+ even when its material is PLA, as the Open Filament
 * Database often has it.
 */
export function keyMaterial(material, product) {
	const m = squash(material);
	if (m === '' || m.endsWith('+')) return material;
	return plusWords(product ?? '').some((w) => squash(w) === `${m}+`) ? `${material}+` : material;
}

/**
 * A SpoolmanDB color's keys, like Rollcall's spoolmandb_keys. Its product
 * is the material as written, so its "ABS+" (code ABS) stays an ABS+. A
 * "Plus" in front of the color may belong to the material, so such a color
 * has a second key with it there: AzureFilm's ABS "Plus BLACK" is the Black
 * of its ABS Plus, an ABS+, while TECBEARS' PLA "Plus High Speed Grey" is
 * the Open Filament Database's "Plus High Speed PLA" in Grey.
 */
export function spoolmandbKeys(brand, material, written, name) {
	const key = keyMaterial(material, written);
	const keys = [matchKey(brand, key, name)];
	const [first, ...rest] = plusWords(name);
	if (first === '+' && rest.length > 0) {
		keys.push(matchKey(brand, squash(key).endsWith('+') ? key : `${key}+`, rest.join(' ')));
	}
	return keys;
}

/**
 * A color's keys: by its name, and by its product line (without the
 * material word) and name: "PolyLite PETG", "Blue" is also "PolyLite Blue".
 */
export function ofdKeys(brand, material, product, color) {
	const key = keyMaterial(material, product);
	const keys = [matchKey(brand, key, color)];
	const drop = new Set([material, key].map(asciiLower));
	const line = plusWords(product).filter((w) => !drop.has(asciiLower(w)));
	if (line.length > 0) keys.push(matchKey(brand, key, `${line.join(' ')} ${color}`));
	return keys;
}

/** The filament's name without the brand in front: "Prusament PLA Blend" from Prusament is "PLA Blend". */
export function productName(brand, name) {
	name = rustTrim(name);
	const bytes = Buffer.from(name, 'utf8');
	const brandBytes = Buffer.from(brand, 'utf8');
	const n = brandBytes.length;
	// str::get(..n) is None when n is past the end or inside a character.
	const onBoundary = n <= bytes.length && (n === bytes.length || (bytes[n] & 0xc0) !== 0x80);
	if (onBoundary) {
		const prefix = bytes.subarray(0, n).toString('latin1');
		if (asciiLower(prefix) === asciiLower(brandBytes.toString('latin1'))) {
			const rest = rustTrim(
				bytes
					.subarray(n)
					.toString('utf8')
					.replace(/^[ \-_]+/, '')
			);
			if (rest !== '') return rest;
		}
	}
	return name;
}

// materials.rs: the codes Rollcall ships with.
export const SHIPPED = new Set(
	(
		'PLA PLA+ PLA-SILK PLA-MATTE PLA-CF PETG PETG-CF PCTG PET PET-CF ABS ABS-GF ASA ASA-CF TPU TPE ' +
		'PA PA6 PA12 PA-CF PA6-CF PA6-GF PA12-CF PAHT-CF PPA-CF PC PC-ABS PC-CF PP PP-CF PP-GF PPS ' +
		'PPS-CF PVB BVOH HIPS PVA'
	).split(' ')
);
const MAX_CODE_LEN = 24;

function normalizeCode(input) {
	let code = '';
	for (const c of rustTrim(input)) {
		if (/^[A-Za-z0-9+]$/.test(c)) code += c.toUpperCase();
		else if (c === ' ' || c === '\t' || c === '-' || c === '_' || c === '/') {
			if (!code.endsWith('-')) code += '-';
		} else return null;
	}
	code = code.replace(/^-+|-+$/g, '');
	return /^[A-Za-z0-9]/.test(code) && code.length <= MAX_CODE_LEN ? code : null;
}

// scraper/heuristics.rs MATERIALS: most specific first. PET and PP are
// matched in capitals only, being words otherwise. Rust's `.` is JS [^\n].
const MATERIALS = [
	['PETG-CF', /\bPETG[\s-]*CF\b|\bPETG\b[^\n]{0,25}carbon[\s-]*fib/i],
	['PET-CF', /\bPET[\s-]*CF\b/i],
	['PLA-CF', /\bPLA[\s-]*CF\b|\bPLA\b[^\n]{0,25}carbon[\s-]*fib/i],
	['PAHT-CF', /\bPAHT[\s-]*CF\b/i],
	['PPA-CF', /\bPPA[\s-]*CF\b/i],
	['PPS-CF', /\bPPS[\s-]*CF\b/i],
	['PA6-CF', /\bPA[\s-]?6[\s-]*CF\b/i],
	['PA12-CF', /\bPA[\s-]?12[\s-]*CF\b/i],
	['PA6-GF', /\bPA[\s-]?6[\s-]*GF\b/i],
	[
		'PA-CF',
		/\b(?:PA\d{0,2}|PAHT|nylon)[\s-]*CF\b|\b(?:PA\d{0,2}|nylon)\b[^\n]{0,25}carbon[\s-]*fib/i
	],
	['PC-CF', /\bPC[\s-]*CF\b/i],
	['PP-CF', /\bPP[\s-]*CF\b/i],
	['PP-GF', /\bPP[\s-]*GF\b/i],
	['ABS-GF', /\bABS[\s-]*GF\b/i],
	['ASA-CF', /\bASA[\s-]*CF\b/i],
	['PC-ABS', /\bPC\s*[/+-]\s*ABS\b/i],
	['PLA-SILK', /\bsilk\b[^\n]{0,25}\bPLA\b|\bPLA\b[^\n]{0,25}\bsilk\b/i],
	['PLA-MATTE', /\bmatte?\b[^\n]{0,25}\bPLA\b|\bPLA\b[^\n]{0,25}\bmatte?\b/i],
	['PLA+', /\bPLA\s*(?:\+|plus\b|pro\b)|\btough\s*PLA\b|\bPLA\s*tough\b/i],
	['PCTG', /\bPCTG\b/i],
	['PETG', /\bPET[\s-]?G\b/i],
	['ASA', /\bASA\b/i],
	['ABS', /\bABS\b/i],
	['TPU', /\bTPU\b|\bTPE\b|\b(?:85|90|95)\s*A\b/i],
	['PPS', /\bPPS\b/i],
	['PC', /\bpolycarbonate\b|\bPC\b/i],
	['PA', /\bnylon\b|\bPA(?:6|12|66)?\b/i],
	['PVB', /\bPVB\b/i],
	['BVOH', /\bBVOH\b/i],
	['HIPS', /\bHIPS\b/i],
	['PVA', /\bPVA\b/i],
	['PP', /\bpolypropylene\b/i],
	['PP', /\bPP\b/],
	['PET', /\bPET\b/],
	['PLA', /\bPLA\b/i]
];

function detectMaterial(text) {
	return MATERIALS.find(([, re]) => re.test(text))?.[0] ?? null;
}

// materials::from_text
function materialFromText(text) {
	const code = normalizeCode(text);
	if (code !== null && SHIPPED.has(code)) return code;
	const found = detectMaterial(text);
	if (found !== null) return found;
	return code !== null && code.length <= 12 ? code : null;
}

/** An OFD material name as Rollcall's code ("pla" is PLA); unknown ones in capitals. */
export function ofdMaterialCode(material) {
	return materialFromText(material) ?? material.toUpperCase();
}

/**
 * SpoolmanDB's material names as Rollcall's codes: "Flexible (TPU)" is TPU,
 * "PLA+" stays PLA+.
 */
export function materialCode(name) {
	name = rustTrim(name);
	const a = name.lastIndexOf('(');
	const b = name.lastIndexOf(')');
	let inner = null;
	if (a !== -1 && b !== -1 && a < b) {
		const s = rustTrim(name.slice(a + 1, b));
		if (s !== '') inner = s;
	}
	const text = inner ?? name;
	return materialFromText(text) ?? text.toUpperCase();
}

// models/filament.rs: finish and multi-color from the words in the names.
const FINISH_WORDS = [
	['glow', /\bglow|\bluminous\b|phosphorescent/i],
	['sparkle', /\bgalaxy\b|sparkl|glitter|twinkl|stardust/i],
	['marble', /\bmarble|\bgranite\b/i],
	['wood', /\bwood|\bbamboo\b/i],
	['silk', /\bsilk/i],
	['matte', /\bmatte?\b/i],
	['translucent', /translucent|transparent|\bclear\b/i],
	['glossy', /\bgloss(?:y)?\b/i]
];
const CARBON_WORDS = /\bcarbon[\s-]*fib(?:er|re)\b/i;
const GRADIENT_WORDS = /rainbow|gradient|\bgradual|multi[\s-]?colou?r|colou?r[\s-]?chang/i;
const COEXTRUDED_WORDS =
	/\bdual\b|\btri\b|co-?extru|(?:\b(?:dual|duo|bi|tri|two|three)[\s-]?(?:colou?r|tone))/i;

/** Finish from what a filament is called and its material code; null when nothing says. */
export function guessFinish(code, names) {
	const text = names.filter((n) => n != null).join(' ');
	const hit = FINISH_WORDS.find(([, re]) => re.test(text));
	if (hit) return hit[0];
	const parts = code.toUpperCase().split('-').slice(1);
	if (parts.includes('SILK')) return 'silk';
	if (parts.includes('MATTE')) return 'matte';
	if (parts.includes('WOOD')) return 'wood';
	if (parts.some((p) => p.startsWith('CF')) || CARBON_WORDS.test(text)) return 'carbon';
	return null;
}

/** 'gradient' or 'coextruded' from the names; null when nothing says. */
export function guessMultiColor(names) {
	const text = names.filter((n) => n != null).join(' ');
	if (GRADIENT_WORDS.test(text)) return 'gradient';
	if (COEXTRUDED_WORDS.test(text)) return 'coextruded';
	return null;
}
