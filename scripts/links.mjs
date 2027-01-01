// Writes dist/links.json, the makers' product pages Rollcall can open for a
// filament: reads the public product list of each shop in watch/shops.json
// that is enabled or has "links": true, matches it with the Open Filament
// Database, SpoolmanDB and data/additions/, and applies data/links.json, the
// links set or blocked by hand.
//
//   node scripts/links.mjs [--out <file>] [--previous <file|url>]
//     [--from <dir>] [--ofd <file|url>] [--spoolmandb <file|url>]
//
// --previous is the links.json published before: a shop that can't be read
// keeps its links from there for a while (see KEEP_DAYS). --from reads
// <dir>/<brand slug>.json, a saved product list, instead of each shop.
//
// Exits 1, and writes nothing, when the catalogs or the previous links can't
// be read, data/links.json has a problem, or no shop could be read.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFile, jsonFilesUnder } from './lib/files.mjs';
import { applyByHand, joinLinks, linksOf } from './lib/links.mjs';
import { slugify } from './lib/rules.mjs';
import { fetchShop, savedProducts } from './lib/shops.mjs';
import { loadUpstream } from './lib/upstream.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function parseArgs(argv) {
	const opts = { out: 'dist/links.json' };
	for (let i = 0; i < argv.length; i += 2) {
		const name = argv[i].replace(/^--/, '');
		const known = ['out', 'previous', 'from', 'ofd', 'spoolmandb'].includes(name);
		if (!argv[i].startsWith('--') || !known || argv[i + 1] === undefined) {
			console.error(`Unknown or incomplete argument: ${argv[i]}`);
			process.exit(2);
		}
		opts[name] = argv[i + 1];
	}
	return opts;
}

/** The links published before; none when there is no such file yet. */
async function previousLinks(where) {
	if (!where) return {};
	if (!/^https?:/.test(where)) return readJson(where).links;
	const res = await fetch(where, { signal: AbortSignal.timeout(30_000) });
	if (res.status === 404) return {};
	if (!res.ok) throw new Error(`${where}: HTTP ${res.status}`);
	return (await res.json()).links;
}

/** What one shop gives, or why it gives nothing. */
async function readShop(shop, from, records) {
	try {
		const products = from
			? savedProducts(shop, readJson(join(from, `${slugify(shop.brand)}.json`)))
			: await fetchShop(shop);
		return { shop, links: linksOf(shop, products, records) };
	} catch (err) {
		return { shop, failed: err.message };
	}
}

async function main(argv) {
	const opts = parseArgs(argv);
	const handFile = join(ROOT, 'data/links.json');
	const problems = existsSync(handFile) ? checkFile(handFile) : [];
	if (problems.length > 0) {
		throw new Error(problems.map((p) => `data/links.json: ${p.field} ${p.message}`).join('\n'));
	}
	const byHand = existsSync(handFile) ? readJson(handFile) : {};
	const previous = await previousLinks(opts.previous);
	const records = await loadUpstream(opts);
	for (const file of jsonFilesUnder(join(ROOT, 'data/additions'))) {
		const path = relative(ROOT, file).replace(/\\/g, '/');
		records.push({ product: '', ...readJson(file), id: `rollcall:${path}`, source: 'rollcall' });
	}
	const ids = new Set(records.map((r) => r.id));

	// The shops at the same time; each is read slowly, one page after another.
	const shops = readJson(join(ROOT, 'watch/shops.json')).filter((s) => s.enabled || s.links);
	const read = await Promise.all(shops.map((s) => readShop(s, opts.from, records)));
	if (read.every((r) => r.failed)) throw new Error('No shop could be read.');

	const now = new Date();
	const today = now.toISOString().slice(0, 10);
	const joined = joinLinks(read, previous, ids, today);
	const links = applyByHand(joined.links, byHand, today);

	for (const { shop, links: found } of read) {
		if (!found) continue;
		const exact = [...found.values()].filter((l) => l.color_url).length;
		console.log(`${shop.brand}: ${exact} to the color, ${found.size - exact} to the page`);
	}
	for (const note of joined.notes) {
		const warn = process.env.GITHUB_ACTIONS === 'true' ? '::warning::' : '';
		console.log(`${warn}${note.replace(/[\r\n%]/g, ' ')}`);
	}
	for (const id of Object.keys(byHand)) {
		if (!ids.has(id)) console.log(`data/links.json: ${id} is in no catalog any more`);
	}

	mkdirSync(dirname(resolve(opts.out)), { recursive: true });
	writeFileSync(opts.out, `${JSON.stringify({ generated_at: now.toISOString(), links })}\n`);
	const all = Object.values(links);
	console.log(
		`Wrote ${opts.out}: ${all.length} links, ${all.filter((l) => l.color_url).length} to the color.`
	);
}

try {
	await main(process.argv.slice(2));
} catch (err) {
	console.error(err.message);
	process.exit(1);
}
