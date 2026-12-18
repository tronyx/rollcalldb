// The shop watch's logic, without any fetching or file writing: what a shop's
// recorded listing keeps, what changed since it was recorded, which new
// filaments become draft addition files, and the pull request's text.

import { findDuplicates } from './duplicates.mjs';
import { matchKey } from './keys.mjs';
import { checkAddition, slugify } from './rules.mjs';
import { diametersIn, filamentsOf, isCandidate, plainText } from './shopParse.mjs';

/**
 * @typedef {import('./shops.mjs').ShopProduct} ShopProduct
 * @typedef {import('./shopParse.mjs').Group} Group
 * @typedef {import('./shopParse.mjs').ShopRules} ShopRules
 * @typedef {{ id: string, handle: string, title: string, type: string, url: string,
 *   options: string[], variants: { id: string, sku: string, values: string[] }[],
 *   description_diameters?: number[] }} ListedProduct
 * @typedef {{ brand: string, url: string, products: ListedProduct[] }} Listing
 * @typedef {{ title: string, url: string, reason: string }} Skipped
 */

export const SUBMITTED_BY = 'shop-watch';
// A shop that suddenly lists far fewer products is more likely broken than emptied.
const SHRINK_MIN = 10;

/** Where a shop's recorded listing lives. */
export const seenPath = (brand) => `watch/seen/${slugify(brand)}.json`;

/** Where a draft for this filament goes, by the same rule as every addition. */
export const additionPath = (brand, product, color) =>
	`data/additions/${slugify(brand)}/${slugify(`${product} ${color}`)}.json`;

/**
 * What the repository keeps of a shop's products: the ones the watch looks at,
 * without prices, stock or descriptions, so a week with no real change
 * changes nothing.
 * @param {{ brand: string, url: string } & ShopRules} shop
 * @param {ShopProduct[]} products
 * @returns {Listing}
 */
export function listingOf(shop, products) {
	const keep = products
		.filter((p) => isCandidate(shop, p))
		.map((p) => ({
			id: p.id,
			handle: p.handle,
			title: p.title,
			type: p.type,
			url: p.url,
			options: p.options,
			variants: p.variants.map((v) => ({ id: v.id, sku: v.sku, values: v.values })),
			// Kept so the recorded listing reads the same filaments as the live one.
			...withDiameters(p)
		}))
		.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
	return { brand: shop.brand, url: shop.url, products: keep };
}

function withDiameters(p) {
	const found = diametersIn(plainText(p.body), true);
	return found.length > 0 ? { description_diameters: found } : {};
}

/** A recorded product as a ShopProduct, with no description. */
const asProduct = (p) => ({ ...p, body: '' });

/**
 * What changed in one shop since its listing was recorded.
 * - firstRun: no listing yet; nothing is reported, the listing is recorded.
 * - failed: the shop's listing shrank by more than half; nothing is recorded.
 * - added / removed: filaments (product line and color) new or gone.
 * - unreadable: products new since the listing that couldn't be read as
 *   filaments, with the reason.
 * @param {{ brand: string, url: string } & ShopRules} shop
 * @param {Listing | null} old
 * @param {ShopProduct[]} products
 * @param {{ backlog?: boolean }} [opts] backlog: every filament counts as added
 */
export function compare(shop, old, products, opts = {}) {
	const listing = listingOf(shop, products);
	const now = filamentsOf(shop, products);
	if (opts.backlog) {
		return { listing, firstRun: false, added: now.groups, removed: [], unreadable: [] };
	}
	if (!old) return { listing, firstRun: true, added: [], removed: [], unreadable: [] };
	const emptied = listing.products.length === 0 && old.products.length > 0;
	const shrunk =
		old.products.length >= SHRINK_MIN && listing.products.length * 2 < old.products.length;
	if (emptied || shrunk) {
		return {
			listing,
			failed: `the shop lists ${listing.products.length} filament products, down from ${old.products.length}; it is skipped this week in case the list is broken`
		};
	}
	const before = filamentsOf(shop, old.products.map(asProduct));
	const oldKeys = new Set(before.groups.map((g) => g.key));
	const newKeys = new Set(now.groups.map((g) => g.key));
	const oldIds = new Set(old.products.map((p) => p.id));
	const newIds = new Set(listing.products.filter((p) => !oldIds.has(p.id)).map((p) => p.url));
	return {
		listing,
		firstRun: false,
		added: now.groups.filter((g) => !oldKeys.has(g.key)),
		removed: before.groups.filter((g) => !newKeys.has(g.key)),
		unreadable: now.skipped.filter((s) => newIds.has(s.url))
	};
}

