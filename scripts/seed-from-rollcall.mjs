// Turns your Rollcall filaments into addition files, for one review PR.
//
//   node scripts/seed-from-rollcall.mjs <export.json | backup.zip> [options]
//
// The input is either
//   - the JSON from `GET /api/filaments` (save it with curl and an API token), or
//   - a plain Rollcall backup (the .zip from Settings, or its rollcall.json).
// A password-protected backup (.zip.enc) can't be read: make a plain backup,
// or use the API.
//
// Options:
//   --dry-run              print what would be written; write nothing
//   --data <dir>           where the data folder is (default: data); files
//                          go to <dir>/additions/<brand>/<name>.json
//   --ofd <path|url>       the Open Filament Database's all.json(.gz), instead of the download
//   --spoolmandb <path|url>  SpoolmanDB's filaments.json, instead of the download
//   --submitted-by <login> set submitted_by in each file (left out otherwise)
//
// Filaments with the same brand, material, product and color that differ only
// in weight, diameter or empty spool weight become one addition with several
// sizes. Skipped, each with its reason on one line: filaments already in the
// Open Filament Database or SpoolmanDB, or in data/; ones that fail the
// checks; ones without a nominal weight. Only the fields of the addition
// schema are written: no ids, images, prices, notes, lot numbers or vendors,
// and spools are never read.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import * as prettier from 'prettier';
import { jsonFilesUnder } from './lib/files.mjs';
import { inSchemaOrder } from './lib/format.mjs';
import { matchKey, ofdKeys } from './lib/keys.mjs';
import { checkAddition, slugify } from './lib/rules.mjs';
import { loadUpstream } from './lib/upstream.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DATA_FILE = 'rollcall.json'; // backup.rs DATA_FILE
const ENCRYPTED_MAGIC = 'RCBKENC1'; // backup/crypt.rs MAGIC
const SOURCE_LABEL = { ofd: 'the Open Filament Database', spoolmandb: 'SpoolmanDB' };

class UsageError extends Error {}

// ---------------------------------------------------------------------------
// Reading the input

/** One entry of a zip, by name: stored or deflated, as backups are written. */
function unzip(bytes, wanted) {
	try {
		return readZipEntry(bytes, wanted);
	} catch (err) {
		if (err instanceof RangeError) throw new UsageError('the zip file is damaged or cut short');
		throw err;
	}
}

function readZipEntry(bytes, wanted) {
	let end = -1;
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
		if (bytes.readUInt32LE(i) === 0x06054b50) {
			end = i;
			break;
		}
	}
	if (end === -1) throw new UsageError('this is not a zip file');
	const count = bytes.readUInt16LE(end + 10);
	let at = bytes.readUInt32LE(end + 16);
	if (count === 0xffff || at === 0xffffffff) {
		throw new UsageError(
			'this zip uses ZIP64, which this script can not read; use the API instead'
		);
	}
	for (let n = 0; n < count; n++) {
		if (bytes.readUInt32LE(at) !== 0x02014b50) throw new UsageError('the zip file is damaged');
		const flags = bytes.readUInt16LE(at + 8);
		const method = bytes.readUInt16LE(at + 10);
		const compressed = bytes.readUInt32LE(at + 20);
		const nameLen = bytes.readUInt16LE(at + 28);
		const extraLen = bytes.readUInt16LE(at + 30);
		const commentLen = bytes.readUInt16LE(at + 32);
		const local = bytes.readUInt32LE(at + 42);
		const name = bytes.subarray(at + 46, at + 46 + nameLen).toString('utf8');
		at += 46 + nameLen + extraLen + commentLen;
		if (name !== wanted) continue;
		if (flags & 1 || compressed === 0xffffffff || local === 0xffffffff) {
			throw new UsageError(`${wanted} is encrypted or too large to read here`);
		}
		const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
		const body = bytes.subarray(start, start + compressed);
		if (method === 0) return body;
		if (method === 8) return inflateRawSync(body, { maxOutputLength: 1 << 30 });
		throw new UsageError(`${wanted} is compressed in a way this script can't read`);
	}
	throw new UsageError(`this isn't a Rollcall backup (no ${DATA_FILE} in it)`);
}

