import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	checkBrands,
	checkCorrectionAgainst,
	isIdentity,
	staleFields
} from '../scripts/lib/corrections.mjs';
import { checkCorrection } from '../scripts/lib/rules.mjs';
import { loadUpstream } from '../scripts/lib/upstream.mjs';

const fixturePath = (name) =>
	new URL(`./fixtures/${name}`, import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const fixture = (name) => JSON.parse(readFileSync(fixturePath(name), 'utf8'));
const upstream = await loadUpstream({
	ofd: fixturePath('ofd-all.json'),
	spoolmandb: fixturePath('spoolmandb-filaments.json')
});
const brands = {
	Prusament: ['prusament.com'],
	Esun: ['esun3d.com'],
	'Bambu Lab': ['bambulab.com']
};
const ADDITION_PATH = 'data/additions/acme/pla-red.json';
const additions = [
	{
		path: ADDITION_PATH,
		json: {
			brand: 'Acme',
			material: 'PLA',
			product: 'PLA',
			color: 'Red',
			nozzle_temp_c: [200, 220],
			sizes: [{ weight_g: 1000, diameter_mm: 1.75, empty_spool_g: 200 }]
		}
	}
];

const correction = (change = {}) => ({
	source: 'ofd',
	upstream_id: 'v-galaxy-black',
	fields: { nozzle_temp_c: [210, 230] },
	reason: 'The maker says so',
	evidence_url: 'https://example.com/page',
	...change
});
const check = (c) => checkCorrectionAgainst(c, upstream, additions, brands, 'corr.json');
const messages = (problems) => problems.map((p) => `${p.field}: ${p.message}`).join('\n');

test('a correction that changes an existing record has no problems', () => {
	assert.deepEqual(check(correction()), []);
});

test('unknown upstream id', () => {
	const problems = check(correction({ upstream_id: 'nope' }));
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'upstream_id');
	assert.equal(problems[0].path, 'corr.json');
	assert.match(problems[0].message, /nope/);
});

test('an ofd correction does not find a SpoolmanDB id', () => {
	const c = correction({
		upstream_id: 'spoolmandb:bambulab_pla_jadewhite',
		fields: { glow: true }
	});
	assert.equal(check({ ...c, source: 'spoolmandb' }).length, 0);
	assert.equal(check(c).length, 1);
});

test('a field already equal to upstream', () => {
	const problems = check(correction({ fields: { nozzle_temp_c: [205, 225], glow: true } }));
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'fields[nozzle_temp_c]');
	assert.match(problems[0].message, /already .*205.*225.* upstream; nothing to correct/);
});

test('nested and size fields compare to the current value', () => {
	assert.equal(check(correction({ fields: { 'drying.time_min': 240 } })).length, 1);
	assert.equal(check(correction({ fields: { 'drying.time_min': 300 } })).length, 0);
	assert.equal(check(correction({ fields: { 'sizes[1000,1.75].empty_spool_g': 193 } })).length, 1);
	assert.equal(check(correction({ fields: { 'sizes[1000,1.75].empty_spool_g': 150 } })).length, 0);
	// A field the record has no value for can be filled in.
	assert.equal(check(correction({ fields: { 'sizes[2000,1.75].empty_spool_g': 150 } })).length, 0);
});

test('a size the record does not have', () => {
	const problems = check(correction({ fields: { 'sizes[750,1.75].empty_spool_g': 150 } }));
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'fields[sizes[750,1.75].empty_spool_g]');
	assert.match(problems[0].message, /no 750 g, 1\.75 mm size/);
});

test('rollcall:<path> targets an addition, and says to edit the file', () => {
	const c = correction({
		source: 'rollcall',
		upstream_id: `rollcall:${ADDITION_PATH}`,
		fields: { 'sizes[1000,1.75].empty_spool_g': 150 }
	});
	const problems = check(c);
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'source');
	assert.match(problems[0].message, /edit data\/additions\/acme\/pla-red\.json directly/);
	// The lookup works for the other checks too.
	const equal = check({ ...c, fields: { nozzle_temp_c: [200, 220] } });
	assert.ok(equal.some((p) => p.field === 'fields[nozzle_temp_c]'));
	const missing = check({ ...c, upstream_id: 'rollcall:data/additions/acme/none.json' });
	assert.ok(missing.some((p) => p.field === 'upstream_id'));
});

test('isIdentity', () => {
	assert.equal(isIdentity(correction()), false);
	for (const key of ['brand', 'material', 'product', 'color']) {
		assert.equal(isIdentity(correction({ fields: { nozzle_temp_c: [1, 2], [key]: 'X' } })), true);
	}
});

const rename = (fields, change = {}) => correction({ fields, ...change });

test('identity correction: evidence on an unlisted domain and no photo fails', () => {
	const problems = check(rename({ color: 'Galaxy Night' }));
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'evidence_url');
	assert.match(problems[0].message, /example\.com/);
	assert.match(problems[0].message, /prusament\.com/);
	assert.match(problems[0].message, /photo_url/);
});

test('identity correction: evidence on a listed domain passes', () => {
	for (const url of [
		'https://prusament.com/p',
		'https://www.prusament.com/p',
		'https://Shop.Prusament.com/p'
	]) {
		assert.deepEqual(check(rename({ color: 'Galaxy Night' }, { evidence_url: url })), [], url);
	}
});