/** The addition file for a filament: only what the shop stated. */
export function draftFor(group) {
	const json = {
		brand: group.brand,
		material: group.material,
		product: group.product,
		color: group.color
	};
	if (group.hex) json.color_hex = group.hex;
	if (group.nozzle) json.nozzle_temp_c = group.nozzle;
	if (group.bed) json.bed_temp_c = group.bed;
	json.sizes = group.sizes.map((s) => ({ weight_g: s.weight_g, diameter_mm: s.diameter_mm }));
	json.source_url = group.url;
	json.submitted_by = SUBMITTED_BY;
	return json;
}

const OPTIONAL = {
	nozzle_temp_c: 'nozzle_temp_c',
	bed_temp_c: 'bed_temp_c',
	color_hex: 'color_hex'
};
const missingHex = (p) => p.field === 'color_hex' && p.message.startsWith('is required');

/**
 * The draft without values that break a rule, and the problems left; a draft
 * may only lack its hex. A value the checks refuse is dropped, not changed.
 */
function checkedDraft(json, path) {
	const dropped = [];
	let problems = checkAddition(json, path).filter((p) => !missingHex(p));
	for (const p of problems) {
		const field = Object.keys(OPTIONAL).find((f) => p.field === f || p.field.startsWith(`${f}[`));
		if (field && field in json) {
			delete json[field];
			dropped.push(field);
		}
	}
	if (dropped.length > 0) problems = checkAddition(json, path).filter((p) => !missingHex(p));
	return { json, dropped, problems };
}

/** The colors already listed under the brand whose name is the draft's color, for the reviewer. */
function lookalikes(group, upstream) {
	const [brand, , color] = matchKey(group.brand, '', group.color).split('|');
	const out = [];
	for (const r of upstream) {
		const [b, , c] = matchKey(r.brand, '', r.color).split('|');
		if (b === brand && c === color) out.push(`${r.id} (${[r.product, r.color].join(' / ')})`);
		if (out.length === 3) break;
	}
	return out;
}

/**
 * Which new filaments become drafts. Each is matched, like the Validate
 * workflow does, against OFD, SpoolmanDB, the existing additions and the
 * drafts before it in this run.
 * @param {Group[]} groups
 * @param {{ path: string, json: any }[]} additions
 * @param {import('./upstream.mjs').UpstreamRecord[]} upstream
 * @param {(path: string) => boolean} exists whether a file is already there
 * @param {{ path: string, json: any }[]} [earlier] drafts made earlier in this run, for other shops
 */
