// Checks for additions and corrections: the JSON schemas, plus what a schema
// can't say (min <= max, barcode check digits, file path matches the names).

import { readFileSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';

/** @typedef {{ path: string, field: string, message: string }} Problem */

const readSchema = (name) =>
	JSON.parse(readFileSync(new URL(`../../schema/${name}`, import.meta.url), 'utf8'));

const additionSchema = readSchema('addition.schema.json');
const correctionSchema = readSchema('correction.schema.json');

const ajv = new Ajv({ allErrors: true, strict: true, verbose: true });
// A schema can carry its own message for a value that is wrong in a way
// the stock ajv text explains badly.
ajv.addKeyword({ keyword: 'x-message', schemaType: 'string' });
ajv.addSchema(additionSchema);
const validateAddition = ajv.compile(additionSchema);
const validateCorrection = ajv.compile(correctionSchema);

/** Lowercase, accents folded to ASCII, runs of other characters become one hyphen. */
export function slugify(text) {
	return String(text ?? '')
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

// ---------------------------------------------------------------------------
// Turning ajv errors into problems

/** "/sizes/0/diameter_mm" -> "sizes[0].diameter_mm" */
function fieldFromPointer(pointer) {
	let field = '';
	for (const part of pointer.split('/').slice(1)) {
		const token = part.replace(/~1/g, '/').replace(/~0/g, '~');
		field += /^\d+$/.test(token) ? `[${token}]` : field ? `.${token}` : token;
	}
	return field;
}

function schemaProblems(errors, path, prefix = '') {
	return (errors ?? []).map((err) => {
		let field = fieldFromPointer(err.instancePath);
		let message;
		if (err.keyword === 'required') {
			field = field ? `${field}.${err.params.missingProperty}` : err.params.missingProperty;
			message = 'is required';
		} else if (err.keyword === 'additionalProperties') {
			const name = err.params.additionalProperty;
			field = field ? `${field}.${name}` : name;
			message = 'is not a property Rollcall database files can have';
		} else if (err.keyword === 'enum') {
			message =
				err.parentSchema['x-message'] ?? `must be one of: ${err.params.allowedValues.join(', ')}`;
		} else {
			message = err.parentSchema?.['x-message'] ?? err.message;
		}
		return { path, field: joinField(prefix, field), message };
	});
}

function joinField(prefix, field) {
	if (!prefix) return field;
	if (!field) return prefix;
	return field.startsWith('[') ? prefix + field : `${prefix}.${field}`;
}

// ---------------------------------------------------------------------------
// Rules a schema can't express

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** GS1 check digit for EAN-13; a 12-digit UPC-A is the same with a leading 0. */
export function barcodeCheckDigitOk(code) {
	if (!/^(\d{12}|\d{13})$/.test(code)) return false;
	const digits = code.padStart(13, '0').split('').map(Number);
	let sum = 0;
	for (let i = 0; i < 12; i++) sum += digits[i] * (i % 2 === 0 ? 1 : 3);
	return (10 - (sum % 10)) % 10 === digits[12];
}

const RANGE_FIELDS = new Set(['nozzle_temp_c', 'bed_temp_c', 'print_speed_mm_s']);

/**
 * Extra checks on one value, by field name. Returns [{ field, message }]
 * with field relative to the value. Skips anything of the wrong type: the
 * schema already reports that.
 */
function valueRules(name, value) {
	const out = [];
	if (RANGE_FIELDS.has(name) && Array.isArray(value) && value.length === 2) {
		if (isNum(value[0]) && isNum(value[1]) && value[0] > value[1]) {
			out.push({
				field: '',
				message: 'the first number (min) must not be more than the second (max)'
			});
		}
	}
	if (name === 'barcodes' && Array.isArray(value)) {
		value.forEach((code, i) => {
			if (
				typeof code === 'string' &&
				/^(\d{12}|\d{13})$/.test(code) &&
				!barcodeCheckDigitOk(code)
			) {
				out.push({
					field: `[${i}]`,
					message: 'the check digit is wrong; check the digits against the barcode'
				});
			}
		});
	}
	return out;
}

function addRules(problems, path, base, relative) {
	for (const r of relative)
		problems.push({ path, field: joinField(base, r.field), message: r.message });
}

// ---------------------------------------------------------------------------
// File path rules

function normalizePath(path) {
	return String(path ?? '').replace(/\\/g, '/');
}

function pathMatches(path, expected) {
	const p = normalizePath(path);
	return p === expected || p.endsWith(`/${expected}`);
}

// ---------------------------------------------------------------------------
// Additions

/** @returns {Problem[]} */
export function checkAddition(obj, path) {
	const problems = [];
	if (!validateAddition(obj)) problems.push(...schemaProblems(validateAddition.errors, path));
	if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return problems;

	for (const name of RANGE_FIELDS) addRules(problems, path, name, valueRules(name, obj[name]));

	const hasHex = obj.color_hex !== undefined;
	const hasHexes = obj.color_hexes !== undefined;
	if (!hasHex && !hasHexes) {
		problems.push({
			path,
			field: 'color_hex',
			message: 'is required (or give color_hexes for a multi-color filament)'
		});
	}

	if (Array.isArray(obj.sizes)) {
		const seen = new Map();
		obj.sizes.forEach((size, i) => {
			if (size === null || typeof size !== 'object') return;
			addRules(problems, path, `sizes[${i}].barcodes`, valueRules('barcodes', size.barcodes));
			if (isNum(size.weight_g) && isNum(size.diameter_mm)) {
				const key = `${size.weight_g}|${size.diameter_mm}`;
				if (seen.has(key)) {
					problems.push({
						path,
						field: `sizes[${i}]`,
						message: `has the same weight and diameter as sizes[${seen.get(key)}]`
					});
				} else {
					seen.set(key, i);
				}
			}
		});
	}

	if (
		typeof obj.brand === 'string' &&
		typeof obj.color === 'string' &&
		typeof obj.product === 'string'
	) {
		const brandSlug = slugify(obj.brand);
		const fileSlug = slugify(`${obj.product} ${obj.color}`);
		if (brandSlug && fileSlug) {
			const expected = `data/additions/${brandSlug}/${fileSlug}.json`;
			if (!pathMatches(path, expected)) {
				problems.push({ path, field: '(path)', message: `the file should be at ${expected}` });
			}
		}
	}
	return problems;
}

// ---------------------------------------------------------------------------
// Corrections

// Each key a correction may change, and where its value rules live in the
// addition schema.
const SPEC_POINTERS = {
	color_hex: '#/properties/color_hex',
	color_hexes: '#/properties/color_hexes',
	multi_color: '#/properties/multi_color',
	finish: '#/properties/finish',
	translucent: '#/properties/translucent',
	glow: '#/properties/glow',
	density_g_cm3: '#/properties/density_g_cm3',
	td_value: '#/properties/td_value',
	nozzle_temp_c: '#/properties/nozzle_temp_c',
	bed_temp_c: '#/properties/bed_temp_c',
	print_speed_mm_s: '#/properties/print_speed_mm_s',
	drying: '#/properties/drying',
	'drying.temp_c': '#/properties/drying/properties/temp_c',
	'drying.time_min': '#/properties/drying/properties/time_min',
	abrasive: '#/properties/abrasive',
	discontinued: '#/properties/discontinued'
};
const IDENTITY_POINTERS = {
	brand: '#/properties/brand',
	material: '#/properties/material',
	product: '#/properties/product',
	color: '#/properties/color'
};
const SIZE_POINTERS = {
	weight_g: '#/$defs/size/properties/weight_g',
	empty_spool_g: '#/$defs/size/properties/empty_spool_g',
	spool_material: '#/$defs/size/properties/spool_material',
	refill: '#/$defs/size/properties/refill',
	spool_dimensions_mm: '#/$defs/size/properties/spool_dimensions_mm',
	barcodes: '#/$defs/size/properties/barcodes',
	discontinued: '#/$defs/size/properties/discontinued'
};

const SIZE_KEY = /^sizes\[(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)\]\.([a-z_]+)$/;
const DIAMETERS = [1.75, 2.85, 3];

const compiled = new Map();
function validatorFor(pointer) {
	if (!compiled.has(pointer)) {
		compiled.set(pointer, ajv.compile({ $ref: `${additionSchema.$id}${pointer}` }));
	}
	return compiled.get(pointer);
}

/** The value validator and rule name for a `fields` key, or an error message. */
function resolveFieldKey(key) {
	if (Object.hasOwn(SPEC_POINTERS, key)) return { pointer: SPEC_POINTERS[key], rule: key };
	if (Object.hasOwn(IDENTITY_POINTERS, key)) return { pointer: IDENTITY_POINTERS[key], rule: key };
	const m = SIZE_KEY.exec(key);
	if (m) {
		const weight = Number(m[1]);
		const diameter = Number(m[2]);
		const name = m[3];
		if (!DIAMETERS.includes(diameter)) {
			return { error: 'the diameter in sizes[weight,diameter] must be 1.75, 2.85 or 3' };
		}
		if (!(weight >= 50 && weight <= 10000)) {
			return { error: 'the weight in sizes[weight,diameter] must be between 50 and 10000 g' };
		}
		if (Object.hasOwn(SIZE_POINTERS, name)) return { pointer: SIZE_POINTERS[name], rule: name };
		return { error: `"${name}" is not a size field a correction can change` };
	}
	return {
		error:
			'is not a field a correction can change; use a Rollcall field name such as nozzle_temp_c, ' +
			'drying.time_min, brand, or sizes[1000,1.75].empty_spool_g'
	};
}

const SOURCES = ['ofd', 'spoolmandb', 'rollcall'];

function sourceForId(id) {
	if (id.startsWith('spoolmandb:')) return 'spoolmandb';
	if (id.startsWith('rollcall:')) return 'rollcall';
	return 'ofd';
}

/** @returns {Problem[]} */
export function checkCorrection(obj, path) {
	const problems = [];
	if (!validateCorrection(obj)) problems.push(...schemaProblems(validateCorrection.errors, path));
	if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return problems;

	let sourceOk = SOURCES.includes(obj.source);
	if (sourceOk && typeof obj.upstream_id === 'string' && obj.upstream_id.length > 0) {
		const expected = sourceForId(obj.upstream_id);
		if (obj.source !== expected) {
			sourceOk = false;
			problems.push({
				path,
				field: 'source',
				message: `is "${obj.source}" but upstream_id "${obj.upstream_id}" belongs to "${expected}"`
			});
		}
	}

	if (obj.fields !== null && typeof obj.fields === 'object' && !Array.isArray(obj.fields)) {
		for (const [key, value] of Object.entries(obj.fields)) {
			const field = `fields[${key}]`;
			const resolved = resolveFieldKey(key);
			if (resolved.error) {
				problems.push({ path, field, message: resolved.error });
				continue;
			}
			const validate = validatorFor(resolved.pointer);
			if (!validate(value)) {
				problems.push(...schemaProblems(validate.errors, path, field));
				continue;
			}
			addRules(problems, path, field, valueRules(resolved.rule, value));
		}
	}

	if (sourceOk && typeof obj.upstream_id === 'string' && obj.upstream_id.length > 0) {
		const bare = obj.upstream_id.replace(/^(spoolmandb|rollcall):/, '');
		const idSlug = slugify(bare);
		if (!idSlug) {
			problems.push({ path, field: 'upstream_id', message: 'needs at least one letter or digit' });
		} else {
			const expected = `data/corrections/${obj.source}/${idSlug}.json`;
			if (!pathMatches(path, expected)) {
				problems.push({ path, field: '(path)', message: `the file should be at ${expected}` });
			}
		}
	}
	return problems;
}