test('identity correction: a look-alike domain does not pass', () => {
	for (const url of ['https://notprusament.com/p', 'https://prusament.com.evil.test/p']) {
		assert.equal(check(rename({ color: 'Galaxy Night' }, { evidence_url: url })).length, 1, url);
	}
});

test('identity correction: a photo replaces the domain check', () => {
	const photo = 'https://github.com/user-attachments/assets/1234';
	assert.deepEqual(check(rename({ color: 'Galaxy Night' }, { photo_url: photo })), []);
});

test('identity correction: brand matches by letters and digits, and the new brand counts', () => {
	// eSUN finds "Esun".
	const esun = rename({ color: 'Ink Black' }, { upstream_id: 'v-esun-black' });
	assert.deepEqual(check({ ...esun, evidence_url: 'https://esun3d.com/p' }), []);
	// A brand rename may be proven on the new brand's site.
	const moved = rename({ brand: 'Bambu Lab' }, { evidence_url: 'https://bambulab.com/p' });
	assert.deepEqual(check(moved), []);
	// A brand with no listed domains needs a photo.
	assert.equal(
		check(rename({ color: 'Red' }, { upstream_id: 'spoolmandb:extrudr_pctg_neongreen' })).length,
		1
	);
});

test('identity correction: the rules still need a changed value', () => {
	const problems = check(
		rename({ color: 'Galaxy Black' }, { evidence_url: 'https://prusament.com/p' })
	);
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'fields[color]');
	assert.match(problems[0].message, /already/);
});

test('a rename onto another upstream record fails and names it', () => {
	const c = rename(
		{ color: 'Prusa Orange' },
		{ evidence_url: 'https://prusament.com/p', fields: { material: 'PETG', color: 'Prusa Orange' } }
	);
	const problems = check(c);
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'color');
	assert.match(problems[0].message, /v-orange/);
	assert.match(problems[0].message, /Open Filament Database/);
});

test('a rename onto an addition fails and names its file', () => {
	const c = rename({ brand: 'Acme', color: 'Red' }, { evidence_url: 'https://prusament.com/p' });
	const problems = check(c);
	assert.equal(problems.length, 1);
	assert.match(problems[0].message, /data\/additions\/acme\/pla-red\.json/);
});

test('a rename that keeps its own keys, or only meets its merged twin, does not collide', () => {
	// The OFD and SpoolmanDB Galaxy Black share a key; changing only the product leaves the color key as it was.
	const c = rename({ product: 'PLA Blend' }, { evidence_url: 'https://prusament.com/p' });
	assert.deepEqual(check(c), []);
});

test('staleFields', () => {
	const c = correction({
		fields: { nozzle_temp_c: [210, 230], 'drying.time_min': 300, glow: true },
		upstream_value_seen: { nozzle_temp_c: [190, 220], 'drying.time_min': 240, glow: false }
	});
	assert.deepEqual(staleFields(c, upstream), ['nozzle_temp_c', 'glow']);
	assert.deepEqual(staleFields(correction(), upstream), []);
	// Missing upstream value counts as null.
	assert.deepEqual(
		staleFields(
			correction({ fields: { td_value: 1 }, upstream_value_seen: { td_value: null } }),
			upstream
		),
		[]
	);
	assert.deepEqual(
		staleFields(
			correction({ fields: { td_value: 1 }, upstream_value_seen: { td_value: 0.3 } }),
			upstream
		),
		['td_value']
	);
	// Target gone: all of them.
	assert.deepEqual(
		staleFields(
			correction({ upstream_id: 'gone', fields: { glow: true, finish: 'matte' } }),
			upstream
		),
		['glow', 'finish']
	);
});

test('photo_url must be a GitHub attachment', () => {
	const ok = {
		...fixture('correction-valid.json'),
		photo_url: 'https://github.com/user-attachments/assets/1'
	};
	assert.deepEqual(
		checkCorrection(ok, 'data/corrections/ofd/sunlu-pla-matte-morandi-green.json'),
		[]
	);
	const bad = { ...ok, photo_url: 'https://example.com/a.png' };
	const problems = checkCorrection(bad, 'data/corrections/ofd/sunlu-pla-matte-morandi-green.json');
	assert.equal(problems.length, 1);
	assert.equal(problems[0].field, 'photo_url');
});

test('data/brands.json is well formed and each listed brand is found by the checks', () => {
	const real = JSON.parse(readFileSync(new URL('../data/brands.json', import.meta.url), 'utf8'));
	assert.deepEqual(checkBrands(real), []);
});

test('checkBrands', () => {
	assert.deepEqual(checkBrands({ A: ['a.com'], B: ['sub.b.co.uk'] }), []);
	assert.equal(checkBrands([]).length, 1);
	assert.equal(checkBrands({ A: 'a.com' }).length, 1);
	assert.equal(checkBrands({ A: [] }).length, 1);
	assert.match(messages(checkBrands({ A: ['https://a.com'] })), /A/);
	assert.equal(checkBrands({ A: ['A.com'] }).length, 1);
	assert.equal(checkBrands({ A: ['a.com/x'] }).length, 1);
	assert.equal(checkBrands({ A: ['a'] }).length, 1);
	assert.equal(checkBrands({ B: ['b.com'], A: ['a.com'] }).length, 1);
});
