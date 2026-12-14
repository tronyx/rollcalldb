// Checks every addition and correction under data/, or only the files given.
// Prints each problem and exits 1 if there are any.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkAddition, checkCorrection } from './lib/rules.mjs';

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
	return kind === 'addition' ? checkAddition(obj, file) : checkCorrection(obj, file);
}

const args = process.argv.slice(2);
let files;
if (args.length > 0) {
	files = args;
} else if (existsSync('data')) {
	// data/brands.json and other support files are not records.
	files = jsonFilesUnder('data').filter((f) => kindOf(f));
} else {
	files = [];
}

if (files.length === 0) {
	console.log('Nothing to check: no files under data/.');
	process.exit(0);
}

let count = 0;
for (const file of files) {
	for (const p of checkFile(file)) {
		count++;
		console.log(`${p.path}: ${p.field} ${p.message}`);
	}
}
if (count > 0) {
	console.log(`\n${count} problem${count === 1 ? '' : 's'} in ${files.length} file(s).`);
	process.exit(1);
}
console.log(`Checked ${files.length} file(s): no problems.`);
