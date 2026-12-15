import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, latestFolder } from '../scripts/lib/ocrModels.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const urls = {
	'text-detection.onnx': 'https://example.test/text-detection.onnx',
	'text-recognition.onnx': 'https://example.test/text-recognition.onnx'
};
const detection = Buffer.from('detection model');
const recognition = Buffer.from('recognition model');

/** An ocr folder holding one dated folder with the two files. */
function makeDir(date = '2026-12-15') {
	const dir = mkdtempSync(join(tmpdir(), 'rollcalldb-ocr-'));
	const folder = join(dir, date);
	mkdirSync(folder);
	writeFileSync(join(folder, 'text-detection.onnx'), detection);
	writeFileSync(join(folder, 'text-recognition.onnx'), recognition);
	writeFileSync(
		join(folder, 'SHA256SUMS'),
		`${sha(detection)}  text-detection.onnx\n${sha(recognition)}  text-recognition.onnx\n`
	);
	return dir;
}

/** A fetch that serves the given bytes by URL, with an optional status. */
function fakeFetch(bytesByUrl, status = 200) {
	return async (url) => ({
		ok: status === 200,
		status,
		arrayBuffer: async () => {
			const b = bytesByUrl[url];
			return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
		}
	});
}

const same = {
	[urls['text-detection.onnx']]: detection,
	[urls['text-recognition.onnx']]: recognition
};

test('latestFolder: the newest date folder, ignoring other entries; null when none', () => {
	const dir = makeDir('2026-12-15');
	mkdirSync(join(dir, '2027-01-04'));
	mkdirSync(join(dir, 'notes'));
	writeFileSync(join(dir, 'README.md'), 'x');
	assert.equal(latestFolder(dir), '2027-01-04');
	assert.equal(latestFolder(mkdtempSync(join(tmpdir(), 'rollcalldb-ocr-'))), null);
});

test('check: same bytes change nothing and write nothing', async () => {
	const dir = makeDir();
	const result = await check({ dir, urls, fetch: fakeFetch(same), today: '2027-01-04' });
	assert.deepEqual(result, { changed: false });
	assert.deepEqual(readdirSync(dir), ['2026-12-15']);
});

test('check: different bytes write a new dated folder with a correct SHA256SUMS', async () => {
	const dir = makeDir();
	const newer = Buffer.from('new recognition model');
	const served = { ...same, [urls['text-recognition.onnx']]: newer };
	const result = await check({ dir, urls, fetch: fakeFetch(served), today: '2027-01-04' });
	assert.deepEqual(result, { changed: true, folder: '2027-01-04' });
	const folder = join(dir, '2027-01-04');
	assert.deepEqual(readFileSync(join(folder, 'text-detection.onnx')), detection);
	assert.deepEqual(readFileSync(join(folder, 'text-recognition.onnx')), newer);
	assert.equal(
		readFileSync(join(folder, 'SHA256SUMS'), 'utf8'),
		`${sha(detection)}  text-detection.onnx\n${sha(newer)}  text-recognition.onnx\n`
	);
	// The old folder is untouched.
	assert.deepEqual(readFileSync(join(dir, '2026-12-15', 'text-recognition.onnx')), recognition);
});

test('check: a non-200 throws and writes nothing', async () => {
	const dir = makeDir();
	await assert.rejects(
		check({ dir, urls, fetch: fakeFetch(same, 503), today: '2027-01-04' }),
		/503/
	);
	assert.deepEqual(readdirSync(dir), ['2026-12-15']);
});

test('check: an existing folder for today is never overwritten', async () => {
	const dir = makeDir();
	const folder = join(dir, '2027-01-04');
	mkdirSync(folder);
	writeFileSync(join(folder, 'keep'), 'mine');
	const served = { ...same, [urls['text-detection.onnx']]: Buffer.from('other') };
	await assert.rejects(
		check({ dir, urls, fetch: fakeFetch(served), today: '2027-01-04' }),
		/2027-01-04/
	);
	assert.equal(readFileSync(join(folder, 'keep'), 'utf8'), 'mine');
	assert.equal(existsSync(join(folder, 'SHA256SUMS')), false);
});

test('check: with no folder yet, the first download is written', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'rollcalldb-ocr-'));
	const result = await check({ dir, urls, fetch: fakeFetch(same), today: '2027-01-04' });
	assert.deepEqual(result, { changed: true, folder: '2027-01-04' });
});

test('check: a failure on the second download only writes nothing', async () => {
	const dir = makeDir();
	const served = { ...same, [urls['text-detection.onnx']]: Buffer.from('changed') };
	const failSecond = async (url) =>
		url === urls['text-recognition.onnx']
			? { ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(0) }
			: fakeFetch(served)(url);
	await assert.rejects(check({ dir, urls, fetch: failSecond, today: '2027-01-04' }), /500/);
	assert.deepEqual(readdirSync(dir), ['2026-12-15']);
});

test('check: a newest folder without SHA256SUMS is a clear error naming it', async () => {
	const dir = makeDir();
	unlinkSync(join(dir, '2026-12-15', 'SHA256SUMS'));
	await assert.rejects(
		check({ dir, urls, fetch: fakeFetch(same), today: '2027-01-04' }),
		(err) =>
			/2026-12-15/.test(err.message) &&
			/SHA256SUMS/.test(err.message) &&
			!/ENOENT/.test(err.message)
	);
	assert.deepEqual(readdirSync(dir), ['2026-12-15']);
});

/** A fetch that never answers but rejects when its signal aborts, like the real one. */
const hangingFetch = (url, { signal } = {}) =>
	new Promise((_, reject) => {
		signal?.addEventListener('abort', () => reject(signal.reason));
	});

test('check: a download that takes too long is given up on with a clear error', async () => {
	const dir = makeDir();
	await assert.rejects(
		check({ dir, urls, fetch: hangingFetch, today: '2027-01-04', timeoutMs: 20 }),
		(err) => /text-detection\.onnx/.test(err.message) && /timed out|too long/i.test(err.message)
	);
	assert.deepEqual(readdirSync(dir), ['2026-12-15']);
});

test('check: the timeout also covers reading the body', async () => {
	const dir = makeDir();
	const slowBody = async (url, { signal }) => ({
		ok: true,
		status: 200,
		arrayBuffer: () =>
			new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
	});
	await assert.rejects(
		check({ dir, urls, fetch: slowBody, today: '2027-01-04', timeoutMs: 20 }),
		/timed out/i
	);
});

test('check: other fetch errors still pass through', async () => {
	const dir = makeDir();
	const broken = async () => {
		throw new Error('getaddrinfo ENOTFOUND');
	};
	await assert.rejects(check({ dir, urls, fetch: broken, today: '2027-01-04' }), /ENOTFOUND/);
});
