// Checks that additions are not already in the Open Filament Database or
// SpoolmanDB (by Rollcall's name matching) or in each other, and that no
// barcode is used twice.

import { ofdKeys } from './keys.mjs';

/** @typedef {{ path: string, field: string, message: string }} Problem */

const SOURCE_LABEL = { ofd: 'the Open Filament Database', spoolmandb: 'SpoolmanDB' };

const text = (v) => (typeof v === 'string' ? v : '');

/** UPC-A and EAN-13 name the same product when the EAN has a leading 0. */
function barcodeKey(code) {
	if (typeof code !== 'string') return null;
	const digits = code.replace(/[\s-]/g, '');
	if (!/^\d{12,14}$/.test(digits)) return null;
	if (digits.length === 12) return `0${digits}`;
	return digits.length === 14 && digits.startsWith('0') ? digits.slice(1) : digits;
}

const describeRecord = (r) =>
	`${SOURCE_LABEL[r.source] ?? r.source} (${r.id}: ${[r.brand, r.product, r.color].filter(Boolean).join(' / ')})`;

const addKey = (map, key, value) => {
	if (!map.has(key)) map.set(key, []);
	map.get(key).push(value);
};

/**
 * @param {{ path: string, json: any }[]} additions the addition files
 * @param {import('./upstream.mjs').UpstreamRecord[]} upstream
 * @returns {Problem[]}
 */
export function findDuplicates(additions, upstream) {
	const byKey = new Map();
	const byBarcode = new Map();
	for (const r of upstream) {
		for (const k of r.keys) addKey(byKey, k, r);
		for (const s of r.sizes) {
			for (const b of s.barcodes ?? []) {
				const k = barcodeKey(b);
				if (k) addKey(byBarcode, k, r);
			}
		}
	}

	const problems = [];
	const keysOf = additions.map(({ json }) =>
		json && typeof json === 'object'
			? ofdKeys(text(json.brand), text(json.material), text(json.product), text(json.color))
			: []
	);
	const barcodesOf = additions.map(({ json }) =>
		Array.isArray(json?.sizes)
			? json.sizes.map((s) => (Array.isArray(s?.barcodes) ? s.barcodes.map(barcodeKey) : []))
			: []
	);

	additions.forEach(({ path, json }, i) => {
		if (!json || typeof json !== 'object') return;
		const keys = keysOf[i];

		// Already upstream.
		const seen = new Set();
		for (const k of keys) {
			for (const r of byKey.get(k) ?? []) {
				if (seen.has(r)) continue;
				seen.add(r);
				problems.push({
					path,
					field: 'color',
					message: `is already in ${describeRecord(r)}: same name once case, spaces and punctuation are ignored; submit a correction instead`
				});
			}
		}

		// Same color as another addition.
		additions.forEach((other, j) => {
			if (j === i || !other.json || typeof other.json !== 'object') return;
			if (keys.some((k) => keysOf[j].includes(k))) {
				problems.push({
					path,
					field: 'color',
					message: `is the same filament as ${other.path}: same name once case, spaces and punctuation are ignored`
				});
			}
		});

		// Barcodes used elsewhere.
		barcodesOf[i].forEach((codes, si) => {
			codes.forEach((k, ci) => {
				if (!k) return;
				const field = `sizes[${si}].barcodes`;
				const raw = json.sizes[si].barcodes[ci];
				for (const r of byBarcode.get(k) ?? []) {
					problems.push({
						path,
						field,
						message: `barcode ${raw} is already used in ${describeRecord(r)}`
					});
				}
				additions.forEach((other, j) => {
					barcodesOf[j].forEach((otherCodes, sj) => {
						otherCodes.forEach((ok, oc) => {
							if (ok !== k || (j === i && sj === si && oc === ci)) return;
							// Twice in one size is a mistake of its own, not a duplicate of another.
							if (j === i && sj === si) return;
							problems.push({
								path,
								field,
								message:
									j === i
										? `barcode ${raw} is also used in sizes[${sj}] of this file`
										: `barcode ${raw} is also used in ${other.path}`
							});
						});
					});
				});
			});
		});
	});
	return problems;
}
