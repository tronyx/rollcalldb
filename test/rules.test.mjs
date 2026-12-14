import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkAddition, checkCorrection, slugify } from '../scripts/lib/rules.mjs';

const fixture = (name) =>
	JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

const ADD_PATH = 'data/additions/sunlu/pla-matte-morandi-green.json';
const COR_PATH = 'data/corrections/ofd/sunlu-pla-matte-morandi-green.json';

const addition = (change = {}) => ({ ...fixture('addition-valid.json'), ...change });
const correction = (change = {}) => ({ ...fixture('correction-valid.json'), ...change });

function onlyProblem(problems, field) {
	assert.equal(problems.length, 1, JSON.stringify(problems));
	assert.ok(
		problems[0].field.startsWith(field),
		`field ${problems[0].field} should start with ${field}`
	);
	assert.ok(problems[0].message.length > 0);
}

test('slugify folds accents and collapses punctuation', () => {
	assert.equal(slugify('Prusament PLA — Galaxy Black!'), 'prusament-pla-galaxy-black');
	assert.equal(slugify('Café  Crème'), 'cafe-creme');
	assert.equal(slugify('  --x--  '), 'x');
});

test('a full valid addition has no problems', () => {
	assert.deepEqual(checkAddition(fixture('addition-valid.json'), ADD_PATH), []);
});

test('a problem carries the path it came from', () => {
	const obj = addition();
	delete obj.brand;
	const [p] = checkAddition(obj, ADD_PATH);
	assert.equal(p.path, ADD_PATH);
});

test('addition: missing brand', () => {
	const obj = addition();
	delete obj.brand;
	onlyProblem(checkAddition(obj, ADD_PATH), 'brand');
});

test('addition: color_hex wrong length', () => {
	onlyProblem(checkAddition(addition({ color_hex: '#12345' }), ADD_PATH), 'color_hex');
});

test('addition: lowercase hex is refused and says uppercase', () => {
	const problems = checkAddition(addition({ color_hex: '#7a8b6f' }), ADD_PATH);
	onlyProblem(problems, 'color_hex');
	assert.match(problems[0].message, /uppercase/i);
});

test('addition: nozzle min above max', () => {
	onlyProblem(checkAddition(addition({ nozzle_temp_c: [230, 200] }), ADD_PATH), 'nozzle_temp_c');
});

test('addition: nozzle below the sane range', () => {
	onlyProblem(checkAddition(addition({ nozzle_temp_c: [100, 200] }), ADD_PATH), 'nozzle_temp_c');
});

test('addition: empty sizes', () => {
	onlyProblem(checkAddition(addition({ sizes: [] }), ADD_PATH), 'sizes');
});

test('addition: diameter 2.0', () => {
	const obj = addition();
	obj.sizes[0].diameter_mm = 2.0;
	onlyProblem(checkAddition(obj, ADD_PATH), 'sizes[0].diameter_mm');
});

test('addition: barcode with a bad check digit', () => {
	const obj = addition();
	obj.sizes[0].barcodes = ['6938936716519'];
	onlyProblem(checkAddition(obj, ADD_PATH), 'sizes[0].barcodes');
});

test('addition: a valid UPC-A barcode passes', () => {
	const obj = addition();
	obj.sizes[0].barcodes = ['036000291452'];
	assert.deepEqual(checkAddition(obj, ADD_PATH), []);
});

test('addition: source_url must be https', () => {
	onlyProblem(
		checkAddition(addition({ source_url: 'http://example.com/pla' }), ADD_PATH),
		'source_url'
	);
});

test('addition: color_hexes with one entry', () => {
	const obj = addition({ color_hexes: ['#FF0000'] });
	delete obj.color_hex;
	onlyProblem(checkAddition(obj, ADD_PATH), 'color_hexes');
});

test('addition: neither color_hex nor color_hexes', () => {
	const obj = addition();
	delete obj.color_hex;
	onlyProblem(checkAddition(obj, ADD_PATH), 'color_hex');
});

test('addition: two hexes with multi_color is valid', () => {
	const obj = addition({ color_hexes: ['#FF0000', '#0000FF'], multi_color: 'gradient' });
	delete obj.color_hex;
	assert.deepEqual(checkAddition(obj, ADD_PATH), []);
});

test('addition: unknown property price', () => {
	onlyProblem(checkAddition(addition({ price: 19.99 }), ADD_PATH), 'price');
});

test('addition: two sizes with the same weight and diameter', () => {
	const obj = addition();
	obj.sizes.push({ ...obj.sizes[0], barcodes: [] });
	onlyProblem(checkAddition(obj, ADD_PATH), 'sizes[1]');
});

