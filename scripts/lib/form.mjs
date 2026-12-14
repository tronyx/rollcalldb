// Turns the body of an issue made from one of the two issue forms into the
// JSON file for the repository.
//
// GitHub renders a form as "### Label", a blank line, the answer, and so on, in
// the form's order; an empty box reads "_No response_". The labels and ids are
// read from the form files themselves (.github/ISSUE_TEMPLATE/), so the forms
// are the one place they are written down.

import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { checkAddition, checkCorrection, slugify } from './rules.mjs';

/** @typedef {import('./corrections.mjs').Problem} Problem */

const FORM_FILES = { addition: 'add-filament.yml', correction: 'correct-filament.yml' };

/** @type {Record<string, { byLabel: Map<string, { id: string, type: string }>, labelOf: Map<string, string> }>} */
const forms = {};
for (const [template, file] of Object.entries(FORM_FILES)) {
	const form = load(
		readFileSync(new URL(`../../.github/ISSUE_TEMPLATE/${file}`, import.meta.url), 'utf8')
	);
	const byLabel = new Map();
	const labelOf = new Map();
	for (const item of form.body) {
		if (!item.id) continue;
		byLabel.set(item.attributes.label, { id: item.id, type: item.type });
		labelOf.set(item.id, item.attributes.label);
	}
	forms[template] = { byLabel, labelOf };
}

const NO_RESPONSE = '_No response_';
const NOT_STATED = 'not stated'; // the first choice of every dropdown

/**
 * The answers by field id. A heading counts only when it is one of the form's
 * labels, so "### something" inside an answer stays in the answer.
 */
function readSections(body, byLabel) {
	const raw = {};
	const seen = new Set();
	let current = null;
	let lines = [];
	const flush = () => {
		if (current === null) return;
		let value = lines.join('\n').trim();
		if (value === NO_RESPONSE) value = '';
		if (byLabel.get(current).type === 'dropdown' && value.toLowerCase() === NOT_STATED) value = '';
		raw[byLabel.get(current).id] = value;
	};
	const text = String(body ?? '').replace(/\r\n?/g, '\n');
	for (const line of text.split('\n')) {
		const heading = /^### (.+?)\s*$/.exec(line);
		if (heading && byLabel.has(heading[1]) && !seen.has(heading[1])) {
			flush();
			seen.add(heading[1]);
			current = heading[1];
			lines = [];
		} else if (current !== null) {
			lines.push(line);
		}
	}
	flush();
	return raw;
}

const NUMBER = /^-?\d+(\.\d+)?$/;
const hex = (s) => {
	const v = s.trim().toUpperCase();
	return /^[0-9A-F]{6}$/.test(v) ? `#${v}` : v;
};
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const problem = (field, message) => ({ path: '(issue)', field, message });

// ---------------------------------------------------------------------------
// Additions

/** One size line: weight, diameter, empty spool, spool material, refill, outer×width×hub, barcodes. */
function parseSizeLine(line) {
	const parts = line.split(',').map((p) => p.trim());
	const [weight, diameter, empty, material, refill, dims] = parts;
	const barcodes = parts.slice(6).join(' ');
	const size = {};
	const errors = [];

	const number = (text, what) => {
		if (!NUMBER.test(text)) {
			errors.push(`${what} "${text}" is not a number`);
			return undefined;
		}
		return Number(text);
	};

	if (!weight) errors.push('needs a weight in g first');
	else size.weight_g = number(weight, 'the weight');
	if (!diameter) errors.push('needs a diameter in mm after the weight (1.75, 2.85 or 3)');
	else size.diameter_mm = number(diameter, 'the diameter');
	if (empty) size.empty_spool_g = number(empty, 'the empty spool weight');
	if (material) size.spool_material = material.toLowerCase();
	if (refill) {
		const r = refill.toLowerCase();
		if (['yes', 'true'].includes(r)) size.refill = true;
		else if (['no', 'false'].includes(r)) size.refill = false;
		else errors.push(`refill "${refill}" must be yes or no`);
	}
	if (dims) {
		const sides = dims.split(/\s*[x×]\s*/i);
		if (sides.length === 3 && sides.every((s) => NUMBER.test(s))) {
			size.spool_dimensions_mm = { outer: +sides[0], width: +sides[1], hub: +sides[2] };
		} else {
			errors.push(`the spool size "${dims}" must be outer×width×hub in mm, such as 200×65×53`);
		}
	}
	if (barcodes) {
		const codes = barcodes.split(/[\s,]+/).filter(Boolean);
		const bad = codes.find((c) => !/^\d{12,13}$/.test(c));
		if (bad) errors.push(`the barcode "${bad}" must be 12 or 13 digits, separated by spaces`);
		else size.barcodes = codes;
	}
	return { size, errors };
}

