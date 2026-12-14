import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'scripts', 'validate.mjs');
const fixture = (name) => join(root, 'test', 'fixtures', name);

function repoWith(additions) {
	const dir = mkdtempSync(join(tmpdir(), 'rollcalldb-'));
	for (const [path, json] of Object.entries(additions)) {
		mkdirSync(join(dir, 'data', 'additions', path.split('/')[0]), { recursive: true });
		writeFileSync(join(dir, 'data', 'additions', path), JSON.stringify(json));
	}
	return dir;
}
const base = JSON.parse(readFileSync(fixture('addition-valid.json'), 'utf8'));
const upstreamArgs = [
	'--ofd',
	fixture('ofd-all.json'),
	'--spoolmandb',
	fixture('spoolmandb-filaments.json')
];
const run = (dir, ...args) =>
	spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });

test('--upstream reports an addition that is already upstream', () => {
	const dir = repoWith({
		'prusament/pla-galaxy-black.json': {
			...base,
			brand: 'Prusament',
			product: 'PLA',
			color: 'Galaxy Black'
		}
	});
	const plain = run(dir);
	assert.equal(plain.status, 0, plain.stdout);
	const checked = run(dir, '--upstream', ...upstreamArgs);
	assert.equal(checked.status, 1, checked.stdout + checked.stderr);
	assert.match(checked.stdout, /v-galaxy-black/);
});

test('--upstream passes a new filament', () => {
	const dir = repoWith({
		'nobody/pla-teal.json': { ...base, brand: 'Nobody', product: 'PLA', color: 'Teal' }
	});
	const checked = run(dir, '--upstream', ...upstreamArgs);
	assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('an unreadable upstream stops the run', () => {
	const dir = repoWith({
		'nobody/pla-teal.json': { ...base, brand: 'Nobody', product: 'PLA', color: 'Teal' }
	});
	const checked = run(
		dir,
		'--upstream',
		'--ofd',
		join(dir, 'missing.json'),
		'--spoolmandb',
		fixture('spoolmandb-filaments.json')
	);
	assert.equal(checked.status, 2);
	assert.match(checked.stderr, /Could not load/);
});

test('a ./ or absolute path is the same file as the data/ walk finds', () => {
	const dir = repoWith({
		'nobody/pla-teal.json': { ...base, brand: 'Nobody', product: 'PLA', color: 'Teal' }
	});
	const rel = 'data/additions/nobody/pla-teal.json';
	for (const arg of [`./${rel}`, join(dir, rel), rel]) {
		const checked = run(dir, '--upstream', ...upstreamArgs, arg);
		assert.equal(checked.status, 0, `${arg}: ${checked.stdout}${checked.stderr}`);
	}
});

function writeData(dir, path, json) {
	const full = join(dir, 'data', path);
	mkdirSync(join(full, '..'), { recursive: true });
	writeFileSync(full, typeof json === 'string' ? json : JSON.stringify(json));
}
const correctionFile = {
	source: 'ofd',
	upstream_id: 'v-galaxy-black',
	fields: { nozzle_temp_c: [210, 230] },
	reason: 'The maker says so',
	evidence_url: 'https://example.com/page'
};
const CORRECTION = 'corrections/ofd/v-galaxy-black.json';

test('--upstream checks corrections against upstream; without it they are not', () => {
	const dir = repoWith({});
	writeData(dir, CORRECTION, { ...correctionFile, upstream_id: 'v-galaxy-black' });
	writeData(dir, 'brands.json', {});
	assert.equal(run(dir, '--upstream', ...upstreamArgs).status, 0);
	writeData(dir, 'corrections/ofd/gone.json', { ...correctionFile, upstream_id: 'gone' });
	assert.equal(run(dir).status, 0);
	const checked = run(dir, '--upstream', ...upstreamArgs);
	assert.equal(checked.status, 1, checked.stdout);
	assert.match(checked.stdout, /data[\\/]corrections[\\/]ofd[\\/]gone\.json: upstream_id/);
});

test('an identity correction needs a listed domain or a photo', () => {
	const dir = repoWith({});
	const rename = { ...correctionFile, fields: { color: 'Galaxy Night' } };
	writeData(dir, CORRECTION, rename);
	writeData(dir, 'brands.json', { Prusament: ['prusament.com'] });
	assert.equal(run(dir, '--upstream', ...upstreamArgs).status, 1);
	writeData(dir, CORRECTION, { ...rename, evidence_url: 'https://prusament.com/x' });
	assert.equal(run(dir, '--upstream', ...upstreamArgs).status, 0);
});

test('brands.json is checked as data, not as a record', () => {
	const dir = repoWith({});
	writeData(dir, 'brands.json', { Prusament: ['https://prusament.com'] });
	const result = run(dir);
	assert.equal(result.status, 1);
	assert.match(result.stdout, /data[\\/]brands\.json: "Prusament"/);
	writeData(dir, 'brands.json', { Prusament: ['prusament.com'] });
	assert.equal(run(dir).status, 0);
});
