import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ofdKeys } from '../scripts/lib/keys.mjs';
import { checkAddition } from '../scripts/lib/rules.mjs';
import {
	additionPath,
	compare,
	draftFor,
	listingOf,
	pickDrafts,
	pullRequest,
	seenPath,
	whereListed
} from '../scripts/lib/shopWatch.mjs';

const SHOP = { brand: 'Overture', url: 'https://overture3d.com' };

/** A ShopProduct with one Color option and a 1 kg, 1.75 mm size in the title. */
const product = (id, title, colors, change = {}) => ({
	id: String(id),
	handle: `p-${id}`,
	title,
	type: '3D Printer Filament',
	url: `https://overture3d.com/products/p-${id}`,
	body: change.body ?? '',
	options: ['Color'],
	variants: colors.map((c, i) => ({ id: `${id}-${i}`, sku: `S${id}${i}`, values: [c] })),
	...change
});
const matte = (colors, change) =>
	product(1, 'Overture Matte PLA Filament 1.75mm 1kg', colors, change);

const upstreamRecord = (id, brand, material, product, color) => ({
	id,
	source: 'ofd',
	brand,
	material,
	product,
	color,
	keys: ofdKeys(brand, material, product, color),
	sizes: [],
	fields: {}
});

test('paths follow the addition rule', () => {
	assert.equal(seenPath('COEX 3D'), 'watch/seen/coex-3d.json');
	assert.equal(
		additionPath('Overture', 'Matte PLA', 'Nebula Teal'),
		'data/additions/overture/matte-pla-nebula-teal.json'
	);
});

test('the listing keeps only filament products, without descriptions, sorted by id', () => {
	const listing = listingOf(SHOP, [
		product(20, 'Overture PLA Filament 1.75mm 1kg', ['Black'], { body: '<p>long text</p>' }),
		product(3, 'Overture Matte PLA Filament 1.75mm 1kg', ['White']),
		product(9, 'Overture PLA Filament 1.75mm 1kg - 4 Pack', ['Black']),
		product(4, 'Build plate', ['Large'], { type: 'Accessory' })
	]);
	assert.deepEqual(
		listing.products.map((p) => p.id),
		['3', '20']
	);
	assert.ok(!('body' in listing.products[0]));
	assert.deepEqual(listing.products[1].variants, [{ id: '20-0', sku: 'S200', values: ['Black'] }]);
});

test("a shop's first run only records its listing", () => {
	const r = compare(SHOP, null, [matte(['Black', 'White'])]);
	assert.equal(r.firstRun, true);
	assert.deepEqual(r.added, []);
	assert.equal(r.listing.products.length, 1);
});

test('new and gone colors are found by product line and color, not by variant id', () => {
	const old = listingOf(SHOP, [matte(['Black', 'White'])]);
	const now = [
		matte(['Black', 'Nebula Teal'], {
			variants: [
				{ id: 'renumbered', sku: '', values: ['Black'] },
				{ id: 'new', sku: '', values: ['Nebula Teal'] }
			]
		})
	];
	const r = compare(SHOP, old, now);
	assert.equal(r.firstRun, false);
	assert.deepEqual(
		r.added.map((g) => g.color),
		['Nebula Teal']
	);
	assert.deepEqual(
		r.removed.map((g) => g.color),
		['White']
	);
});

test('a new product that cannot be read is reported; an old one is not', () => {
	const old = listingOf(SHOP, [product(5, 'Overture PETG Filament 1kg', ['Black'])]);
	const r = compare(SHOP, old, [
		product(5, 'Overture PETG Filament 1kg', ['Black']),
		product(6, 'Overture ASA Filament 1kg', ['Grey'])
	]);
	assert.deepEqual(
		r.unreadable.map((u) => u.title),
		['Overture ASA Filament 1kg']
	);
	assert.match(r.unreadable[0].reason, /no diameter/);
});

test('a listing that shrinks by more than half fails, and only past 10 products', () => {
	const many = Array.from({ length: 12 }, (_, i) =>
		product(i + 1, `Overture PLA ${i} Filament 1.75mm 1kg`, ['Black'])
	);
	const old = listingOf(SHOP, many);
	const r = compare(SHOP, old, many.slice(0, 5));
	assert.match(r.failed, /5 filament products, down from 12/);
	assert.equal(r.added, undefined);

	const few = listingOf(SHOP, many.slice(0, 4));
	assert.equal(compare(SHOP, few, many.slice(0, 1)).failed, undefined);
});

test('a backlog run counts every filament as new', () => {
	const old = listingOf(SHOP, [matte(['Black'])]);
	const r = compare(SHOP, old, [matte(['Black'])], { backlog: true });
	assert.deepEqual(
		r.added.map((g) => g.color),
		['Black']
	);
});

test('a draft has only what the shop states, in the schema order, and lacks only its hex', () => {
	const [group] = compare(SHOP, listingOf(SHOP, []), [
		matte(['Nebula Teal'], { body: '<p>Printing Temperature: 190-220°C</p>' })
	]).added;
	const json = draftFor(group);
	assert.deepEqual(Object.keys(json), [
		'brand',
		'material',
		'product',
		'color',
		'nozzle_temp_c',
		'sizes',
		'source_url',
		'submitted_by'
	]);
	assert.equal(json.submitted_by, 'shop-watch');
	const problems = checkAddition(json, additionPath('Overture', 'Matte PLA', 'Nebula Teal'));
	assert.deepEqual(
		problems.map((p) => p.field),
		['color_hex']
	);
});

