// Reads the two upstream catalogs into one record per color, ported from
// Rollcall's backend/src/catalog.rs (parse, parse_spoolmandb): the same
// rows are skipped, ids are the same, and so are the keys. Only what the
// duplicate checks and corrections need is kept: ids, names, keys, sizes,
// barcodes and the correctable fields under Rollcall's field names.

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
	guessFinish,
	guessMultiColor,
	materialCode,
	ofdKeys,
	ofdMaterialCode,
	productName,
	rustTrim as trim,
	spoolmandbKeys
} from './keys.mjs';

export const DEFAULT_OFD = 'https://api.openfilamentdatabase.org/json/all.json.gz';
export const DEFAULT_SPOOLMANDB = 'https://donkie.github.io/SpoolmanDB/filaments.json';

const MAX_COLORS = 8;

/**
 * @typedef {{ weight_g: number, diameter_mm: number, barcodes: string[],
 *   empty_spool_g?: number, discontinued?: boolean }} UpstreamSize
 * @typedef {{ id: string, source: 'ofd' | 'spoolmandb', brand: string, material: string,
 *   product: string, color: string, keys: string[], sizes: UpstreamSize[],
 *   fields: Record<string, unknown> }} UpstreamRecord
 */

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const deg = (v) => (v !== null && v > 0 && v < 1000 ? Math.round(v) : null);
const set = (obj, key, value) => {
	if (value !== null && value !== undefined) obj[key] = value;
};
// A range as [min, max]; one end may be null when the source has only the other
// (Rollcall keeps *_min and *_max apart). Absent when both are missing.
const pair = (lo, hi) => (lo === null && hi === null ? null : [lo, hi]);

/** Sizes still sold first, then 1.75 mm before thicker, then the usual 1 kg; a size listed twice keeps one. */
function sortSizes(sizes) {
	sizes.sort(
		(a, b) =>
			Number(!!a.discontinued) - Number(!!b.discontinued) ||
			a.diameter_mm - b.diameter_mm ||
			Math.abs(a.weight_g - 1000) - Math.abs(b.weight_g - 1000) ||
			b.weight_g - a.weight_g ||
			Number(a.empty_spool_g === undefined) - Number(b.empty_spool_g === undefined)
	);
	const out = [];
	for (const s of sizes) {
		const last = out[out.length - 1];
		if (last && last.weight_g === s.weight_g && last.diameter_mm === s.diameter_mm) {
			for (const b of s.barcodes) if (!last.barcodes.includes(b)) last.barcodes.push(b);
		} else out.push(s);
	}
	return out;
}

const isHex = (s) => /^[0-9a-fA-F]+$/.test(s);

function ofdHex(h) {
	return typeof h === 'string' && h.length === 7 && h[0] === '#' && isHex(h.slice(1))
		? h.toUpperCase()
		: null;
}

function ofdHexes(v) {
	if (typeof v === 'string') return [ofdHex(v)].filter((h) => h !== null);
	if (Array.isArray(v)) return v.map(ofdHex).filter((h) => h !== null);
	return [];
}

