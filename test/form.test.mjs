import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { parseIssue } from '../scripts/lib/form.mjs';

// An issue body as GitHub renders an issue form: a "### Label" heading, a blank
// line, the value, a blank line. An empty box reads "_No response_".
const NONE = '_No response_';
const render = (sections) =>
	sections.map(([label, value]) => `### ${label}\n\n${value ?? NONE}`).join('\n\n') + '\n';

const oneColor = [
	['Brand', 'Sunlu'],
	['Material', 'PLA'],
	['Product line', 'PLA Matte'],
	['Color name', 'Black'],
	['Color (hex)', '#1b1b1b'],
	['Colors (hex), for a multi-color filament', null],
	['Multi-color type', 'Not stated'],
	['Finish', 'matte'],
	['Translucent', 'Not stated'],
	['Glows in the dark', 'No'],
	['Density (g/cm³)', '1.24'],
	['Transmission distance (TD)', null],
	['Nozzle temperature, lowest (°C)', '190'],
	['Nozzle temperature, highest (°C)', '230'],
	['Bed temperature, lowest (°C)', '50'],
	['Bed temperature, highest (°C)', '60'],
	['Print speed, lowest (mm/s)', null],
	['Print speed, highest (mm/s)', null],
	['Drying temperature (°C)', '55'],
	['Drying time (minutes)', '360'],
	['Abrasive', 'Not stated'],
	['Sizes', '1000, 1.75, 150, cardboard, no, 200×65×53, 6938936716518\n250, 1.75'],
	["Maker's product page", 'https://www.example.com/products/pla-matte'],
	['Where the values came from', null]
];
const replace = (sections, label, value) =>
	sections.map((s) => (s[0] === label ? [label, value] : s));

test('a one-color addition becomes its JSON file', () => {
	const result = parseIssue(render(oneColor), 'addition');
	assert.equal(result.problems, undefined, JSON.stringify(result.problems));
	assert.equal(result.file, 'data/additions/sunlu/pla-matte-black.json');
	assert.deepEqual(result.json, {
		brand: 'Sunlu',
		material: 'PLA',
		product: 'PLA Matte',
		color: 'Black',
		color_hex: '#1B1B1B',
		finish: 'matte',
		glow: false,
		density_g_cm3: 1.24,
		nozzle_temp_c: [190, 230],
		bed_temp_c: [50, 60],
		drying: { temp_c: 55, time_min: 360 },
		sizes: [
			{
				weight_g: 1000,
				diameter_mm: 1.75,
				empty_spool_g: 150,
				spool_material: 'cardboard',
				refill: false,
				spool_dimensions_mm: { outer: 200, width: 65, hub: 53 },
				barcodes: ['6938936716518']
			},
			{ weight_g: 250, diameter_mm: 1.75 }
		],
		source_url: 'https://www.example.com/products/pla-matte'
	});
});

test('a multi-color addition keeps the order of its hex colors', () => {
	let s = replace(oneColor, 'Color (hex)', null);
	s = replace(s, 'Colors (hex), for a multi-color filament', '#ff0000, #00ff00 0000FF');
	s = replace(s, 'Multi-color type', 'gradient');
	s = replace(s, 'Product line', 'Rainbow');
	s = replace(s, 'Color name', 'Rainbow Mix');
	const result = parseIssue(render(s), 'addition');
	assert.equal(result.problems, undefined, JSON.stringify(result.problems));
	assert.equal(result.file, 'data/additions/sunlu/rainbow-rainbow-mix.json');
	assert.deepEqual(result.json.color_hexes, ['#FF0000', '#00FF00', '#0000FF']);
	assert.equal(result.json.color_hex, undefined);
	assert.equal(result.json.multi_color, 'gradient');
});

