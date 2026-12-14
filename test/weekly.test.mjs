import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWeeklyReport } from '../scripts/weekly.mjs';
import { ofdKeys } from '../scripts/lib/keys.mjs';
import { loadUpstream } from '../scripts/lib/upstream.mjs';

const fixturePath = (name) =>
	new URL(`./fixtures/${name}`, import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const upstream = await loadUpstream({
	ofd: fixturePath('ofd-all.json'),
	spoolmandb: fixturePath('spoolmandb-filaments.json')
});

const correction = (change = {}) => ({
	source: 'ofd',
	upstream_id: 'v-galaxy-black',
	fields: { nozzle_temp_c: [210, 230] },
	reason: 'The maker says so',
	evidence_url: 'https://example.com/page',
	...change
});
const addition = (change = {}) => ({
	brand: 'Nobody',
	material: 'PLA',
	product: 'PLA',
	color: 'Unique Teal',
	sizes: [{ weight_g: 1000, diameter_mm: 1.75 }],
	...change
});

test('an empty repository has nothing to report', () => {
	const report = buildWeeklyReport({ corrections: [], additions: [], upstream });
	assert.equal(report.items, 0);
	assert.equal((report.markdown.match(/None\./g) ?? []).length, 2);
});

test('fresh corrections and unmatched additions are not listed', () => {
	const report = buildWeeklyReport({
		corrections: [{ path: 'data/corrections/fresh.json', json: correction() }],
		additions: [{ path: 'data/additions/nobody/teal.json', json: addition() }],
		upstream
	});
	assert.equal(report.items, 0);
});

test('a stale correction is listed with its fields, seen and current values', () => {
	const report = buildWeeklyReport({
		corrections: [
			{
				path: 'data/corrections/stale.json',
				json: correction({
					fields: { nozzle_temp_c: [210, 230], glow: true },
					upstream_value_seen: { nozzle_temp_c: [190, 220], glow: null }
				})
			}
		],
		additions: [],
		upstream
	});
	assert.equal(report.items, 1);
	assert.match(report.markdown, /data\/corrections\/stale\.json/);
	assert.match(report.markdown, /v-galaxy-black/);
	assert.match(report.markdown, /nozzle_temp_c/);
	assert.match(report.markdown, /\[190,220\]/);
	assert.doesNotMatch(report.markdown, /glow/);
	assert.match(report.markdown, /None\./);
});

test('a correction whose record is gone is listed', () => {
	const report = buildWeeklyReport({
		corrections: [
			{
				path: 'data/corrections/gone.json',
				json: correction({ upstream_id: 'gone', upstream_value_seen: { nozzle_temp_c: [1, 2] } })
			}
		],
		additions: [],
		upstream
	});
	assert.equal(report.items, 1);
	assert.match(report.markdown, /gone/);
	assert.match(report.markdown, /no longer/i);
});

test('an addition now upstream is listed with the upstream record', () => {
	const report = buildWeeklyReport({
		corrections: [],
		additions: [
			{
				path: 'data/additions/prusament/galaxy-black.json',
				json: addition({ brand: 'Prusament', color: 'galaxy  black' })
			}
		],
		upstream
	});
	assert.equal(report.items, 1);
	assert.match(report.markdown, /data\/additions\/prusament\/galaxy-black\.json/);
	assert.match(report.markdown, /Open Filament Database/);
	assert.match(report.markdown, /v-galaxy-black/);
	assert.match(report.markdown, /Galaxy Black/);
	assert.match(report.markdown, /gaps/);
});

test('an addition in another product line of an upstream color is not listed', () => {
	const silk = {
		id: 'v-sunlu-silk-black',
		source: 'ofd',
		brand: 'Sunlu',
		material: 'PLA',
		product: 'PLA Silk',
		color: 'Black',
		keys: ofdKeys('Sunlu', 'PLA', 'PLA Silk', 'Black'),
		sizes: [],
		fields: {}
	};
	const matte = addition({ brand: 'Sunlu', product: 'PLA Matte', color: 'Black' });
	const report = buildWeeklyReport({
		corrections: [],
		additions: [{ path: 'data/additions/sunlu/pla-matte-black.json', json: matte }],
		upstream: [silk]
	});
	assert.equal(report.items, 0);
	// The same line is.
	const same = buildWeeklyReport({
		corrections: [],
		additions: [
			{ path: 'data/additions/sunlu/pla-silk-black.json', json: { ...matte, product: 'PLA Silk' } }
		],
		upstream: [silk]
	});
	assert.equal(same.items, 1);
});

test("an upstream record without a line in a named line's group does not list another line", () => {
	const rec = (id, source, product) => ({
		id,
		source,
		brand: 'Sunlu',
		material: 'PLA',
		product,
		color: 'Black',
		keys: source === 'spoolmandb' ? ['sunlu|pla|black'] : ofdKeys('Sunlu', 'PLA', product, 'Black'),
		sizes: [],
		fields: {}
	});
	const silk = rec('v-sunlu-silk-black', 'ofd', 'PLA Silk');
	const plain = rec('spoolmandb:sunlu_pla_black', 'spoolmandb', 'PLA');
	const matte = addition({ brand: 'Sunlu', product: 'PLA Matte', color: 'Black' });
	const additions = [{ path: 'data/additions/sunlu/pla-matte-black.json', json: matte }];
	assert.equal(buildWeeklyReport({ corrections: [], additions, upstream: [silk, plain] }).items, 0);
	assert.equal(buildWeeklyReport({ corrections: [], additions, upstream: [plain] }).items, 1);
});

test('both lists count together', () => {
	const report = buildWeeklyReport({
		corrections: [
			{
				path: 'data/corrections/stale.json',
				json: correction({ upstream_value_seen: { nozzle_temp_c: [190, 220] } })
			}
		],
		additions: [
			{
				path: 'data/additions/prusament/galaxy-black.json',
				json: addition({ brand: 'Prusament', color: 'Galaxy Black' })
			}
		],
		upstream
	});
	assert.equal(report.items, 2);
	assert.doesNotMatch(report.markdown, /None\./);
});