export function pickDrafts(groups, additions, upstream, exists, earlier = []) {
	const drafts = [];
	const known = [];
	const notDrafted = [];
	const candidates = groups.map((g) => ({
		group: g,
		path: additionPath(g.brand, g.product, g.color),
		json: draftFor(g)
	}));
	const problems = findDuplicates(
		[...additions, ...earlier, ...candidates.map((c) => ({ path: c.path, json: c.json }))],
		upstream
	);
	const byPath = new Map();
	for (const p of problems) {
		if (!byPath.has(p.path)) byPath.set(p.path, []);
		byPath.get(p.path).push(p);
	}
	const additionPaths = new Set(additions.map((a) => a.path));
	const taken = new Set(earlier.map((e) => e.path));
	for (const c of candidates) {
		const dupes = (byPath.get(c.path) ?? []).filter((p) => p.field === 'color');
		const upstreamHit = dupes.find((p) => p.message.startsWith('is already in'));
		const additionHit = dupes.find((p) =>
			[...additionPaths].some((a) => p.message.includes(` ${a}:`))
		);
		if (upstreamHit || additionHit) {
			known.push({ group: c.group, where: (upstreamHit ?? additionHit).message });
			continue;
		}
		const sameRun = dupes.find((p) => [...taken].some((t) => p.message.includes(` ${t}:`)));
		if (sameRun) {
			notDrafted.push({
				group: c.group,
				reason: `the same filament as another draft (${sameRun.message.replace(/^is the same filament as /, '').replace(/:.*/, '')})`
			});
			continue;
		}
		if (taken.has(c.path) || exists(c.path) || additionPaths.has(c.path)) {
			notDrafted.push({ group: c.group, reason: `${c.path} is already taken` });
			continue;
		}
		const { json, dropped, problems: left } = checkedDraft(c.json, c.path);
		if (left.length > 0) {
			notDrafted.push({
				group: c.group,
				reason: left.map((p) => `${p.field} ${p.message}`).join('; ')
			});
			continue;
		}
		taken.add(c.path);
		drafts.push({
			group: c.group,
			path: c.path,
			json,
			dropped,
			lookalikes: lookalikes(c.group, upstream)
		});
	}
	return { drafts, known, notDrafted };
}

// ---------------------------------------------------------------------------
// The pull request

