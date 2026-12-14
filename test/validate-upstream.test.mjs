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