test('_No response_ and "Not stated" mean empty', () => {
	const result = parseIssue(render(oneColor), 'addition');
	for (const key of [
		'color_hexes',
		'multi_color',
		'translucent',
		'abrasive',
		'td_value',
		'print_speed_mm_s',
		'ai_note'
	]) {
		assert.equal(Object.hasOwn(result.json, key), false, key);
	}
	// An empty product line is an empty string: the schema asks for the key.
	const s = replace(oneColor, 'Product line', null);
	const noProduct = parseIssue(render(s), 'addition');
	assert.equal(noProduct.json.product, '');
	assert.equal(noProduct.file, 'data/additions/sunlu/black.json');
});

test('Yes and No become true and false', () => {
	let s = replace(oneColor, 'Translucent', 'Yes');
	s = replace(s, 'Abrasive', 'No');
	const { json } = parseIssue(render(s), 'addition');
	assert.equal(json.translucent, true);
	assert.equal(json.abrasive, false);
});

test('a number with a unit is a problem naming the field', () => {
	const s = replace(oneColor, 'Nozzle temperature, highest (°C)', '230C');
	const { problems } = parseIssue(render(s), 'addition');
	assert.equal(problems.length, 1);
	assert.match(problems[0].field, /Nozzle temperature, highest/);
	assert.match(problems[0].message, /"230C"/);
	assert.match(problems[0].message, /number/);
});

test('one end of a range without the other is a problem', () => {
	const s = replace(oneColor, 'Bed temperature, highest (°C)', null);
	const { problems } = parseIssue(render(s), 'addition');
	assert.equal(problems.length, 1);
	assert.match(problems[0].message, /both/);
});

test('size lines accept x or ×, empty middle values and several barcodes', () => {
	const sizes = [
		'1000, 1.75, , cardboard',
		'750,2.85,,,yes,200 x 65 x 53,6938936716518 4006381333931',
		'',
		'500, 3, 120'
	].join('\n');
	const { json, problems } = parseIssue(render(replace(oneColor, 'Sizes', sizes)), 'addition');
	assert.equal(problems, undefined, JSON.stringify(problems));
	assert.deepEqual(json.sizes, [
		{ weight_g: 1000, diameter_mm: 1.75, spool_material: 'cardboard' },
		{
			weight_g: 750,
			diameter_mm: 2.85,
			refill: true,
			spool_dimensions_mm: { outer: 200, width: 65, hub: 53 },
			barcodes: ['6938936716518', '4006381333931']
		},
		{ weight_g: 500, diameter_mm: 3, empty_spool_g: 120 }
	]);
});

test('bad size lines give problems naming the line and its text', () => {
	const sizes = [
		'1000, 1.75',
		'1kg, 1.75',
		'1000',
		'1000, 1.75, 150, cardboard, maybe',
		'1000, 1.75, , , , 200x65',
		'1000, 1.75, , , , , 12ab'
	].join('\n');
	const { problems } = parseIssue(render(replace(oneColor, 'Sizes', sizes)), 'addition');
	assert.equal(problems.length, 5, JSON.stringify(problems));
	const lines = problems.map((p) => p.message.match(/^line (\d+)/)?.[1]);
	assert.deepEqual(lines, ['2', '3', '4', '5', '6']);
	assert.ok(problems.every((p) => p.field === 'Sizes'));
	assert.match(problems[0].message, /"1kg, 1.75"/);
	assert.match(problems[0].message, /weight/);
	assert.match(problems[1].message, /diameter/);
	assert.match(problems[2].message, /refill/);
	assert.match(problems[3].message, /outer×width×hub/);
	assert.match(problems[4].message, /barcode/);
});

test('the checks on the finished file come back as problems', () => {
	const s = replace(oneColor, 'Nozzle temperature, lowest (°C)', '250');
	const { problems, file } = parseIssue(render(s), 'addition');
	assert.equal(file, undefined);
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'nozzle_temp_c');
	assert.match(problems[0].message, /min/);
});