function parseSizes(text, label, problems) {
	const sizes = [];
	text.split('\n').forEach((line, i) => {
		const t = line.trim();
		if (!t) return;
		const { size, errors } = parseSizeLine(t);
		for (const e of errors) problems.push(problem(label, `line ${i + 1} ("${t}"): ${e}`));
		if (errors.length === 0) sizes.push(size);
	});
	return sizes;
}

function buildAddition(raw, labelOf, problems) {
	const text = (id) => raw[id] ?? '';
	const fail = (id, message) => problems.push(problem(labelOf.get(id), message));

	const number = (id) => {
		const t = text(id);
		if (!t) return undefined;
		if (!NUMBER.test(t)) {
			fail(id, `"${t}" is not a number; write only the number, without a unit`);
			return undefined;
		}
		return Number(t);
	};
	const yesNo = (id) => {
		const t = text(id).toLowerCase();
		if (!t) return undefined;
		if (t === 'yes') return true;
		if (t === 'no') return false;
		fail(id, `"${text(id)}" must be Yes or No`);
		return undefined;
	};
	const range = (minId, maxId) => {
		const min = number(minId);
		const max = number(maxId);
		if (!text(minId) && !text(maxId)) return undefined;
		if (!text(minId) || !text(maxId)) {
			fail(text(minId) ? maxId : minId, 'needs a number too: give both the lowest and the highest');
			return undefined;
		}
		return min === undefined || max === undefined ? undefined : [min, max];
	};

	const json = {};
	const put = (key, value) => {
		if (value !== undefined && value !== '') json[key] = value;
	};
	put('brand', oneLine(text('brand')));
	put('material', oneLine(text('material')));
	json.product = oneLine(text('product'));
	put('color', oneLine(text('color')));
	if (text('color_hex')) json.color_hex = hex(text('color_hex'));
	if (text('color_hexes')) {
		json.color_hexes = text('color_hexes')
			.split(/[\s,]+/)
			.filter(Boolean)
			.map(hex);
	}
	put('multi_color', text('multi_color').toLowerCase());
	put('finish', text('finish').toLowerCase());
	put('translucent', yesNo('translucent'));
	put('glow', yesNo('glow'));
	put('density_g_cm3', number('density_g_cm3'));
	put('td_value', number('td_value'));
	put('nozzle_temp_c', range('nozzle_temp_min', 'nozzle_temp_max'));
	put('bed_temp_c', range('bed_temp_min', 'bed_temp_max'));
	put('print_speed_mm_s', range('speed_min', 'speed_max'));
	const drying = {};
	const dryTemp = number('drying_temp');
	const dryTime = number('drying_time');
	if (dryTemp !== undefined) drying.temp_c = dryTemp;
	if (dryTime !== undefined) drying.time_min = dryTime;
	if (Object.keys(drying).length > 0) json.drying = drying;
	put('abrasive', yesNo('abrasive'));
	if (text('sizes')) json.sizes = parseSizes(text('sizes'), labelOf.get('sizes'), problems);
	put('source_url', text('source_url').trim());

	const brand = slugify(json.brand);
	const name = slugify(`${json.product} ${json.color ?? ''}`);
	const file = brand && name && json.color ? `data/additions/${brand}/${name}.json` : null;
	return { json, file };
}

// ---------------------------------------------------------------------------
// Corrections