/** The parsed JSON of an export or a backup. */
function readInput(file) {
	const bytes = readFileSync(file);
	if (
		file.toLowerCase().endsWith('.enc') ||
		bytes.subarray(0, ENCRYPTED_MAGIC.length).toString('latin1') === ENCRYPTED_MAGIC
	) {
		throw new UsageError(
			'this backup is password protected and can not be read here. Make a plain backup ' +
				'(Settings, Backups, with no password) or save the filaments from GET /api/filaments instead.'
		);
	}
	const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
	const text = (isZip ? unzip(bytes, DATA_FILE) : bytes).toString('utf8').replace(/^﻿/, '');
	try {
		return JSON.parse(text);
	} catch (err) {
		throw new UsageError(`${file} is not valid JSON: ${err.message}`);
	}
}

/**
 * Both shapes as rows with the API's names: brand_name, material_code and
 * `hexes` (every color in order) added; the other columns are named the same
 * in the API and in a backup's table.
 */
function rowsOf(json) {
	if (Array.isArray(json)) {
		return json.map((f) => ({
			...f,
			hexes: Array.isArray(f.color_hexes) ? f.color_hexes : [f.color_hex, f.color_hex_secondary]
		}));
	}
	const tables = json?.format === 'rollcall-backup' ? json.tables : null;
	if (tables && Array.isArray(tables.filaments)) {
		const brands = new Map((tables.brands ?? []).map((b) => [b.id, b.name]));
		const materials = new Map((tables.materials ?? []).map((m) => [m.id, m.code]));
		return tables.filaments.map((f) => {
			// models/filament.rs color_list: the second only with a first, the rest only with a second.
			const hexes = [f.color_hex];
			if (f.color_hex) hexes.push(f.color_hex_secondary);
			if (f.color_hex && f.color_hex_secondary)
				hexes.push(...String(f.extra_color_hexes ?? '').split(','));
			return {
				...f,
				brand_name: brands.get(f.brand_id),
				material_code: materials.get(f.material_id),
				hexes
			};
		});
	}
	throw new UsageError(
		'this is not Rollcall data: expected the list from GET /api/filaments or a Rollcall backup'
	);
}

// ---------------------------------------------------------------------------
// One filament row to one record