test('missing required values are problems, not a crash', () => {
	const s = replace(replace(oneColor, 'Brand', null), 'Sizes', null);
	const { problems } = parseIssue(render(s), 'addition');
	assert.ok(problems.some((p) => p.field === 'brand'));
	assert.ok(problems.some((p) => p.field === 'sizes'));
	assert.ok(parseIssue('', 'addition').problems.length > 0);
});

test('a heading inside a value is part of the value', () => {
	const s = replace(oneColor, 'Where the values came from', 'Read by AI.\n\n### Brand\n\nnot this');
	const { json } = parseIssue(render(s), 'addition');
	assert.equal(json.brand, 'Sunlu');
});

test('Windows line endings are fine', () => {
	const result = parseIssue(render(oneColor).replace(/\n/g, '\r\n'), 'addition');
	assert.equal(result.problems, undefined, JSON.stringify(result.problems));
	assert.equal(result.json.sizes.length, 2);
});

// ---------------------------------------------------------------------------
// Corrections

const correction = [
	['Filament id', 'v-galaxy-black'],
	[
		'What to change',
		'nozzle_temp_c = [200, 230]\nsizes[1000,1.75].empty_spool_g = 150\nfinish = matte'
	],
	['Correct brand', null],
	['Correct material', null],
	['Correct product line', null],
	['Correct color name', null],
	['Reason', 'The maker’s page says 200–230 °C.'],
	['Evidence link', 'https://www.example.com/products/galaxy'],
	['Photo of the label or box', null]
];

test('a correction with field changes becomes its JSON file', () => {
	const result = parseIssue(render(correction), 'correction');
	assert.equal(result.problems, undefined, JSON.stringify(result.problems));
	assert.equal(result.file, 'data/corrections/ofd/v-galaxy-black.json');
	assert.deepEqual(result.json, {
		source: 'ofd',
		upstream_id: 'v-galaxy-black',
		fields: {
			nozzle_temp_c: [200, 230],
			'sizes[1000,1.75].empty_spool_g': 150,
			finish: 'matte'
		},
		reason: 'The maker’s page says 200–230 °C.',
		evidence_url: 'https://www.example.com/products/galaxy'
	});
});

test('the source comes from the id prefix', () => {
	const sm = parseIssue(
		render(replace(correction, 'Filament id', 'spoolmandb:abc_123')),
		'correction'
	);
	assert.equal(sm.json.source, 'spoolmandb');
	assert.equal(sm.file, 'data/corrections/spoolmandb/abc-123.json');
	const rc = parseIssue(
		render(replace(correction, 'Filament id', 'rollcall:additions/sunlu/black')),
		'correction'
	);
	assert.equal(rc.json.source, 'rollcall');
	assert.equal(rc.file, 'data/corrections/rollcall/additions-sunlu-black.json');
});

test('values that look like JSON are parsed, the rest stay text', () => {
	const changes = [
		'density_g_cm3 = 1.24',
		'glow = true',
		'translucent=false',
		'color_hex = #ff8800',
		'bed_temp_c = [50, 60]',
		'finish = "silk"',
		'sizes[1000,1.75].spool_material = cardboard',
		''
	].join('\n');
	const { json, problems } = parseIssue(
		render(replace(correction, 'What to change', changes)),
		'correction'
	);
	assert.equal(problems, undefined, JSON.stringify(problems));
	assert.deepEqual(json.fields, {
		density_g_cm3: 1.24,
		glow: true,
		translucent: false,
		color_hex: '#FF8800',
		bed_temp_c: [50, 60],
		finish: 'silk',
		'sizes[1000,1.75].spool_material': 'cardboard'
	});
});

test('a line that is not field = value is a problem naming the line', () => {
	const changes =
		'nozzle_temp_c = [200, 230]\nfinish matte\nbed_temp_c = [50, 60\nfinish = glossy\nfinish = matte';
	const { problems } = parseIssue(
		render(replace(correction, 'What to change', changes)),
		'correction'
	);
	assert.equal(problems.length, 3, JSON.stringify(problems));
	assert.match(problems[0].message, /^line 2 \("finish matte"\)/);
	assert.match(problems[1].message, /^line 3/);
	assert.match(problems[2].message, /^line 5/);
	assert.match(problems[2].message, /twice/);
});

