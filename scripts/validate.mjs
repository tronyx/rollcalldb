// Checks every addition and correction under data/, or only the files given.
// Prints each problem and exits 1 if there are any.
//
// With --upstream it also checks every addition against the Open Filament
// Database and SpoolmanDB (downloaded; or --ofd and --spoolmandb, each a
// file path or an https address) and against the other additions; it also
// checks every correction against the record it corrects.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { checkAddition, checkCorrection } from './lib/rules.mjs';
import { checkBrands, checkCorrectionAgainst } from './lib/corrections.mjs';
import { findDuplicates } from './lib/duplicates.mjs';
import { loadUpstream } from './lib/upstream.mjs';

function jsonFilesUnder(dir) {
	const found = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...jsonFilesUnder(full));
		else if (entry.name.endsWith('.json')) found.push(full);
	}
	return found;
}

function kindOf(file) {
	const p = file.replace(/\\/g, '/');
	if (/(^|\/)data\/additions\//.test(p)) return 'addition';
	if (/(^|\/)data\/corrections\//.test(p)) return 'correction';
	if (/(^|\/)data\/brands\.json$/.test(p)) return 'brands';
	return null;
}

function checkFile(file) {
	const kind = kindOf(file);
	if (!kind) {
		return [
			{ path: file, field: '(path)', message: 'is not under data/additions/ or data/corrections/' }
		];
	}
	let obj;
	try {
		obj = JSON.parse(readFileSync(file, 'utf8'));
	} catch (err) {
		return [{ path: file, field: '(file)', message: `is not valid JSON: ${err.message}` }];
	}
	if (kind === 'brands') return checkBrands(obj, file);
	return kind === 'addition' ? checkAddition(obj, file) : checkCorrection(obj, file);
}

const argv = process.argv.slice(2);
const args = [];
const options = { upstream: false, ofd: undefined, spoolmandb: undefined };
for (let i = 0; i < argv.length; i++) {
	if (argv[i] === '--upstream') options.upstream = true;
	else if (argv[i] === '--ofd' || argv[i] === '--spoolmandb') {
		if (argv[i + 1] === undefined) {
			console.error(`${argv[i]} needs a file path or an https address`);
			process.exit(2);
		}
		options[argv[i].slice(2)] = argv[++i];
	} else args.push(argv[i]);
}
let files;
if (args.length > 0) {
	files = args;
} else if (existsSync('data')) {
	// Other support files under data/ are not records.
	files = jsonFilesUnder('data').filter((f) => kindOf(f));
} else {
	files = [];
}

if (files.length === 0) {
	console.log('Nothing to check: no files under data/.');
	process.exit(0);
}

let count = 0;
const report = (p) => {
	count++;
	console.log(`${p.path}: ${p.field} ${p.message}`);
};
for (const file of files) checkFile(file).forEach(report);

if (options.upstream) {
	// Every addition is context, so a changed file is also checked against
	// the ones not in this run; only problems in the checked files are shown.
	// One spelling per file: relative to here, forward slashes.
	const norm = (f) => relative(process.cwd(), resolve(f)).replace(/\\/g, '/');
	const known = new Set(files.map(norm));
	const additionFiles = new Set(files.map(norm).filter((f) => kindOf(f) === 'addition'));
	if (existsSync('data')) {
		for (const f of jsonFilesUnder('data')) {
			if (kindOf(f) === 'addition') additionFiles.add(norm(f));
		}
	}
	const additions = [];
	for (const path of additionFiles) {
		try {
			additions.push({ path, json: JSON.parse(readFileSync(path, 'utf8')) });
		} catch {
			// Reported above as not valid JSON, if it is one of the checked files.
		}
	}
	let upstream;
	try {
		upstream = await loadUpstream({ ofd: options.ofd, spoolmandb: options.spoolmandb });
	} catch (err) {
		console.error(`Could not load the upstream catalogs: ${err.message}`);
		process.exit(2);
	}
	findDuplicates(additions, upstream)
		.filter((p) => known.has(p.path))
		.forEach(report);

	// Corrections: the record exists, each field changes something, and
	// identity changes have evidence and do not collide.
	let brands = {};
	if (existsSync('data/brands.json')) {
		try {
			brands = JSON.parse(readFileSync('data/brands.json', 'utf8'));
		} catch {
			// Reported above as not valid JSON.
		}
	}
	for (const file of files) {
		if (kindOf(file) !== 'correction') continue;
		let json;
		try {
			json = JSON.parse(readFileSync(file, 'utf8'));
		} catch {
			continue;
		}
		checkCorrectionAgainst(json, upstream, additions, brands, file).forEach(report);
	}
}
if (count > 0) {
	console.log(`\n${count} problem${count === 1 ? '' : 's'} in ${files.length} file(s).`);
	process.exit(1);
}
console.log(`Checked ${files.length} file(s): no problems.`);