test('addition: drying out of range', () => {
	onlyProblem(
		checkAddition(addition({ drying: { temp_c: 200, time_min: 240 } }), ADD_PATH),
		'drying.temp_c'
	);
});

test('addition: path must match the slugs', () => {
	onlyProblem(checkAddition(addition(), 'data/additions/sunlu/some-other-name.json'), '(path)');
	onlyProblem(
		checkAddition(addition(), 'data/additions/Sunlu/pla-matte-morandi-green.json'),
		'(path)'
	);
});

test('addition: path may use backslashes, and an empty product is slugged without it', () => {
	assert.deepEqual(
		checkAddition(addition(), 'data\\additions\\sunlu\\pla-matte-morandi-green.json'),
		[]
	);
	const obj = addition({ product: '' });
	assert.deepEqual(checkAddition(obj, 'data/additions/sunlu/morandi-green.json'), []);
});

test('a full valid correction has no problems', () => {
	assert.deepEqual(checkCorrection(fixture('correction-valid.json'), COR_PATH), []);
});

test('correction: missing evidence_url', () => {
	const obj = correction();
	delete obj.evidence_url;
	onlyProblem(checkCorrection(obj, COR_PATH), 'evidence_url');
});

test('correction: empty fields', () => {
	onlyProblem(checkCorrection(correction({ fields: {} }), COR_PATH), 'fields');
});

test('correction: source other', () => {
	const problems = checkCorrection(correction({ source: 'other' }), COR_PATH);
	assert.ok(problems.some((p) => p.field === 'source'));
});

test('correction: source must agree with the id prefix', () => {
	const obj = correction({ source: 'ofd', upstream_id: 'spoolmandb:abc123' });
	onlyProblem(checkCorrection(obj, 'data/corrections/ofd/abc123.json'), 'source');
});

test('correction: spoolmandb and rollcall ids', () => {
	assert.deepEqual(
		checkCorrection(
			correction({ source: 'spoolmandb', upstream_id: 'spoolmandb:Abc 123' }),
			'data/corrections/spoolmandb/abc-123.json'
		),
		[]
	);
	assert.deepEqual(
		checkCorrection(
			correction({ source: 'rollcall', upstream_id: 'rollcall:additions/sunlu/pla' }),
			'data/corrections/rollcall/additions-sunlu-pla.json'
		),
		[]
	);
});

test('correction: unknown field key', () => {
	const obj = correction({ fields: { price: 12 } });
	onlyProblem(checkCorrection(obj, COR_PATH), 'fields');
});

test('correction: bad size selector and bad diameter in it', () => {
	onlyProblem(
		checkCorrection(correction({ fields: { 'sizes[1000].empty_spool_g': 150 } }), COR_PATH),
		'fields'
	);
	onlyProblem(
		checkCorrection(correction({ fields: { 'sizes[1000,2].empty_spool_g': 150 } }), COR_PATH),
		'fields'
	);
});

test('correction: value rules match the addition rules', () => {
	onlyProblem(
		checkCorrection(correction({ fields: { nozzle_temp_c: [230, 200] } }), COR_PATH),
		'fields'
	);
	onlyProblem(
		checkCorrection(correction({ fields: { color_hex: '#7a8b6f' } }), COR_PATH),
		'fields'
	);
	onlyProblem(
		checkCorrection(
			correction({ fields: { 'sizes[1000,1.75].barcodes': ['6938936716519'] } }),
			COR_PATH
		),
		'fields'
	);
	onlyProblem(
		checkCorrection(correction({ fields: { 'sizes[1000,1.75].empty_spool_g': 5000 } }), COR_PATH),
		'fields'
	);
});

test('correction: identity fields', () => {
	assert.deepEqual(
		checkCorrection(correction({ fields: { brand: 'Sunlu', product: '' } }), COR_PATH),
		[]
	);
	onlyProblem(checkCorrection(correction({ fields: { brand: '' } }), COR_PATH), 'fields');
});

test('correction: path must match source and id slug', () => {
	onlyProblem(checkCorrection(correction(), 'data/corrections/spoolmandb/x.json'), '(path)');
});

test('correction: unknown top-level property', () => {
	onlyProblem(checkCorrection(correction({ price: 1 }), COR_PATH), 'price');
});

test('correction: inherited object names are unknown fields, not crashes', () => {
	for (const key of ['constructor', 'toString', 'sizes[1000,1.75].constructor']) {
		onlyProblem(checkCorrection(correction({ fields: { [key]: 1 } }), COR_PATH), 'fields');
	}
	const own = JSON.parse('{"__proto__": 1}');
	onlyProblem(checkCorrection(correction({ fields: own }), COR_PATH), 'fields');
});
