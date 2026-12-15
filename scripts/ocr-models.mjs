// Checks whether the author of the OCR models has published new files.
//
//   node scripts/ocr-models.mjs [--dir <ocr folder>]
//
// Downloads text-detection.onnx and text-recognition.onnx from the Ocrs models
// bucket and compares their sha256 with the newest dated folder in ocr/. When
// either differs, writes both files and a SHA256SUMS to a new ocr/<today>/
// folder (today in UTC, YYYY-MM-DD); old folders are never touched. Prints what
// it did and, when $GITHUB_OUTPUT is set, writes the outputs changed=true|false
// and, when changed, folder=<date>, for the workflow to open a pull request.
// Exits 1 on a failed download or an existing folder for today.

import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check } from './lib/ocrModels.mjs';

const BASE = 'https://ocrs-models.s3-accelerate.amazonaws.com';
const URLS = {
	'text-detection.onnx': `${BASE}/text-detection.onnx`,
	'text-recognition.onnx': `${BASE}/text-recognition.onnx`
};

function setOutput(name, value) {
	const path = process.env.GITHUB_OUTPUT;
	if (!path) return;
	const eof = `ghadelimiter_${randomBytes(12).toString('hex')}`;
	appendFileSync(path, `${name}<<${eof}\n${value}\n${eof}\n`);
}

async function main(argv) {
	let dir = fileURLToPath(new URL('../ocr', import.meta.url));
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--dir' && argv[i + 1] !== undefined) dir = argv[++i];
		else {
			console.error(`Unknown argument: ${argv[i]}`);
			process.exit(2);
		}
	}
	const today = new Date().toISOString().slice(0, 10);
	let result;
	try {
		result = await check({ dir, urls: URLS, fetch, today });
	} catch (err) {
		console.error(err.message);
		process.exit(1);
	}
	setOutput('changed', String(result.changed));
	if (result.changed) {
		setOutput('folder', result.folder);
		console.log(`The models changed. Wrote ocr/${result.folder}/.`);
	} else {
		console.log('The models are the same as in the newest folder. Nothing written.');
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main(process.argv.slice(2));
}