const text = (v) => (typeof v === 'string' ? v.trim() : '');
// The API sends numbers; a backup keeps decimals as text.
const num = (v) => {
	if (typeof v === 'string' && v.trim() !== '') v = Number(v);
	return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const hex = (h) => {
	const m = /^#?([0-9a-fA-F]{6})$/.exec(text(h));
	return m ? `#${m[1].toUpperCase()}` : null;
};

const RANGES = [
	['nozzle_temp_c', 'nozzle_temp_min_c', 'nozzle_temp_max_c'],
	['bed_temp_c', 'bed_temp_min_c', 'bed_temp_max_c'],
	['print_speed_mm_s', 'print_speed_min_mm_s', 'print_speed_max_mm_s']
];

/** A product link without its query string and fragment (referral codes, tracking, tokens); https only. */
function publicUrl(raw) {
	const given = text(raw);
	if (given === '') return { value: null };
	let u;
	try {
		u = new URL(given);
	} catch {
		return { value: null, note: 'source_url is not a web address; left out' };
	}
	if (u.protocol !== 'https:' || u.username || u.password) {
		return { value: null, note: 'source_url is not a plain https address; left out' };
	}
	const clean = u.origin + u.pathname;
	return {
		value: clean,
		note: u.search || u.hash ? 'source_url had a query string or fragment; removed' : null
	};
}

/** What an addition can carry from one filament, plus the one size it makes (or why not). */
function recordOf(row) {
	const brand = text(row.brand_name);
	const material = text(row.material_code);
	const product = text(row.product_name);
	const color = text(row.color_name);
	const label = [brand, product, color].filter(Boolean).join(' / ');
	const fields = {};
	const partial = [];
	const hexes = (row.hexes ?? []).map(hex).filter((h) => h !== null);
	if (hexes.length === 1) fields.color_hex = hexes[0];
	if (hexes.length > 1) {
		fields.color_hexes = hexes;
		if (row.multi_color === 'coextruded' || row.multi_color === 'gradient') {
			fields.multi_color = row.multi_color;
		}
	}
	if (typeof row.finish === 'string' && row.finish !== '') fields.finish = row.finish;
	for (const name of ['density_g_cm3', 'td_value']) {
		const v = num(row[name]);
		if (v !== null) fields[name] = v;
	}
	for (const [name, lo, hi] of RANGES) {
		const [a, b] = [num(row[lo]), num(row[hi])];
		if (a !== null && b !== null) fields[name] = [a, b];
		else if (a !== null || b !== null) {
			// An addition's range has both ends.
			partial.push({ name, which: a !== null ? `min ${a}` : `max ${b}` });
		}
	}
	const drying = {};
	if (num(row.drying_temp_c) !== null) drying.temp_c = num(row.drying_temp_c);
	if (num(row.drying_time_min) !== null) drying.time_min = num(row.drying_time_min);
	if (Object.keys(drying).length > 0) fields.drying = drying;
	if (typeof row.is_abrasive === 'boolean') fields.abrasive = row.is_abrasive;
	const url = publicUrl(row.source_url);
	if (url.value) fields.source_url = url.value;
	const notes = url.note ? [url.note] : [];

	const weight = num(row.nominal_weight_g);
	const diameter = num(row.diameter_mm);
	let size = null;
	let skip = null;
	if (weight === null || weight <= 0) skip = 'it has no nominal weight, so it can not make a size';
	else if (diameter === null) skip = 'it has no diameter, so it can not make a size';
	else {
		size = { weight_g: weight, diameter_mm: diameter };
		const tare = num(row.typical_tare_g);
		if (tare !== null && tare > 0) size.empty_spool_g = tare;
	}
	const key = `${matchKey(brand, material, color)}#${matchKey(product, '', '')}`;
	return { brand, material, product, color, label, fields, partial, notes, size, skip, key };
}

// ---------------------------------------------------------------------------
// Folding

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** One addition from records of the same filament; notes are what the maintainer should see. */
function fold(records) {
	const first = records[0];
	const notes = [];
	const addition = {
		brand: first.brand,
		material: first.material,
		product: first.product,
		color: first.color
	};
	const names = new Set(records.flatMap((r) => Object.keys(r.fields)));
	for (const name of names) {
		const values = records.map((r) => r.fields[name]).filter((v) => v !== undefined);
		addition[name] = values[0];
		const other = values.find((v) => !same(v, values[0]));
		if (other !== undefined) {
			notes.push(
				`conflict: ${first.label}: ${name} differs (${JSON.stringify(values[0])} and ${JSON.stringify(other)}); kept ${JSON.stringify(values[0])}`
			);
		}
	}
	for (const r of records) {
		for (const { name, which } of r.partial) {
			if (addition[name] === undefined) {
				notes.push(`note: ${first.label}: ${name} has only one end (${which}); left out`);
			}
		}
	}
	for (const n of new Set(records.flatMap((r) => r.notes)))
		notes.push(`note: ${first.label}: ${n}`);
	const sizes = [];
	for (const { size } of records) {
		const dupe = sizes.find(
			(s) => s.weight_g === size.weight_g && s.diameter_mm === size.diameter_mm
		);
		if (!dupe) sizes.push({ ...size });
		else if (dupe.empty_spool_g !== size.empty_spool_g) {
			notes.push(
				`conflict: ${first.label}: empty_spool_g differs for ${size.weight_g} g at ${size.diameter_mm} mm (${dupe.empty_spool_g} and ${size.empty_spool_g}); kept ${dupe.empty_spool_g}`
			);
		}
	}
	sizes.sort((a, b) => a.diameter_mm - b.diameter_mm || a.weight_g - b.weight_g);
	addition.sizes = sizes;
	return { addition, notes };
}

// ---------------------------------------------------------------------------
// Main

function parseArgs(argv) {
	const opts = { dataDir: 'data', dryRun: false };
	const positional = [];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--dry-run') opts.dryRun = true;
		else if (['--data', '--ofd', '--spoolmandb', '--submitted-by'].includes(a)) {
			if (argv[i + 1] === undefined) throw new UsageError(`${a} needs a value`);
			const name = a === '--data' ? 'dataDir' : a === '--submitted-by' ? 'submittedBy' : a.slice(2);
			opts[name] = argv[++i];
		} else if (a.startsWith('--')) throw new UsageError(`unknown option ${a}`);
		else positional.push(a);
	}
	if (positional.length !== 1) {
		throw new UsageError(
			'usage: node scripts/seed-from-rollcall.mjs <export.json | backup.zip> [--dry-run]'
		);
	}
	opts.input = positional[0];
	return opts;
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const rows = rowsOf(readInput(opts.input));
	const upstream = await loadUpstream({ ofd: opts.ofd, spoolmandb: opts.spoolmandb }).catch(
		(err) => {
			throw new UsageError(`could not load the upstream catalogs: ${err.message}`);
		}
	);

	const upstreamByKey = new Map();
	for (const r of upstream) {
		for (const k of r.keys) {
			if (!upstreamByKey.has(k)) upstreamByKey.set(k, []);
			upstreamByKey.get(k).push(r);
		}
	}
	// Additions already in data/, and (as they are planned) the ones this run makes.
	const taken = []; // { where, keys }
	const additionsDir = join(opts.dataDir, 'additions');
	if (existsSync(additionsDir)) {
		for (const file of jsonFilesUnder(additionsDir)) {
			try {
				const j = JSON.parse(readFileSync(file, 'utf8'));
				taken.push({
					where: file,
					keys: ofdKeys(text(j.brand), text(j.material), text(j.product), text(j.color))
				});
			} catch {
				// validate.mjs reports files that are not JSON.
			}
		}
	}

	const config = await prettier.resolveConfig(join(root, 'x.json'));
	const format = (json) =>
		prettier.format(JSON.stringify(json, null, 2) + '\n', {
			...config,
			filepath: join(root, 'x.json')
		});

	let written = 0;
	let skipped = 0;
	// Group, keeping the order the filaments came in.
	const groups = new Map();
	for (const row of rows) {
		const r = recordOf(row);
		if (r.skip) {
			skipped++;
			console.log(`skip: ${r.label || '(no name)'}: ${r.skip}`);
			continue;
		}
		if (!groups.has(r.key)) groups.set(r.key, []);
		groups.get(r.key).push(r);
	}

	const skip = (label, why) => {
		skipped++;
		console.log(`skip: ${label}: ${why}`);
	};
	for (const records of groups.values()) {
		const { addition, notes } = fold(records);
		const label = records[0].label;
		if (opts.submittedBy) addition.submitted_by = opts.submittedBy;

		const brandSlug = slugify(addition.brand);
		const fileSlug = slugify(`${addition.product} ${addition.color}`);
		if (!brandSlug || !fileSlug) {
			skip(label, 'its brand or name has no letters or digits to make a file name from');
			continue;
		}
		const rel = `${brandSlug}/${fileSlug}.json`;
		const keys = ofdKeys(addition.brand, addition.material, addition.product, addition.color);

		const hits = [...new Set(keys.flatMap((k) => upstreamByKey.get(k) ?? []))];
		if (hits.length > 0) {
			skip(
				label,
				`is already in ${hits.map((r) => `${SOURCE_LABEL[r.source]} (${r.id})`).join(' and ')}; submit a correction instead`
			);
			continue;
		}
		const have = taken.find((t) => t.keys.some((k) => keys.includes(k)));
		if (have) {
			skip(label, `is already in ${have.where}`);
			continue;
		}
		const target = join(opts.dataDir, 'additions', rel);
		if (existsSync(target)) {
			skip(label, `is already in ${target}`);
			continue;
		}
		const problems = checkAddition(addition, `data/additions/${rel}`);
		if (problems.length > 0) {
			skip(label, `fails the checks: ${problems.map((p) => `${p.field} ${p.message}`).join('; ')}`);
			continue;
		}

		for (const note of notes) console.log(note);
		taken.push({ where: target, keys });
		const body = await format(inSchemaOrder(addition));
		const sizes = `${addition.sizes.length} size${addition.sizes.length === 1 ? '' : 's'}`;
		if (opts.dryRun) console.log(`would write ${target} (${sizes})`);
		else {
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, body);
			console.log(`wrote ${target} (${sizes})`);
		}
		written++;
	}
	console.log(
		`\n${opts.dryRun ? 'Would write' : 'Wrote'} ${written} file(s); skipped ${skipped} filament(s) of ${rows.length} read.`
	);
}

main().catch((err) => {
	if (!(err instanceof UsageError)) throw err;
	console.error(err.message);
	process.exit(2);
});
