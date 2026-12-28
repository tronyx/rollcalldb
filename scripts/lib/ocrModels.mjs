// The weekly check of the OCR model files: see scripts/ocr-models.mjs.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DATE_FOLDER = /^\d{4}-\d{2}-\d{2}$/;

/** The newest YYYY-MM-DD folder under dir, or null when there is none. */
export function latestFolder(dir) {
	const names = readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && DATE_FOLDER.test(entry.name))
		.map((entry) => entry.name)
		.sort();
	return names.length ? names[names.length - 1] : null;
}

/** How long one download, body included, may take before it is given up on. */
export const DEFAULT_TIMEOUT_MS = 120_000;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The hashes in a SHA256SUMS file (sha256sum format), by file name. */
function readSums(file, folderName) {
	if (!existsSync(file)) {
		throw new Error(`The folder ${folderName} has no SHA256SUMS file (${file})`);
	}
	const sums = {};
	for (const line of readFileSync(file, 'utf8').split('\n')) {
		const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
		if (match) sums[match[2]] = match[1];
	}
	return sums;
}

/** Downloads one file, headers and body, within timeoutMs; returns its bytes. */
async function download(fetchFn, name, url, timeoutMs) {
	const signal = AbortSignal.timeout(timeoutMs);
	try {
		const response = await fetchFn(url, { signal });
		if (!response.ok || response.status !== 200) {
			throw new Error(`Could not download ${url}: HTTP ${response.status}`);
		}
		return Buffer.from(await response.arrayBuffer());
	} catch (err) {
		if (signal.aborted) {
			throw new Error(`Download of ${name} timed out after ${timeoutMs / 1000} seconds (${url})`);
		}
		throw err;
	}
}

/**
 * Downloads each file in `urls` (file name to address) and compares its sha256
 * with the newest folder's SHA256SUMS. When any differs, writes all the files
 * and a SHA256SUMS to a new folder named `today` (YYYY-MM-DD) and returns
 * `{ changed: true, folder }`. Otherwise `{ changed: false }`, writing nothing.
 * Throws, writing nothing, on a download that is not 200 or takes longer than
 * `timeoutMs` (default 120 s each), on a newest folder without a SHA256SUMS, or
 * when the folder for `today` already exists: folders are never changed.
 * @param {{ dir: string, urls: Record<string, string>, fetch: typeof fetch, today: string, timeoutMs?: number }} options
 */
export async function check({ dir, urls, fetch, today, timeoutMs = DEFAULT_TIMEOUT_MS }) {
	const downloads = {};
	for (const [name, url] of Object.entries(urls)) {
		downloads[name] = await download(fetch, name, url, timeoutMs);
	}
	const hashes = Object.fromEntries(
		Object.entries(downloads).map(([name, bytes]) => [name, sha256(bytes)])
	);

	const latest = latestFolder(dir);
	const known = latest ? readSums(join(dir, latest, 'SHA256SUMS'), latest) : {};
	if (Object.keys(hashes).every((name) => known[name] === hashes[name])) {
		return { changed: false };
	}

	const folder = join(dir, today);
	if (existsSync(folder)) {
		throw new Error(`The folder ${today} already exists and is never overwritten`);
	}
	mkdirSync(folder, { recursive: true });
	for (const [name, bytes] of Object.entries(downloads)) {
		writeFileSync(join(folder, name), bytes);
	}
	const sums = Object.keys(downloads)
		.map((name) => `${hashes[name]}  ${name}\n`)
		.join('');
	writeFileSync(join(folder, 'SHA256SUMS'), sums);
	return { changed: true, folder: today };
}
