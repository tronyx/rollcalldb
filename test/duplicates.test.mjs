import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findDuplicates } from '../scripts/lib/duplicates.mjs';
import { matchKey, ofdKeys } from '../scripts/lib/keys.mjs';
import { loadUpstream, parseSpoolmanDb } from '../scripts/lib/upstream.mjs';

const fixturePath = (name) =>
	new URL(`./fixtures/${name}`, import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const fixture = (name) => JSON.parse(readFileSync(fixturePath(name), 'utf8'));

const upstream = await loadUpstream({
	ofd: fixturePath('ofd-all.json'),
	spoolmandb: fixturePath('spoolmandb-filaments.json')
});
const byId = (id) => upstream.find((r) => r.id === id);

const addition = (change = {}) => ({
	...fixture('addition-valid.json'),
	brand: 'Nobody',
	color: 'Unique Teal',
	sizes: [{ weight_g: 1000, diameter_mm: 1.75 }],
	...change
});
const file = (path, json) => ({ path, json });

test('OFD and SpoolmanDB records load with Rollcall ids', () => {
	const ofd = byId('v-galaxy-black');
	assert.equal(ofd.source, 'ofd');
	assert.equal(ofd.brand, 'Prusament');
	assert.equal(ofd.material, 'PLA');
	assert.equal(ofd.product, 'PLA');
	assert.equal(ofd.color, 'Galaxy Black');
	assert.deepEqual(ofd.keys, ['prusament|pla|galaxyblack']);
	assert.deepEqual(
		ofd.sizes.map((s) => [s.weight_g, s.diameter_mm, s.empty_spool_g]),
		[
			[1000, 1.75, 193],
			[2000, 1.75, undefined],
			[1000, 2.85, undefined]
		]
	);
	assert.deepEqual(ofd.fields.nozzle_temp_c, [205, 225]);
	assert.deepEqual(ofd.fields.drying, { temp_c: 50, time_min: 240 });
	assert.equal(ofd.fields.density_g_cm3, 1.24);
	assert.equal(ofd.fields.color_hex, '#3D3E3D');
	assert.equal(ofd.fields.discontinued, false);

	const spool = byId('spoolmandb:bambulab_pla_jadewhite');
	assert.equal(spool.source, 'spoolmandb');
	assert.equal(spool.brand, 'Bambu Lab');
	assert.deepEqual(spool.keys, ['bambulab|pla|jadewhite']);
	assert.deepEqual(
		spool.sizes.map((s) => s.weight_g),
		[1000, 500]
	);
	assert.deepEqual(spool.fields.nozzle_temp_c, [190, 230]);
	assert.equal(spool.fields.color_hex, '#FFFFFF');
});

test('rows Rollcall skips are skipped', () => {
	assert.equal(byId('v-orphan'), undefined);
	assert.equal(upstream.filter((r) => r.source === 'spoolmandb').length, 5);
	assert.equal(upstream.filter((r) => r.source === 'ofd').length, 6);
});

test('colors, finish and units follow Rollcall', () => {
	const duo = byId('v-silk-duo');
	assert.deepEqual(duo.fields.color_hexes, ['#D4AF37', '#C0C0C0']);
	assert.equal(duo.fields.multi_color, 'coextruded');
	assert.equal(duo.fields.finish, 'silk');
	assert.deepEqual(byId('v-esun-black').fields.bed_temp_c, [0, 60]);
	assert.deepEqual(byId('v-esun-black').fields.print_speed_mm_s, [40, 100]);
	assert.equal(byId('v-old-black').fields.discontinued, true);
	const tpu = byId('spoolmandb:polymaker_flexible(tpu)_panchromablue');
	assert.equal(tpu.material, 'TPU');
	assert.deepEqual(tpu.fields.color_hexes, ['#0000FF', '#00FF00']);
	assert.equal(byId('spoolmandb:prusament_pla_galaxyblack').fields.td_value, 0.3);
	assert.equal(byId('spoolmandb:prusament_pla_galaxyblack').fields.finish, 'sparkle');
	assert.equal(byId('spoolmandb:esun_pla_rainbow').fields.multi_color, 'gradient');
});

test('a new filament has no problems', () => {
	assert.deepEqual(
		findDuplicates([file('data/additions/nobody/a.json', addition())], upstream),
		[]
	);
});

test('an addition equal to an OFD color in another case names that record', () => {
	const json = addition({
		brand: 'PRUSAMENT',
		material: 'pla',
		product: '',
		color: 'GALAXY  black'
	});
	const problems = findDuplicates([file('data/additions/prusament/x.json', json)], upstream);
	assert.equal(problems.length, 2, JSON.stringify(problems));
	assert.equal(problems[0].field, 'color');
	assert.equal(problems[0].path, 'data/additions/prusament/x.json');
	assert.match(problems[0].message, /Open Filament Database/);
	assert.match(problems[0].message, /v-galaxy-black/);
	assert.match(problems[1].message, /spoolmandb:prusament_pla_galaxyblack/);
});

test('an addition equal to a SpoolmanDB color names that record', () => {
	const json = addition({ brand: 'bambu lab', material: 'PLA', color: 'jade-white' });
	const problems = findDuplicates([file('data/additions/b/x.json', json)], upstream);
	assert.ok(
		problems.some(
			(p) => /SpoolmanDB/.test(p.message) && /spoolmandb:bambulab_pla_jadewhite/.test(p.message)
		)
	);
});

test('the product line matches too', () => {
	// OFD: Prusament, "Prusament PLA" -> product PLA; "PETG" product "Prusa Orange" has no line.
	const json = addition({ brand: 'Esun', material: 'PLA', product: 'PLA+ Silk', color: 'Duo' });
	assert.deepEqual(findDuplicates([file('p', json)], upstream), []);
	const dup = addition({ brand: 'Esun', material: 'PLA+', product: 'PLA+', color: 'Black' });
	assert.equal(findDuplicates([file('p', dup)], upstream).length, 1);
});

test('a PLA is not a duplicate of a PLA+ in the same color', () => {
	// OFD has eSUN "PLA+" Black with material PLA: the product name makes it a PLA+.
	const plain = addition({ brand: 'eSUN', material: 'PLA', product: 'PLA-Silk', color: 'Black' });
	assert.deepEqual(findDuplicates([file('p', plain)], upstream), []);
	const plus = addition({ brand: 'eSUN', material: 'PLA', product: 'PLA Plus', color: 'Black' });
	assert.equal(findDuplicates([file('p', plus)], upstream).length, 1);
});

test('two additions with the same key fail, each naming the other', () => {
	const a = file('data/additions/nobody/a.json', addition({ color: 'Unique Teal' }));
	const b = file('data/additions/nobody/b.json', addition({ color: 'unique-teal' }));
	const problems = findDuplicates([a, b], upstream);
	assert.equal(problems.length, 2);
	assert.deepEqual(problems.map((p) => p.path).sort(), [a.path, b.path]);
	assert.match(problems.find((p) => p.path === a.path).message, /data\/additions\/nobody\/b\.json/);
	assert.match(problems.find((p) => p.path === b.path).message, /data\/additions\/nobody\/a\.json/);
});

test('a barcode used by two additions fails', () => {
	const sizes = (code) => [{ weight_g: 1000, diameter_mm: 1.75, barcodes: [code] }];
	const a = file('a.json', addition({ color: 'One', sizes: sizes('6938936716518') }));
	const b = file('b.json', addition({ color: 'Two', sizes: sizes('6938936716518') }));
	const problems = findDuplicates([a, b], upstream);
	assert.equal(problems.length, 2);
	assert.ok(problems.every((p) => p.field === 'sizes[0].barcodes'));
	assert.match(problems[0].message, /b\.json/);
});

test('a barcode already used upstream fails, UPC-A or EAN-13', async () => {
	const withCodes = await loadUpstream({
		ofd: fixturePath('ofd-barcodes.json'),
		spoolmandb: fixturePath('spoolmandb-filaments.json')
	});
	const blue = withCodes.find((r) => r.id === 'v-acme-blue');
	assert.deepEqual(
		blue.sizes.map((s) => s.barcodes),
		[['6938936716518'], ['036000291452']]
	);
	const sizes = [
		{ weight_g: 1000, diameter_mm: 1.75, barcodes: ['6938936716518'] },
		{ weight_g: 500, diameter_mm: 1.75, barcodes: ['0036000291452'] }
	];
	const problems = findDuplicates([file('a.json', addition({ sizes }))], withCodes);
	assert.deepEqual(
		problems.map((p) => p.field),
		['sizes[0].barcodes', 'sizes[1].barcodes']
	);
	assert.match(problems[0].message, /v-acme-blue/);
});

test('a range with one end keeps it as [min, null] or [null, max]', async () => {
	const halves = await loadUpstream({
		ofd: fixturePath('ofd-halves.json'),
		spoolmandb: fixturePath('spoolmandb-filaments.json')
	});
	const f = (id) => halves.find((r) => r.id === id).fields;
	assert.deepEqual(f('v-max').nozzle_temp_c, [null, 220]);
	assert.deepEqual(f('v-max').bed_temp_c, [null, 60]);
	assert.deepEqual(f('v-max').print_speed_mm_s, [null, 150]);
	assert.deepEqual(f('v-min').nozzle_temp_c, [190, null]);
	assert.deepEqual(f('v-min').bed_temp_c, [0, null]);
	assert.deepEqual(f('v-min').print_speed_mm_s, [30, null]);
	assert.equal('nozzle_temp_c' in f('v-none'), false);
	assert.equal('bed_temp_c' in f('v-none'), false);
	assert.equal('print_speed_mm_s' in f('v-none'), false);
});

// Upstream records as loadUpstream makes them, for Sunlu's lines.
const record = (id, source, product, color) => ({
	id,
	source,
	brand: 'Sunlu',
	material: 'PLA',
	product,
	color,
	keys:
		source === 'spoolmandb'
			? [matchKey('Sunlu', 'PLA', color)]
			: ofdKeys('Sunlu', 'PLA', product, color),
	sizes: [],
	fields: {}
});
const matte = (change = {}) =>
	addition({ brand: 'Sunlu', material: 'PLA', product: 'PLA Matte', color: 'Black', ...change });

test('another product line in the same color is a filament of its own', () => {
	const silk = record('v-sunlu-silk-black', 'ofd', 'PLA Silk', 'Black');
	assert.deepEqual(findDuplicates([file('data/additions/sunlu/m.json', matte())], [silk]), []);
	// With the brand in the product name, too.
	const named = matte({ product: 'Sunlu PLA Matte' });
	assert.deepEqual(findDuplicates([file('data/additions/sunlu/m.json', named)], [silk]), []);
});

test('the same product line, or a record without one, is still a duplicate', () => {
	const same = record('v-sunlu-matte-black', 'ofd', 'PLA Matte', 'Black');
	const problems = findDuplicates([file('m.json', matte())], [same]);
	assert.equal(problems.length, 1, JSON.stringify(problems));
	assert.match(problems[0].message, /v-sunlu-matte-black/);

	const plain = record('spoolmandb:sunlu_pla_black', 'spoolmandb', 'PLA', 'Black');
	const plainProblems = findDuplicates([file('m.json', matte())], [plain]);
	assert.equal(plainProblems.length, 1, JSON.stringify(plainProblems));
	assert.match(plainProblems[0].message, /spoolmandb:sunlu_pla_black/);

	// An addition without a line matches any line.
	const silk = record('v-sunlu-silk-black', 'ofd', 'PLA Silk', 'Black');
	assert.equal(findDuplicates([file('m.json', matte({ product: '' }))], [silk]).length, 1);
	assert.equal(findDuplicates([file('m.json', matte({ product: 'PLA' }))], [silk]).length, 1);
});

test('two additions in other product lines of one color are both fine', () => {
	const a = file('a.json', matte());
	const b = file('b.json', matte({ product: 'PLA Silk' }));
	assert.deepEqual(findDuplicates([a, b], []), []);
	const c = file('c.json', matte({ product: 'PLA' }));
	assert.equal(findDuplicates([a, c], []).length, 2);
	const d = file('d.json', matte({ product: 'Sunlu PLA Matte' }));
	assert.equal(findDuplicates([a, d], []).length, 2);
});

// Rollcall's search folds a record without a line into the hit of the named
// line it shares a key with, so it stands for that line there.
test('a record without a line that shares a key with a named line belongs to that line', () => {
	const silk = record('v-sunlu-silk-black', 'ofd', 'PLA Silk', 'Black');
	const plain = record('spoolmandb:sunlu_pla_black', 'spoolmandb', 'PLA', 'Black');
	assert.deepEqual(findDuplicates([file('m.json', matte())], [silk, plain]), []);
	// Alone, it still blocks any line.
	assert.equal(findDuplicates([file('m.json', matte())], [plain]).length, 1);
	// An addition without a line is still the same as both.
	const none = findDuplicates([file('m.json', matte({ product: '' }))], [silk, plain]);
	assert.equal(none.length, 2, JSON.stringify(none));
	// The same line as the one it belongs to is still a duplicate of both.
	const same = findDuplicates([file('m.json', matte({ product: 'PLA Silk' }))], [silk, plain]);
	assert.equal(same.length, 2, JSON.stringify(same));
});

test('a record without a line between two named lines blocks no named line', () => {
	const silk = record('v-sunlu-silk-black', 'ofd', 'PLA Silk', 'Black');
	const glow = record('v-sunlu-glow-black', 'ofd', 'PLA Glow', 'Black');
	const plain = record('spoolmandb:sunlu_pla_black', 'spoolmandb', 'PLA', 'Black');
	assert.deepEqual(findDuplicates([file('m.json', matte())], [silk, glow, plain]), []);
	assert.equal(
		findDuplicates([file('m.json', matte({ product: '' }))], [silk, glow, plain]).length,
		3
	);
});

test('a SpoolmanDB material read as its code keeps its +', () => {
	// SpoolmanDB's "ABS+" is code ABS, but the key is an ABS+ one.
	const row = (material, name) => ({
		id: `geeetech_${material.toLowerCase()}_${name.toLowerCase()}_1000_175_n`,
		manufacturer: 'GEEETECH',
		material,
		name,
		weight: 1000,
		diameter: 1.75
	});
	const [plus, plain] = parseSpoolmanDb([row('ABS+', 'Red'), row('ABS', 'Red')]);
	assert.deepEqual(plus.keys, ['geeetech|abs+|red']);
	assert.deepEqual(plain.keys, ['geeetech|abs|red']);
});
