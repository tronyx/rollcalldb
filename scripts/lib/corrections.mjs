// Checks of a correction against what it corrects: the record exists, each
// field changes something, and identity changes (brand, material, product,
// color) have evidence and do not collide with another record.

import { isDeepStrictEqual } from 'node:util';
import { ofdKeys } from './keys.mjs';

/** @typedef {{ path: string, field: string, message: string }} Problem */

const IDENTITY = ['brand', 'material', 'product', 'color'];
const SIZE_KEY = /^sizes\[(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)\]\.([a-z_]+)$/;
const SOURCE_LABEL = { ofd: 'the Open Filament Database', spoolmandb: 'SpoolmanDB' };

const text = (v) => (typeof v === 'string' ? v : '');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const alnum = (s) =>
	text(s)
		.replace(/[^\p{L}\p{N}]/gu, '')
		.toLowerCase();
const show = (v) => JSON.stringify(v);

/** True when the correction changes brand, material, product line or color. */
export function isIdentity(correction) {
	return IDENTITY.some((k) => isObject(correction?.fields) && Object.hasOwn(correction.fields, k));
}

/** A path as the correction may write it: with or without data/ and .json. */
const additionPathKey = (p) =>
	text(p)
		.replace(/\\/g, '/')
		.replace(/^data\//, '')
		.replace(/\.json$/, '');

/**
 * The record a correction points at, in one shape: upstream records as they
 * are, an addition's file as a record with the same names.
 * @returns {{ id: string, label: string, brand: string, material: string, product: string,
 *   color: string, sizes: any[], fields: Record<string, any>, path?: string } | null}
 */
function findTarget(correction, upstream, additions) {
	const id = text(correction?.upstream_id);
	if (correction?.source === 'rollcall') {
		if (!id.startsWith('rollcall:')) return null;
		const want = additionPathKey(id.slice('rollcall:'.length));
		const hit = additions.find((a) => additionPathKey(a.path) === want);
		if (!hit || !isObject(hit.json)) return null;
		const j = hit.json;
		return {
			id,
			label: hit.path,
			path: hit.path,
			brand: text(j.brand),
			material: text(j.material),
			product: text(j.product),
			color: text(j.color),
			sizes: Array.isArray(j.sizes) ? j.sizes : [],
			fields: j
		};
	}
	const hit = upstream.find((r) => r.id === id && r.source === correction?.source);
	return hit ? { ...hit, label: id } : null;
}

const sizeOf = (target, weight, diameter) =>
	target.sizes.find((s) => s?.weight_g === weight && s?.diameter_mm === diameter);

/** The target's current value for a `fields` key; undefined when it has none. */
function currentValue(target, key) {
	if (IDENTITY.includes(key)) return target[key];
	const m = SIZE_KEY.exec(key);
	if (m) return sizeOf(target, Number(m[1]), Number(m[2]))?.[m[3]];
	if (key.startsWith('drying.')) return target.fields.drying?.[key.slice('drying.'.length)];
	return target.fields[key];
}

/**
 * The current values of the fields a correction changes, as the record has
 * them now (null where it has none): what to store as upstream_value_seen
 * when the correction is filed. Undefined when there is no such upstream
 * record, or the correction is to one of this repository's own additions.
 * @param {any} correction
 * @param {import('./upstream.mjs').UpstreamRecord[]} upstream
 * @returns {Record<string, unknown> | undefined}
 */
export function valuesSeen(correction, upstream) {
	if (!isObject(correction?.fields) || correction.source === 'rollcall') return undefined;
	const target = findTarget(correction, upstream, []);
	if (!target) return undefined;
	return Object.fromEntries(
		Object.keys(correction.fields).map((k) => [k, currentValue(target, k) ?? null])
	);
}

/**
 * The fields of a correction whose upstream value has changed since the
 * correction was filed (upstream_value_seen no longer equals it), with the
 * value seen then and the value now. A missing value counts as null. When the
 * target is gone, every field, with `gone` set and no current value.
 * @param {any} correction
 * @param {import('./upstream.mjs').UpstreamRecord[]} upstream
 * @param {{ path: string, json: any }[]} [additions] for rollcall: corrections
 * @returns {{ field: string, seen: unknown, current: unknown, gone: boolean }[]}
 */
export function staleDetails(correction, upstream, additions = []) {
	const keys = isObject(correction?.fields) ? Object.keys(correction.fields) : [];
	const seen = isObject(correction?.upstream_value_seen) ? correction.upstream_value_seen : {};
	const target = findTarget(correction, upstream, additions);
	if (!target) {
		return keys.map((field) => ({ field, seen: seen[field] ?? null, current: null, gone: true }));
	}
	return keys
		.filter(
			(k) => Object.hasOwn(seen, k) && !isDeepStrictEqual(seen[k], currentValue(target, k) ?? null)
		)
		.map((field) => ({
			field,
			seen: seen[field],
			current: currentValue(target, field) ?? null,
			gone: false
		}));
}

/**
 * The keys of `fields` that are stale: see staleDetails.
 * @param {any} correction
 * @param {import('./upstream.mjs').UpstreamRecord[]} upstream
 * @param {{ path: string, json: any }[]} [additions] for rollcall: corrections
 */
export function staleFields(correction, upstream, additions = []) {
	return staleDetails(correction, upstream, additions).map((d) => d.field);
}

/** @returns {string[]} the bare domains known for a brand, matched by letters and digits */
function domainsFor(brands, name) {
	const want = alnum(name);
	if (!want || !isObject(brands)) return [];
	return Object.entries(brands)
		.filter(([k, v]) => alnum(k) === want && Array.isArray(v))
		.flatMap(([, v]) => v.filter((d) => typeof d === 'string'));
}

function hostnameOf(url) {
	try {
		return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
	} catch {
		return null;
	}
}

/**
 * An identity correction needs a photo, or an evidence_url on the brand's own
 * site (a domain listed in data/brands.json for the brand as it is or as it
 * will be).
 * @returns {Problem[]}
 */
export function checkEvidence(correction, brandNow, brandNext, brands, path = '') {
	if (correction.photo_url) return [];
	const host = hostnameOf(correction.evidence_url);
	const domains = [...new Set([...domainsFor(brands, brandNow), ...domainsFor(brands, brandNext)])];
	if (host && domains.some((d) => host === d || host.endsWith(`.${d}`))) return [];
	const known = domains.length
		? `the brand's known sites are ${domains.join(', ')}`
		: `no site is listed for ${brandNow}${brandNext !== brandNow ? ` or ${brandNext}` : ''} in data/brands.json`;
	return [
		{
			path,
			field: 'evidence_url',
			message: `${host ? `is on ${host}` : 'is not a valid address'}, which is not the brand's own site (${known}); use a page on the brand's site, or attach a photo of the label or box as photo_url`
		}
	];
}

const describe = (r) =>
	`${r.source in SOURCE_LABEL ? `${SOURCE_LABEL[r.source]} (${r.id}` : `${r.path} (`}: ${[r.brand, r.product, r.color].filter(Boolean).join(' / ')})`;

/**
 * Checks a correction against upstream (and this repo's additions).
 * @param {any} correction
 * @param {import('./upstream.mjs').UpstreamRecord[]} upstream
 * @param {{ path: string, json: any }[]} additions
 * @param {Record<string, string[]>} brands data/brands.json
 * @param {string} [path] the correction's file, for the problems
 * @returns {Problem[]}
 */
export function checkCorrectionAgainst(correction, upstream, additions, brands, path = '') {
	if (!isObject(correction) || !isObject(correction.fields)) return [];
	const problems = [];
	const add = (field, message) => problems.push({ path, field, message });

	const target = findTarget(correction, upstream, additions);
	if (!target) {
		const where =
			correction.source === 'rollcall'
				? 'no addition in this repository has that path'
				: `not found in ${SOURCE_LABEL[correction.source] ?? correction.source}`;
		add('upstream_id', `"${text(correction.upstream_id)}" ${where}`);
		return problems;
	}

	if (correction.source === 'rollcall') {
		add(
			'source',
			`points at an addition of this repository: edit ${target.path} directly in the pull request instead of filing a correction`
		);
	}

	// Each field must name something the record has, and change it.
	for (const [key, value] of Object.entries(correction.fields)) {
		const field = `fields[${key}]`;
		const m = SIZE_KEY.exec(key);
		if (m && !sizeOf(target, Number(m[1]), Number(m[2]))) {
			add(field, `${target.label} has no ${m[1]} g, ${m[2]} mm size`);
			continue;
		}
		const current = currentValue(target, key);
		if (current !== undefined && isDeepStrictEqual(value, current)) {
			const where = target.path ? `in ${target.path}` : 'upstream';
			add(field, `is already ${show(current)} ${where}; nothing to correct`);
		}
	}

	if (isIdentity(correction)) {
		const next = { ...target };
		for (const k of IDENTITY)
			if (Object.hasOwn(correction.fields, k)) next[k] = text(correction.fields[k]);

		// Evidence: the brand's own site, or a photo.
		problems.push(...checkEvidence(correction, target.brand, next.brand, brands, path));

		// Collision: the new keys must not belong to another record.
		const now = ofdKeys(target.brand, target.material, target.product, target.color);
		const fresh = ofdKeys(next.brand, next.material, next.product, next.color).filter(
			(k) => !now.includes(k)
		);
		if (fresh.length) {
			const others = [
				...upstream
					.filter((r) => !(r.id === target.id && r.source === correction.source))
					.map((r) => ({ keys: r.keys, label: describe(r) })),
				...additions
					.filter((a) => a.path !== target.path && isObject(a.json))
					.map((a) => ({
						keys: ofdKeys(
							text(a.json.brand),
							text(a.json.material),
							text(a.json.product),
							text(a.json.color)
						),
						label: describe({
							path: a.path,
							brand: text(a.json.brand),
							product: text(a.json.product),
							color: text(a.json.color)
						})
					}))
			];
			for (const o of others) {
				if (o.keys.some((k) => fresh.includes(k))) {
					add(
						'color',
						`would make this the same filament as ${o.label}: same name once case, spaces and punctuation are ignored; a rename cannot merge two filaments`
					);
				}
			}
		}
	}
	return problems;
}

const HOSTNAME = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * data/brands.json: an object of brand name to a list of bare lowercase
 * hostnames, brands in sorted order.
 * @returns {Problem[]}
 */
export function checkBrands(brands, path = 'data/brands.json') {
	if (!isObject(brands)) {
		return [{ path, field: '(file)', message: 'must be an object of brand names to domain lists' }];
	}
	const problems = [];
	const add = (field, message) => problems.push({ path, field, message });
	const names = Object.keys(brands);
	for (const [name, domains] of Object.entries(brands)) {
		const field = `"${name}"`;
		if (!Array.isArray(domains) || domains.length === 0) {
			add(field, 'must be a list of one or more domains');
			continue;
		}
		for (const d of domains) {
			if (typeof d !== 'string' || !HOSTNAME.test(d)) {
				add(
					field,
					`${show(d)} must be a bare lowercase hostname such as maker.com (no https://, path or capitals)`
				);
			}
		}
	}
	const sorted = [...names].sort();
	if (names.some((n, i) => n !== sorted[i])) add('(order)', 'brands must be in sorted order');
	return problems;
}
