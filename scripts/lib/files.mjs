// Finding and checking the files under data/, shared by validate.mjs and build.mjs.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkAddition, checkCorrection } from './rules.mjs';
import { checkBrands } from './corrections.mjs';
import { checkByHand } from './links.mjs';

/** @typedef {import('./corrections.mjs').Problem} Problem */

export function jsonFilesUnder(dir) {
	const found = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...jsonFilesUnder(full));
		else if (entry.name.endsWith('.json')) found.push(full);
	}
	return found;
}

/** @returns {'addition' | 'correction' | 'brands' | 'links' | null} by where the file is under data/ */
export function kindOf(file) {
	const p = file.replace(/\\/g, '/');
	if (/(^|\/)data\/additions\//.test(p)) return 'addition';
	if (/(^|\/)data\/corrections\//.test(p)) return 'correction';
	if (/(^|\/)data\/brands\.json$/.test(p)) return 'brands';
	if (/(^|\/)data\/links\.json$/.test(p)) return 'links';
	return null;
}

/**
 * Reads a file and runs the offline checks for its kind.
 * @param {string} file
 * @param {'addition' | 'correction' | 'brands' | 'links' | null} [kind] given when the caller knows it
 * @returns {{ problems: Problem[], json?: any }} json is set when the file parsed
 */
export function readAndCheck(file, kind = kindOf(file)) {
	if (!kind) {
		return {
			problems: [
				{
					path: file,
					field: '(path)',
					message: 'is not under data/additions/ or data/corrections/'
				}
			]
		};
	}
	let obj;
	try {
		obj = JSON.parse(readFileSync(file, 'utf8'));
	} catch (err) {
		return {
			problems: [{ path: file, field: '(file)', message: `is not valid JSON: ${err.message}` }]
		};
	}
	if (kind === 'brands') return { problems: checkBrands(obj, file), json: obj };
	if (kind === 'links') return { problems: checkByHand(obj, file), json: obj };
	const problems = kind === 'addition' ? checkAddition(obj, file) : checkCorrection(obj, file);
	return { problems, json: obj };
}

/** The problems in one file. */
export const checkFile = (file) => readAndCheck(file).problems;
