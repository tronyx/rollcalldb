// How dist/filaments.json is shaped: the version, the key order and the
// catalog entries for additions and corrections.

import { readFileSync } from 'node:fs';
import { isIdentity } from './corrections.mjs';

const loadSchema = (name) =>
	JSON.parse(readFileSync(new URL(`../../schema/${name}.schema.json`, import.meta.url), 'utf8'));
const additionSchema = loadSchema('addition');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Follows a "#/$defs/name" reference in the addition schema. */
function resolve(schema) {
	if (schema?.$ref?.startsWith('#/$defs/')) return additionSchema.$defs[schema.$ref.slice(8)];
	return schema;
}

/**
 * The value with its object keys in the order the schema lists them, at every
 * level; keys the schema does not list follow, in their own order.
 */
function ordered(value, schema) {
	const s = resolve(schema);
	if (Array.isArray(value)) return value.map((v) => ordered(v, s?.items));
	if (!isObject(value)) return value;
	const props = s?.properties ?? {};
	const out = {};
	for (const key of Object.keys(props)) {
		if (Object.hasOwn(value, key)) out[key] = ordered(value[key], props[key]);
	}
	for (const key of Object.keys(value)) {
		if (!Object.hasOwn(out, key)) out[key] = value[key];
	}
	return out;
}

const pad = (n) => String(n).padStart(2, '0');

/** YYYY.MM.DD.N: the UTC date and the number of commits made that day (at least 1). */
export function versionFor(now, commitsToday) {
	const day = `${now.getUTCFullYear()}.${pad(now.getUTCMonth() + 1)}.${pad(now.getUTCDate())}`;
	return `${day}.${Math.max(1, commitsToday)}`;
}

/**
 * An addition file as the catalog has it: id first, then the schema's order,
 * without submitted_by (personal, and Rollcall does not need it).
 */
export function catalogAddition(id, json) {
	const { submitted_by: _omitted, ...rest } = json;
	return { id, ...ordered(rest, additionSchema) };
}

/** A correction as the catalog has it: only what Rollcall applies. */
export function catalogCorrection(json) {
	return { upstream_id: json.upstream_id, fields: json.fields, identity: isIdentity(json) };
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @param {{ id: string, json: any }[]} additions
 * @param {{ path: string, json: any }[]} corrections
 */
export function catalogOf(additions, corrections, now, commitsToday) {
	return {
		version: versionFor(now, commitsToday),
		generated_at: now.toISOString(),
		additions: additions
			.map((a) => catalogAddition(a.id, a.json))
			.sort((a, b) => compare(a.id, b.id)),
		corrections: [...corrections]
			.sort((a, b) => compare(a.json.upstream_id, b.json.upstream_id) || compare(a.path, b.path))
			.map((c) => catalogCorrection(c.json))
	};
}

/** The text of the file: 2-space JSON and a final newline. */
export const serialize = (catalog) => JSON.stringify(catalog, null, 2) + '\n';

/** An addition's keys in the schema's order, as the files under data/ have them. */
export const inSchemaOrder = (json) => ordered(json, additionSchema);