const BODY_LIMIT = 60000;
const SOURCE = {
	option: 'a product option',
	title: 'the title',
	description: 'the description',
	type: 'the shop rules',
	shop: 'the shop rule (the shop sells one diameter)'
};
const md = (s) => String(s).replace(/([\\`*_[\]<>|])/g, '\\$1');
const sizesText = (sizes) => sizes.map((s) => `${s.weight_g} g × ${s.diameter_mm} mm`).join(', ');

/** Where the removed filament is in the catalogs, if anywhere. */
export function whereListed(group, additions, upstream) {
	const probe = { path: '(gone)', json: draftFor(group) };
	const hits = findDuplicates([...additions, probe], upstream)
		.filter((p) => p.path === '(gone)' && p.field === 'color')
		.map((p) =>
			p.message.replace(/^is (already in|the same filament as) /, '').replace(/: same name.*$/, '')
		);
	return hits;
}

/**
 * The pull request's title and body.
 * @param {{ date: string, backlog?: string, shops: { brand: string, firstRun?: boolean,
 *   failed?: string, drafts: any[], known: any[], notDrafted: any[], removed: { group: Group,
 *   where: string[] }[], unreadable: Skipped[] }[] }} run
 */
export function pullRequest(run) {
	const drafted = run.shops.flatMap((s) => s.drafts);
	const removed = run.shops.flatMap((s) => s.removed);
	const title = run.backlog
		? `Shop watch: ${run.backlog} catch-up, ${run.date}`
		: `Shop watch ${run.date}`;
	const lines = [];
	lines.push(
		run.backlog
			? `A catch-up run for ${md(run.backlog)}: every filament its shop lists that no catalog has yet.`
			: 'What changed in the watched shops since their listings were recorded.',
		'',
		'> [!WARNING]',
		"> Don't merge this until the Check data status passes. The drafts below have only what the shop states, and most have no `color_hex`, which every addition needs: a merged draft without one stops the published file from building.",
		'',
		'For each draft: check the values against the product page, add `color_hex` and anything else you can confirm, or delete the file to reject it. A deleted draft stays in the recorded listing, so it is not drafted again. Then mark the pull request ready.',
		'',
		'Checks do not start on a pull request opened by the workflow. This one started Validate on the branch, which shows here as Check data; after you push changes, start it again (Actions, Validate, Run workflow, with this branch).',
		''
	);

	lines.push(`## Drafts (${drafted.length})`, '');
	if (drafted.length === 0) lines.push('None.', '');
	for (const s of run.shops) {
		if (s.drafts.length === 0) continue;
		lines.push(`### ${md(s.brand)}`, '');
		for (const d of s.drafts) {
			const g = d.group;
			const from = Object.entries(g.from)
				.map(([field, src]) => `${field} from ${SOURCE[src] ?? src}`)
				.join(', ');
			const missing = ['color_hex', 'nozzle_temp_c', 'bed_temp_c'].filter((f) => !(f in d.json));
			lines.push(
				`- [ ] \`${d.path}\`: ${md(g.product)} / ${md(g.color)} (${md(g.material)}), ${sizesText(g.sizes)}. [Product page](${g.url})`,
				`  - ${from}`,
				`  - Missing: ${missing.length > 0 ? missing.map((f) => `\`${f}\``).join(', ') : 'nothing the watch reads'}${d.dropped.length > 0 ? `; dropped because the checks refused them: ${d.dropped.map((f) => `\`${f}\``).join(', ')}` : ''}`
			);
			if (d.lookalikes.length > 0) {
				lines.push(
					`  - Same color name already listed: ${d.lookalikes.map(md).join('; ')}. Check it isn't the same filament under another product name.`
				);
			}
		}
		lines.push('');
	}

	const notDrafted = run.shops.flatMap((s) => [
		...s.notDrafted.map((n) => ({
			brand: s.brand,
			text: `${md(n.group.product)} / ${md(n.group.color)}: ${md(n.reason)}. [Product page](${n.group.url})`
		})),
		...s.unreadable.map((u) => ({
			brand: s.brand,
			text: `[${md(u.title)}](${u.url}): ${md(u.reason)}`
		}))
	]);
	lines.push(`## New, but not drafted (${notDrafted.length})`, '');
	if (notDrafted.length === 0) lines.push('None.', '');
	else {
		lines.push(
			'New in the shop, but the watch could not draft them. Add them by hand if they are filaments Rollcall should know.',
			''
		);
		for (const n of notDrafted) lines.push(`- ${md(n.brand)}: ${n.text}`);
		lines.push('');
	}

	lines.push(`## Gone from the shop (${removed.length})`, '');
	if (removed.length === 0) lines.push('None.', '');
	else {
		lines.push(
			'No longer listed. Nothing is marked discontinued automatically, since a product can be taken down for a while; set `discontinued` by hand (in an addition, or with a correction) once you are sure.',
			''
		);
		for (const s of run.shops) {
			for (const r of s.removed) {
				const where =
					r.where.length > 0 ? ` Listed in ${r.where.map(md).join('; ')}.` : ' Not in any catalog.';
				lines.push(`- ${md(s.brand)}: ${md(r.group.product)} / ${md(r.group.color)}.${where}`);
			}
		}
		lines.push('');
	}

	const known = run.shops.reduce((n, s) => n + s.known.length, 0);
	if (known > 0) {
		lines.push(
			`## Already in a catalog (${known})`,
			'',
			'New in the shop, but the Open Filament Database, SpoolmanDB or this repository already has them under the same name, so there is nothing to draft.',
			''
		);
		for (const s of run.shops) {
			if (s.known.length === 0) continue;
			lines.push(
				`- ${md(s.brand)}: ${s.known.map((k) => `${md(k.group.product)} / ${md(k.group.color)}`).join(', ')}`
			);
		}
		lines.push('');
	}

	const first = run.shops.filter((s) => s.firstRun).map((s) => md(s.brand));
	if (first.length > 0) {
		lines.push(
			'## Listings recorded for the first time',
			'',
			`${first.join(', ')}. Nothing is drafted for a shop's first listing; from next week, what changes in it is.`,
			''
		);
	}
	const failed = run.shops.filter((s) => s.failed);
	if (failed.length > 0) {
		lines.push('## Shops not read this week', '', 'Their recorded listings are unchanged.', '');
		for (const s of failed) lines.push(`- ${md(s.brand)}: ${md(s.failed)}`);
		lines.push('');
	}

	let body = lines.join('\n');
	if (body.length > BODY_LIMIT) {
		body = `${body.slice(0, BODY_LIMIT).replace(/\n[^\n]*$/, '')}\n\n…cut short: the full list is in the workflow run's summary.\n`;
	}
	return { title, body, full: lines.join('\n') };
}