test('pickDrafts: known upstream, known here, twice in one run, path taken, refused values', () => {
	const groups = compare(SHOP, listingOf(SHOP, []), [
		matte(['Black', 'Nebula Teal', 'Lime', 'Plum']),
		product(2, 'Overture Matte PLA Filament 1.75mm 1kg', ['Nebula Teal']),
		product(3, 'Overture Rock PLA Filament 1.75mm 1kg', ['Granite'])
	]).added;
	// A value the checks refuse (the parser never gives one; a shop rule might).
	groups.find((g) => g.color === 'Granite').nozzle = [140, 200];
	const upstream = [upstreamRecord('o-black', 'Overture', 'PLA', 'Matte PLA', 'Black')];
	const additions = [
		{
			path: 'data/additions/overture/matte-pla-lime.json',
			json: { brand: 'Overture', material: 'PLA', product: 'Matte PLA', color: 'Lime' }
		}
	];
	const picked = pickDrafts(groups, additions, upstream, (p) => p.endsWith('matte-pla-plum.json'));
	assert.deepEqual(
		picked.known.map((k) => k.group.color),
		['Black', 'Lime']
	);
	assert.deepEqual(
		picked.notDrafted.map((n) => [n.group.color, n.reason.replace(/\(.*/, '').trim()]),
		[['Plum', 'data/additions/overture/matte-pla-plum.json is already taken']]
	);
	assert.deepEqual(
		picked.drafts.map((d) => d.path),
		[
			'data/additions/overture/matte-pla-nebula-teal.json',
			'data/additions/overture/rock-pla-granite.json'
		]
	);
	// 140 °C is below what an addition may say, so the range is dropped, not changed.
	const rock = picked.drafts[1];
	assert.ok(!('nozzle_temp_c' in rock.json));
	assert.deepEqual(rock.dropped, ['nozzle_temp_c']);
});

test('the same filament twice in one run is drafted once', () => {
	const groups = [
		...compare(SHOP, null, []).added,
		...compare(SHOP, listingOf(SHOP, []), [matte(['Nebula Teal'])]).added,
		...compare(SHOP, listingOf(SHOP, []), [
			product(7, 'Overture Matte PLA Filament 1.75mm 1kg', ['Nebula  Teal'])
		]).added
	];
	const picked = pickDrafts(groups, [], [], () => false);
	assert.equal(picked.drafts.length, 1);
	assert.equal(picked.notDrafted.length, 1);
});

test('a gone filament says where the catalogs list it', () => {
	const [gone] = compare(SHOP, listingOf(SHOP, [matte(['Black'])]), [matte(['White'])]).removed;
	const where = whereListed(
		gone,
		[],
		[upstreamRecord('o-black', 'Overture', 'PLA', 'Matte PLA', 'Black')]
	);
	assert.equal(where.length, 1);
	assert.match(where[0], /o-black/);
});

test('the pull request warns, lists each part, and stays under GitHub’s limit', () => {
	const added = compare(SHOP, listingOf(SHOP, []), [matte(['Nebula Teal'])]).added;
	const picked = pickDrafts(added, [], [], () => false);
	const pr = pullRequest({
		date: '2026-12-21',
		shops: [
			{ brand: 'Overture', ...picked, removed: [], unreadable: [] },
			{
				brand: 'Polymaker',
				firstRun: true,
				drafts: [],
				known: [],
				notDrafted: [],
				removed: [],
				unreadable: []
			},
			{
				brand: 'SUNLU',
				failed: 'page 1 answered HTTP 503',
				drafts: [],
				known: [],
				notDrafted: [],
				removed: [],
				unreadable: []
			}
		]
	});
	assert.equal(pr.title, 'Shop watch 2026-12-21');
	assert.match(pr.body, /Don't merge this until the Check data status passes/);
	assert.match(pr.body, /- \[ \] `data\/additions\/overture\/matte-pla-nebula-teal\.json`/);
	assert.match(pr.body, /Missing: `color_hex`/);
	assert.match(pr.body, /## Listings recorded for the first time\n\nPolymaker\./);
	assert.match(pr.body, /- SUNLU: page 1 answered HTTP 503/);

	const many = Array.from({ length: 3000 }, (_, i) => ({
		group: { product: 'Matte PLA', color: `Color ${i}`, url: 'https://overture3d.com/products/x' },
		reason: 'a long reason that repeats '.repeat(3)
	}));
	const big = pullRequest({
		date: '2026-12-21',
		shops: [
			{ brand: 'Overture', drafts: [], known: [], notDrafted: many, removed: [], unreadable: [] }
		]
	});
	assert.ok(big.body.length <= 60100);
	assert.match(big.body, /cut short/);
	assert.ok(big.full.length > big.body.length);
});

test('review: a diameter stated only in the description does not make a filament new every week', () => {
	const p = product(30, 'Overture Silk PLA Filament 1kg', ['Black'], {
		body: '<p>Diameter: 1.75mm</p>'
	});
	const old = listingOf(SHOP, [p]);
	const r = compare(SHOP, old, [p]);
	assert.deepEqual(r.added, []);
	assert.deepEqual(r.removed, []);
});

test('review: an empty listing from a small shop fails instead of removing everything', () => {
	const old = listingOf(SHOP, [matte(['Black', 'White'])]);
	const r = compare(SHOP, old, []);
	assert.match(r.failed, /lists 0 filament products/);
});

test('review: drafts from earlier in the run are not called known', () => {
	const groups = compare(SHOP, listingOf(SHOP, []), [matte(['Nebula Teal'])]).added;
	const earlier = [
		{
			path: 'data/additions/overture/matte-pla-nebula-teal.json',
			json: { brand: 'Overture', material: 'PLA', product: 'Matte PLA', color: 'Nebula Teal' }
		}
	];
	const picked = pickDrafts(groups, [], [], () => false, earlier);
	assert.deepEqual(picked.known, []);
	assert.equal(picked.notDrafted.length, 1);
});