const RENAMES = {
	new_brand: 'brand',
	new_material: 'material',
	new_product: 'product',
	new_color: 'color'
};
const ATTACHMENT = /https:\/\/github\.com\/user-attachments\/[^\s)"'<>\]]+/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/** The value of a `field = value` line: JSON when it looks like JSON, else text. */
function parseValue(text) {
	if (PLAIN_NUMBER.test(text) || ['true', 'false', 'null'].includes(text)) return JSON.parse(text);
	if (/^[[{"]/.test(text)) return JSON.parse(text); // throws when it is not JSON
	return text;
}

function normalizeValue(key, value) {
	if (key === 'color_hex' && typeof value === 'string') return hex(value);
	if (key === 'color_hexes') {
		const list = typeof value === 'string' ? value.split(/[\s,]+/).filter(Boolean) : value;
		return Array.isArray(list) ? list.map((h) => (typeof h === 'string' ? hex(h) : h)) : value;
	}
	if (key.endsWith('barcodes') && typeof value === 'string') {
		return value.split(/[\s,]+/).filter(Boolean);
	}
	return value;
}

function parseChanges(text, label, fields, problems) {
	const lineOf = {};
	text.split('\n').forEach((line, i) => {
		const t = line.trim();
		if (!t) return;
		const fail = (message) => problems.push(problem(label, `line ${i + 1} ("${t}"): ${message}`));
		const eq = t.indexOf('=');
		if (eq < 1) return fail('write it as field = new value');
		const key = t.slice(0, eq).trim();
		const valueText = t.slice(eq + 1).trim();
		if (!valueText) return fail(`${key} needs a new value after the =`);
		if (Object.hasOwn(fields, key))
			return fail(`${key} is set twice (also on line ${lineOf[key]})`);
		let value;
		try {
			value = parseValue(valueText);
		} catch {
			return fail(`"${valueText}" is not valid; check the brackets and commas of the list`);
		}
		lineOf[key] = i + 1;
		fields[key] = normalizeValue(key, value);
	});
}

function buildCorrection(raw, labelOf, problems) {
	const text = (id) => raw[id] ?? '';
	const upstreamId = text('upstream_id').trim();
	const source = upstreamId.startsWith('spoolmandb:')
		? 'spoolmandb'
		: upstreamId.startsWith('rollcall:')
			? 'rollcall'
			: 'ofd';

	const fields = {};
	const before = problems.length;
	parseChanges(text('field_changes'), labelOf.get('field_changes'), fields, problems);
	// The form can't require one or the other, so both boxes are optional.
	const renames = Object.keys(RENAMES).filter((id) => oneLine(text(id)));
	if (Object.keys(fields).length === 0 && renames.length === 0 && problems.length === before) {
		const names = Object.keys(RENAMES)
			.map((id) => `"${labelOf.get(id)}"`)
			.join(', ');
		problems.push(
			problem(
				labelOf.get('field_changes'),
				`needs at least one change, or fill in a name to fix in ${names}`
			)
		);
	}
	for (const [id, key] of Object.entries(RENAMES)) {
		const value = oneLine(text(id));
		if (!value) continue;
		if (Object.hasOwn(fields, key)) {
			problems.push(
				problem(
					labelOf.get(id),
					`${key} is already set in "${labelOf.get('field_changes')}"; give it in one place`
				)
			);
		} else {
			fields[key] = value;
		}
	}

	const json = { source };
	if (upstreamId) json.upstream_id = upstreamId;
	json.fields = fields;
	if (text('reason')) json.reason = text('reason');
	if (text('evidence_url')) json.evidence_url = text('evidence_url').trim();
	if (text('photo')) {
		const url = ATTACHMENT.exec(text('photo'))?.[0];
		if (url) json.photo_url = url;
		else {
			problems.push(
				problem(
					labelOf.get('photo'),
					'has no attached image; drag the photo into the box so that it becomes a link starting https://github.com/user-attachments/'
				)
			);
		}
	}

	const slug = slugify(upstreamId.replace(/^(spoolmandb|rollcall):/, ''));
	return { json, file: slug ? `data/corrections/${source}/${slug}.json` : null };
}

// ---------------------------------------------------------------------------

/**
 * @param {string} body the issue body
 * @param {'addition' | 'correction'} template
 * @returns {{ file: string, json: any } | { problems: Problem[] }}
 */
export function parseIssue(body, template) {
	const form = forms[template];
	if (!form) throw new Error(`unknown template: ${template}`);
	const raw = readSections(body, form.byLabel);
	const problems = [];
	const build = template === 'addition' ? buildAddition : buildCorrection;
	const { json, file } = build(raw, form.labelOf, problems);
	if (problems.length > 0) return { problems };

	const check = template === 'addition' ? checkAddition : checkCorrection;
	const found = check(json, file ?? '(issue)');
	if (found.length > 0) return { problems: found };
	if (!file) return { problems: [problem('(file)', 'the names give no file name')] };
	return { file, json };
}