test('a rename becomes fields, with a photo as photo_url', () => {
	let s = replace(correction, 'What to change', null);
	s = replace(s, 'Correct brand', 'Sunlu');
	s = replace(s, 'Correct color name', 'Jet Black');
	s = replace(s, 'Filament id', 'rollcall:x');
	s = replace(
		s,
		'Photo of the label or box',
		'![IMG_1234](https://github.com/user-attachments/assets/0b1c2d3e-aaaa-bbbb-cccc-1234567890ab)'
	);
	const { json, problems } = parseIssue(render(s), 'correction');
	assert.equal(problems, undefined, JSON.stringify(problems));
	assert.deepEqual(json.fields, { brand: 'Sunlu', color: 'Jet Black' });
	assert.equal(
		json.photo_url,
		'https://github.com/user-attachments/assets/0b1c2d3e-aaaa-bbbb-cccc-1234567890ab'
	);
});

test('the first attachment link wins, in an img tag too', () => {
	const photo =
		'<img width="300" alt="box" src="https://github.com/user-attachments/assets/aaa-111" />\n' +
		'![b](https://github.com/user-attachments/assets/bbb-222)';
	const { json } = parseIssue(
		render(replace(correction, 'Photo of the label or box', photo)),
		'correction'
	);
	assert.equal(json.photo_url, 'https://github.com/user-attachments/assets/aaa-111');
});

test('a photo box with no attached image is a problem', () => {
	const { problems } = parseIssue(
		render(replace(correction, 'Photo of the label or box', 'see my other issue')),
		'correction'
	);
	assert.equal(problems.length, 1);
	assert.match(problems[0].field, /Photo/);
});

test('a correction with no changes or a repeated field is a problem', () => {
	const none = parseIssue(render(replace(correction, 'What to change', null)), 'correction');
	assert.ok(none.problems.length > 0);
	const twice = parseIssue(
		render(replace(replace(correction, 'What to change', 'brand = A'), 'Correct brand', 'B')),
		'correction'
	);
	assert.ok(twice.problems.some((p) => /twice|already/.test(p.message)));
});

test('a rename alone, without What to change, is a correction', () => {
	// GitHub can't require "one or the other", so the form requires neither.
	const form = load(
		readFileSync(new URL('../.github/ISSUE_TEMPLATE/correct-filament.yml', import.meta.url), 'utf8')
	);
	const changes = form.body.find((i) => i.id === 'field_changes');
	assert.notEqual(changes.validations?.required, true);

	const s = replace(replace(correction, 'What to change', null), 'Correct color name', 'Jet Black');
	const { json, file, problems } = parseIssue(render(s), 'correction');
	assert.equal(problems, undefined, JSON.stringify(problems));
	assert.equal(file, 'data/corrections/ofd/v-galaxy-black.json');
	assert.deepEqual(json.fields, { color: 'Jet Black' });
});

test('a correction with neither a change nor a rename says to give one', () => {
	const { problems } = parseIssue(
		render(replace(correction, 'What to change', null)),
		'correction'
	);
	assert.equal(problems.length, 1, JSON.stringify(problems));
	assert.equal(problems[0].field, 'What to change');
	assert.match(problems[0].message, /at least one change/);
	assert.match(problems[0].message, /Correct brand/);
	// Blank lines alone are no change either.
	const blank = parseIssue(render(replace(correction, 'What to change', '\n\n')), 'correction');
	assert.match(blank.problems[0].message, /at least one change/);
});

test('the checks on a correction come back as problems', () => {
	const { problems } = parseIssue(
		render(replace(correction, 'What to change', 'nozzle_temp_c = [230, 200]')),
		'correction'
	);
	assert.equal(problems.length, 1);
	assert.match(problems[0].field, /nozzle_temp_c/);
});
