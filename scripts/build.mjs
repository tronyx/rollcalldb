// Builds dist/filaments.json, the file Rollcall reads, from data/, and copies
// the OCR model folders from ocr/ to dist/ocr/.
//
//   node scripts/build.mjs [--data <dir>] [--out <file>]
//
// Runs the offline checks of `node scripts/validate.mjs` on every file first;
// if any file has a problem, prints the problems, exits 1 and writes nothing.
// The checks against upstream (--upstream) are not part of the build.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonFilesUnder, readAndCheck } from './lib/files.mjs';
import { catalogOf, serialize } from './lib/format.mjs';

const defaultOcrDir = fileURLToPath(new URL('../ocr', import.meta.url));

/** Which kind of record a file is, by where it is under the data folder. */
function kindUnder(rel) {
	if (rel === 'brands.json') return 'brands';
	if (rel.startsWith('additions/')) return 'addition';
	if (rel.startsWith('corrections/')) return 'correction';
	return null;
}

/**
 * Checks every file under dataDir and, when all are fine, builds the catalog
 * (and writes it to `out` when given, with the OCR model folders from `ocrDir`
 * copied next to it into `ocr/`). With any problem nothing is written.
 * @param {{ dataDir?: string, out?: string, ocrDir?: string, now?: Date, commitsToday?: number }} [options]
 * @returns {{ problems: import('./lib/files.mjs').Problem[], files: number, catalog?: any }}
 */
export function build({
	dataDir = 'data',
	out,
	ocrDir = defaultOcrDir,
	now = new Date(),
	commitsToday = 1
} = {}) {
	const files = existsSync(dataDir)
		? jsonFilesUnder(dataDir)
				.map((file) => ({ file, rel: relative(dataDir, file).replace(/\\/g, '/') }))
				.map((f) => ({ ...f, kind: kindUnder(f.rel) }))
				.filter((f) => f.kind)
				.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
		: [];

	const problems = [];
	const additions = [];
	const corrections = [];
	for (const { file, rel, kind } of files) {
		const checked = readAndCheck(file, kind);
		problems.push(...checked.problems);
		if (checked.problems.length > 0) continue;
		// Ids are as if the data folder were data/, wherever it really is.
		if (kind === 'addition') additions.push({ id: `rollcall:data/${rel}`, json: checked.json });
		if (kind === 'correction') corrections.push({ path: `data/${rel}`, json: checked.json });
	}
	if (problems.length > 0) return { problems, files: files.length };

	const catalog = catalogOf(additions, corrections, now, commitsToday);
	if (out) {
		mkdirSync(dirname(resolve(out)), { recursive: true });
		writeFileSync(out, serialize(catalog));
		// The OCR models Rollcall downloads: dated folders that are never changed.
		if (existsSync(ocrDir)) {
			cpSync(ocrDir, join(dirname(resolve(out)), 'ocr'), { recursive: true });
		}
	}
	return { problems, files: files.length, catalog };
}

/** The number of commits on HEAD made since 00:00 UTC today; 1 if git is not available. */
function commitsSinceUtcMidnight(now) {
	const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
	const r = spawnSync('git', ['log', `--since=${midnight.toISOString()}`, '--format=%H'], {
		encoding: 'utf8'
	});
	if (r.status !== 0 || typeof r.stdout !== 'string') return 1;
	return Math.max(1, r.stdout.split('\n').filter(Boolean).length);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const argv = process.argv.slice(2);
	const options = { data: 'data', out: 'dist/filaments.json' };
	for (let i = 0; i < argv.length; i++) {
		const name = argv[i].replace(/^--/, '');
		if (!argv[i].startsWith('--') || !(name in options) || argv[i + 1] === undefined) {
			console.error('Usage: node scripts/build.mjs [--data <dir>] [--out <file>]');
			process.exit(2);
		}
		options[name] = argv[++i];
	}
	const now = new Date();
	const result = build({
		dataDir: options.data,
		out: options.out,
		now,
		commitsToday: commitsSinceUtcMidnight(now)
	});
	if (result.problems.length > 0) {
		for (const p of result.problems) console.log(`${p.path}: ${p.field} ${p.message}`);
		const n = result.problems.length;
		console.log(
			`\n${n} problem${n === 1 ? '' : 's'} in ${result.files} file(s). Nothing was written.`
		);
		process.exit(1);
	}
	console.log(
		`Wrote ${options.out}: version ${result.catalog.version}, ${result.catalog.additions.length} addition(s), ${result.catalog.corrections.length} correction(s).`
	);
}