function spoolmanHex(h) {
	if (typeof h !== 'string') return null;
	const t = trim(h).replace(/^#+/, '');
	return (t.length === 6 || t.length === 8) && isHex(t) ? `#${t.slice(0, 6).toUpperCase()}` : null;
}

function ofdTraits(traits) {
	if (traits === null || typeof traits !== 'object' || Array.isArray(traits)) {
		return { finish: null, multi: null };
	}
	const has = (n) => traits[n] === true;
	const finish =
		[
			['glow', ['glow']],
			['sparkle', ['glitter', 'sparkle']],
			['marble', ['imitates_marble']],
			['wood', ['imitates_wood', 'contains_wood']],
			['silk', ['silk']],
			['matte', ['matte']],
			['translucent', ['translucent', 'transparent']],
			['carbon', ['contains_carbon_fiber']]
		].find(([, names]) => names.some(has))?.[0] ?? null;
	const multi = has('gradual_color_change') ? 'gradient' : has('coextruded') ? 'coextruded' : null;
	return { finish, multi };
}

/** An entry's colors: none or one for fewer than two, else the kind the source gave or the names suggest. */
function colorsOf(hexes, multi, names) {
	hexes = hexes.slice(0, MAX_COLORS);
	return {
		hex: hexes[0] ?? null,
		hexes,
		multi: hexes.length > 1 ? (multi ?? guessMultiColor(names)) : null
	};
}

function colorFields(fields, colors) {
	set(fields, 'color_hex', colors.hex);
	if (colors.hexes.length > 1) fields.color_hexes = colors.hexes;
	set(fields, 'multi_color', colors.multi);
}

// Barcode fields OFD may carry on a size.
const BARCODE_FIELDS = ['ean', 'gtin', 'upc', 'barcode'];

function barcodesOf(row) {
	const found = [];
	for (const name of BARCODE_FIELDS) {
		const v = row[name];
		for (const one of Array.isArray(v) ? v : [v]) {
			if (typeof one !== 'string' && typeof one !== 'number') continue;
			const digits = String(one).replace(/[\s-]/g, '');
			if (/^\d{12,14}$/.test(digits) && !found.includes(digits)) found.push(digits);
		}
	}
	return found;
}

/** Reads the Open Filament Database's all.json (already parsed) into one record per color. */
export function parseOfd(json) {
	const brands = new Map((json.brands ?? []).map((b) => [b.id, b.name]));
	const materials = new Map((json.materials ?? []).map((m) => [m.id, m.material]));
	const filaments = new Map((json.filaments ?? []).map((f) => [f.id, f]));
	const sizesBy = new Map();
	for (const s of json.sizes ?? []) {
		const weight = num(s.filament_weight);
		const diameter = num(s.diameter);
		if (weight === null || diameter === null) continue;
		const size = { weight_g: weight, diameter_mm: diameter, barcodes: barcodesOf(s) };
		const tare = num(s.empty_spool_weight);
		if (tare !== null && tare > 0) size.empty_spool_g = tare;
		if (s.discontinued === true) size.discontinued = true;
		if (!sizesBy.has(s.variant_id)) sizesBy.set(s.variant_id, []);
		sizesBy.get(s.variant_id).push(size);
	}

	const records = [];
	for (const v of json.variants ?? []) {
		const f = filaments.get(v.filament_id);
		if (!f) continue;
		const brand = brands.get(f.brand_id);
		const material = materials.get(f.material_id);
		if (brand === undefined || material === undefined) continue;
		const product = productName(brand, f.name);
		const sizes = sortSizes(sizesBy.get(v.id) ?? []);
		sizesBy.delete(v.id);
		const code = ofdMaterialCode(material);
		const names = [product, v.name];
		const { finish, multi } = ofdTraits(v.traits ?? null);
		const colors = colorsOf(ofdHexes(v.color_hex), multi, names);

		const fields = {};
		const bed = (x) => {
			x = num(x);
			return x !== null && x >= 0 && x < 200 ? Math.round(x) : null;
		};
		set(
			fields,
			'nozzle_temp_c',
			pair(deg(num(f.min_print_temperature)), deg(num(f.max_print_temperature)))
		);
		set(fields, 'bed_temp_c', pair(bed(f.min_bed_temperature), bed(f.max_bed_temperature)));
		set(fields, 'print_speed_mm_s', pair(deg(num(f.min_print_speed)), deg(num(f.max_print_speed))));
		const dryTemp = deg(num(f.dry_temperature));
		const hours = num(f.dry_time);
		const dryMin = hours !== null && hours > 0 && hours < 100 ? Math.round(hours * 60) : null;
		if (dryTemp !== null || dryMin !== null) {
			fields.drying = {};
			set(fields.drying, 'temp_c', dryTemp);
			set(fields.drying, 'time_min', dryMin);
		}
		const density = num(f.density);
		set(fields, 'density_g_cm3', density !== null && density > 0 && density < 10 ? density : null);
		set(fields, 'finish', finish ?? guessFinish(code, names));
		colorFields(fields, colors);
		const traitsObj = v.traits && typeof v.traits === 'object' ? v.traits : {};
		if (traitsObj.translucent === true || traitsObj.transparent === true) fields.translucent = true;
		if (traitsObj.glow === true) fields.glow = true;
		fields.discontinued = v.discontinued === true || f.discontinued === true;

		records.push({
			id: v.id,
			source: 'ofd',
			brand,
			material: code,
			product,
			color: v.name,
			keys: ofdKeys(brand, material, product, v.name),
			sizes,
			fields
		});
	}
	if (records.length === 0) throw new Error('the catalog has no filaments');
	return records;
}

/** Reads SpoolmanDB's filaments.json (already parsed) into one record per color. */
export function parseSpoolmanDb(rows) {
	if (!Array.isArray(rows)) throw new Error('SpoolmanDB filaments.json is not a list');
	const temps = (one, range) => {
		if (Array.isArray(range) && range.length === 2) {
			return [deg(num(range[0])), deg(num(range[1]))];
		}
		const t = deg(num(one));
		return [t, t];
	};
	const records = [];
	const index = new Map();
	for (const r of rows) {
		const brand = trim(String(r.manufacturer ?? ''));
		const name = trim(String(r.name ?? ''));
		if (brand === '' || name === '' || trim(String(r.material ?? '')) === '') continue;
		const material = materialCode(r.material);
		const weight = num(r.weight);
		const diameter = num(r.diameter);
		let size = null;
		if (weight !== null && diameter !== null && weight > 0 && diameter > 0) {
			size = { weight_g: weight, diameter_mm: diameter, barcodes: [] };
			const tare = num(r.spool_weight);
			if (tare !== null && tare > 0) size.empty_spool_g = tare;
		}
		// The row id ends with the weight, diameter and spool type.
		const parts = String(r.id).split('_');
		const colorId = parts.slice(0, Math.max(parts.length - 3, 1)).join('_');
		const keys = spoolmandbKeys(brand, material, String(r.material), name);
		const key = keys[0];
		if (index.has(key)) {
			if (size) records[index.get(key)].sizes.push(size);
			continue;
		}
		const [nozzleMin, nozzleMax] = temps(r.extruder_temp, r.extruder_temp_range);
		const [bedMin, bedMax] = temps(r.bed_temp, r.bed_temp_range);
		const hexes =
			Array.isArray(r.color_hexes) && r.color_hexes.length > 0
				? r.color_hexes.map(spoolmanHex).filter((h) => h !== null)
				: [spoolmanHex(r.color_hex)].filter((h) => h !== null);
		const names = [trim(String(r.material)), name];
		const direction =
			r.multi_color_direction === 'coaxial'
				? 'coextruded'
				: r.multi_color_direction === 'longitudinal'
					? 'gradient'
					: null;
		const colors = colorsOf(hexes, direction, names);

		let finish = null;
		if (r.glow === true) finish = 'glow';
		else if (r.pattern === 'sparkle') finish = 'sparkle';
		else if (r.pattern === 'marble') finish = 'marble';
		else if (r.translucent === true) finish = 'translucent';
		else if (r.finish === 'matte') finish = 'matte';
		else if (r.finish === 'glossy') finish = 'glossy';

		const fields = {};
		set(fields, 'nozzle_temp_c', pair(nozzleMin, nozzleMax));
		set(fields, 'bed_temp_c', pair(bedMin, bedMax));
		const density = num(r.density);
		set(fields, 'density_g_cm3', density !== null && density > 0 && density < 10 ? density : null);
		const td = num(r.transmission_distance);
		set(fields, 'td_value', td !== null && td > 0 && td < 100 ? td : null);
		set(fields, 'finish', finish ?? guessFinish(material, names));
		colorFields(fields, colors);
		if (r.translucent === true) fields.translucent = true;
		if (r.glow === true) fields.glow = true;
		fields.discontinued = false;

		index.set(key, records.length);
		records.push({
			id: `spoolmandb:${colorId}`,
			source: 'spoolmandb',
			brand,
			material,
			product: trim(String(r.material)),
			color: name,
			keys,
			sizes: size ? [size] : [],
			fields
		});
	}
	for (const e of records) e.sizes = sortSizes(e.sizes);
	if (records.length === 0) throw new Error('the catalog has no filaments');
	return records;
}

async function readSource(where) {
	let bytes;
	if (/^https?:\/\//i.test(where)) {
		const res = await fetch(where);
		if (!res.ok) throw new Error(`${where}: HTTP ${res.status}`);
		bytes = Buffer.from(await res.arrayBuffer());
	} else {
		bytes = readFileSync(where);
	}
	// Gzipped by its first two bytes, as the catalog does, not by its name.
	if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
	return JSON.parse(bytes.toString('utf8'));
}

/**
 * Loads both catalogs, each from an https address or a file path (OFD may be gzipped).
 * @returns {Promise<UpstreamRecord[]>}
 */
export async function loadUpstream({ ofd = DEFAULT_OFD, spoolmandb = DEFAULT_SPOOLMANDB } = {}) {
	const [ofdJson, spoolJson] = await Promise.all([readSource(ofd), readSource(spoolmandb)]);
	return [...parseOfd(ofdJson), ...parseSpoolmanDb(spoolJson)];
}
