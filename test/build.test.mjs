import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../scripts/build.mjs';
import { versionFor } from '../scripts/lib/format.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixtureData = join(root, 'test', 'fixtures', 'data');
const expectedFile = join(root, 'test', 'fixtures', 'expected-filaments.json');
const now = new Date('2026-12-14T09:30:00.000Z');
const tempDir = () => mkdtempSync(join(tmpdir(), 'rollcalldb-build-'));

test('versionFor: UTC date, zero padded, with the commit count', () => {
	assert.equal(versionFor(new Date('2026-03-05T23:59:59Z'), 2), '2026.03.05.2');
	assert.equal(versionFor(now, 0), '2026.12.14.1');
});

test('building the fixtures gives the expected file', () => {
	const out = join(tempDir(), 'filaments.json');
	const result = build({ dataDir: fixtureData, out, now, commitsToday: 3 });
	assert.deepEqual(result.problems, []);
	// The golden file is Prettier formatted; the build writes plain 2-space JSON,
	// so compare after re-serializing the golden (same keys, same order).
	const expected = JSON.parse(readFileSync(expectedFile, 'utf8'));
	assert.equal(readFileSync(out, 'utf8'), JSON.stringify(expected, null, 2) + '\n');
});

test('the output is the same on a second build and ends with a newline', () => {
	const dir = tempDir();
	build({ dataDir: fixtureData, out: join(dir, 'a.json'), now, commitsToday: 3 });
	build({ dataDir: fixtureData, out: join(dir, 'b.json'), now, commitsToday: 3 });
	const a = readFileSync(join(dir, 'a.json'), 'utf8');
	assert.equal(a, readFileSync(join(dir, 'b.json'), 'utf8'));
	assert.ok(a.endsWith('}\n'));
});

test('submitted_by is not published', () => {
	const out = join(tempDir(), 'filaments.json');
	build({ dataDir: fixtureData, out, now, commitsToday: 1 });
	assert.ok(!readFileSync(out, 'utf8').includes('submitted_by'));
	assert.ok(!readFileSync(out, 'utf8').includes('octocat'));
});

test('one bad file: problems are returned and nothing is written', () => {
	const dir = tempDir();
	const data = join(dir, 'data');
	cpSync(fixtureData, data, { recursive: true });
	const bad = join(data, 'additions', 'acme', 'red.json');
	const json = JSON.parse(readFileSync(bad, 'utf8'));
	json.color_hex = '#ff0000';
	writeFileSync(bad, JSON.stringify(json));
	const out = join(dir, 'dist', 'filaments.json');
	const result = build({ dataDir: data, out, now, commitsToday: 1 });
	assert.ok(result.problems.length > 0);
	assert.ok(result.problems.every((p) => p.path && p.field && p.message));
	assert.equal(existsSync(out), false);
});

test('the CLI exits 1 and prints the problems for a bad file, and does not write', () => {
	const dir = tempDir();
	const data = join(dir, 'data');
	cpSync(fixtureData, data, { recursive: true });
	writeFileSync(join(data, 'additions', 'acme', 'red.json'), '{ not json');
	const out = join(dir, 'filaments.json');
	const r = spawnSync(
		process.execPath,
		[join(root, 'scripts', 'build.mjs'), '--data', data, '--out', out],
		{ encoding: 'utf8' }
	);
	assert.equal(r.status, 1);
	assert.match(r.stdout, /not valid JSON/);
	assert.equal(existsSync(out), false);
});

test('the CLI writes the file for good data, creating the folder', () => {
	const out = join(tempDir(), 'nested', 'filaments.json');
	const r = spawnSync(
		process.execPath,
		[join(root, 'scripts', 'build.mjs'), '--data', fixtureData, '--out', out],
		{ encoding: 'utf8' }
	);
	assert.equal(r.status, 0, r.stdout + r.stderr);
	const built = JSON.parse(readFileSync(out, 'utf8'));
	assert.match(built.version, /^\d{4}\.\d{2}\.\d{2}\.[1-9]\d*$/);
	assert.equal(built.additions.length, 2);
	assert.equal(built.corrections.length, 2);
});

test('an empty data folder builds empty lists', () => {
	const dir = tempDir();
	const out = join(dir, 'filaments.json');
	const result = build({ dataDir: join(dir, 'nope'), out, now, commitsToday: 1 });
	assert.deepEqual(result.problems, []);
	const built = JSON.parse(readFileSync(out, 'utf8'));
	assert.deepEqual(built.additions, []);
	assert.deepEqual(built.corrections, []);
});

test('build copies every dated OCR model folder into dist, with its files', () => {
	const dir = tempDir();
	const dist = join(dir, 'dist');
	const result = build({
		dataDir: fixtureData,
		out: join(dist, 'filaments.json'),
		now,
		commitsToday: 1
	});
	assert.deepEqual(result.problems, []);
	const ocrDir = join(root, 'ocr');
	const folders = readdirSync(ocrDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
		.map((entry) => entry.name);
	assert.ok(folders.length > 0, 'no dated folder under ocr/');
	for (const name of folders) {
		const source = join(ocrDir, name);
		const copy = join(dist, 'ocr', name);
		const files = readdirSync(source).sort();
		assert.ok(files.includes('SHA256SUMS'), `${name} has no SHA256SUMS`);
		assert.deepEqual(readdirSync(copy).sort(), files, `${name} was not copied whole`);
		for (const file of files) {
			assert.deepEqual(readFileSync(join(copy, file)), readFileSync(join(source, file)));
		}
		const sums = readFileSync(join(copy, 'SHA256SUMS'), 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((line) => line.split(/\s+\*?/));
		for (const [hash, file] of sums) {
			const bytes = readFileSync(join(copy, file));
			assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
		}
	}
});
