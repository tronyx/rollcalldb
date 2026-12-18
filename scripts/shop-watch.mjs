// The weekly shop watch: reads the shops in watch/shops.json, compares each
// with its listing in watch/seen/, writes a draft addition for each new
// filament that no catalog has, and records the new listings.
//
//   node scripts/shop-watch.mjs [--only <brand>] [--backlog <brand>]
//     [--from <dir>] [--ofd <file|url>] [--spoolmandb <file|url>]
//     [--body <file>] [--dry-run]
//
// --only reads one shop (even one that is not enabled). --backlog drafts every
// filament one shop lists that no catalog has, for catching a shop up. --from
// reads <dir>/<brand slug>.json, a saved product list, instead of the shop.
// --body writes the pull request's text to a file. --dry-run writes nothing.
//
// When $GITHUB_OUTPUT is set it writes changed=true|false and, when changed,
// title=<pull request title>. Prints the pull request text either way. Exits 1
// when the catalogs can't be loaded or every shop failed.

import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as prettier from 'prettier';
import { jsonFilesUnder } from './lib/files.mjs';
import { slugify } from './lib/rules.mjs';
import { fetchShop, fromShopify, fromWooCommerce } from './lib/shops.mjs';
import { compare, pickDrafts, pullRequest, seenPath, whereListed } from './lib/shopWatch.mjs';
import { loadUpstream } from './lib/upstream.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function setOutput(name, value) {
	const path = process.env.GITHUB_OUTPUT;
	if (!path) return;
	const eof = `ghadelimiter_${randomBytes(12).toString('hex')}`;
	appendFileSync(path, `${name}<<${eof}\n${value}\n${eof}\n`);
}

async function formatJson(json, file) {
	const config = (await prettier.resolveConfig(file)) ?? {};
	return prettier.format(JSON.stringify(json, null, 2), { ...config, filepath: file });
}

function parseArgs(argv) {
	const opts = {
		only: null,
		backlog: null,
		from: null,
		ofd: undefined,
		spoolmandb: undefined,
		body: null,
		dryRun: false
	};
	const takes = {
		'--only': 'only',
		'--backlog': 'backlog',
		'--from': 'from',
		'--ofd': 'ofd',
		'--spoolmandb': 'spoolmandb',
		'--body': 'body'
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--dry-run') opts.dryRun = true;
		else if (takes[a] && argv[i + 1] !== undefined) opts[takes[a]] = argv[++i];
		else {
			console.error(`Unknown or incomplete argument: ${a}`);
			process.exit(2);
		}
	}
	return opts;
}

/** The shops to read this run. */
export function shopsFor(all, { only, backlog }) {
	const name = backlog ?? only;
	if (name) {
		const hit = all.filter((s) => s.brand.toLowerCase() === name.toLowerCase());
		if (hit.length === 0) throw new Error(`no shop for the brand "${name}" in watch/shops.json`);
		return hit;
	}
	return all.filter((s) => s.enabled);
}

function savedProducts(dir, shop) {
	const file = join(dir, `${slugify(shop.brand)}.json`);
	const json = JSON.parse(readFileSync(file, 'utf8'));
	return shop.platform === 'shopify'
		? (json.products ?? []).map((p) => fromShopify(p, shop.url.replace(/\/+$/, '')))
		: json.map(fromWooCommerce);
}

function readJson(file) {
	return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

async function main(argv) {
	const opts = parseArgs(argv);
	const allShops = readJson(join(ROOT, 'watch/shops.json')) ?? [];
	let shops;
	try {
		shops = shopsFor(allShops, opts);
	} catch (err) {
		console.error(err.message);
		process.exit(2);
	}

	let upstream;
	try {
		upstream = await loadUpstream({ ofd: opts.ofd, spoolmandb: opts.spoolmandb });
	} catch (err) {
		console.error(`Could not load the upstream catalogs: ${err.message}`);
		process.exit(1);
	}
	const additions = jsonFilesUnder(join(ROOT, 'data/additions')).map((file) => ({
		path: relative(ROOT, file).replace(/\\/g, '/'),
		json: JSON.parse(readFileSync(file, 'utf8'))
	}));

	const run = {
		date: new Date().toISOString().slice(0, 10),
		backlog: opts.backlog ?? undefined,
		shops: []
	};
	const writes = [];
	const drafted = [];
	for (const shop of shops) {
		const entry = {
			brand: shop.brand,
			drafts: [],
			known: [],
			notDrafted: [],
			removed: [],
			unreadable: []
		};
		run.shops.push(entry);
		let products;
		try {
			products = opts.from ? savedProducts(opts.from, shop) : await fetchShop(shop);
		} catch (err) {
			entry.failed = err.message;
			console.error(`${shop.brand}: ${err.message}`);
			continue;
		}
		const seenFile = seenPath(shop.brand);
		const result = compare(shop, readJson(join(ROOT, seenFile)), products, {
			backlog: !!opts.backlog
		});
		if (result.failed) {
			entry.failed = result.failed;
			continue;
		}
		entry.firstRun = result.firstRun;
		const picked = pickDrafts(
			result.added,
			additions,
			upstream,
			(path) => existsSync(join(ROOT, path)),
			drafted
		);
		entry.drafts = picked.drafts;
		entry.known = picked.known;
		entry.notDrafted = picked.notDrafted;
		entry.unreadable = result.unreadable;
		entry.removed = result.removed.map((group) => ({
			group,
			where: whereListed(group, additions, upstream)
		}));
		for (const d of picked.drafts) {
			drafted.push({ path: d.path, json: d.json });
			writes.push({ path: d.path, json: d.json });
		}
		const changed =
			result.firstRun ||
			picked.drafts.length + picked.known.length + picked.notDrafted.length > 0 ||
			result.removed.length > 0 ||
			result.unreadable.length > 0;
		// A backlog run leaves the listing alone unless the shop has none yet.
		if (changed && (!opts.backlog || !existsSync(join(ROOT, seenFile)))) {
			writes.push({ path: seenFile, json: result.listing });
		}
		console.error(
			`${shop.brand}: ${result.firstRun ? 'first listing recorded' : `${picked.drafts.length} drafted, ${picked.known.length} already known, ${picked.notDrafted.length + result.unreadable.length} not drafted, ${result.removed.length} gone`}`
		);
	}

	if (run.shops.length > 0 && run.shops.every((s) => s.failed)) {
		console.error('Every shop failed.');
		process.exit(1);
	}

	const pr = pullRequest(run);
	console.log(pr.full);
	if (opts.body && !opts.dryRun) writeFileSync(opts.body, pr.body);
	// Only files that really change count: a listing written back unchanged is no reason for a pull request.
	let written = 0;
	for (const w of writes) {
		const file = join(ROOT, w.path);
		const text = await formatJson(w.json, file);
		if (existsSync(file) && readFileSync(file, 'utf8') === text) continue;
		written++;
		if (opts.dryRun) continue;
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, text);
	}
	// A shop that keeps failing should show on the run, not only in its summary.
	if (process.env.GITHUB_ACTIONS === 'true') {
		for (const s of run.shops.filter((x) => x.failed)) {
			console.log(`::warning::${s.brand}: ${s.failed.replace(/[\r\n%]/g, ' ')}`);
		}
	}
	const changed = written > 0;
	setOutput('changed', String(changed));
	if (changed) setOutput('title', pr.title);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main(process.argv.slice(2));
}
