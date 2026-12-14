import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import * as prettier from 'prettier';
import { jsonFilesUnder } from '../scripts/lib/files.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'scripts', 'seed-from-rollcall.mjs');
const fixture = (name) => join(root, 'test', 'fixtures', name);
const sample = JSON.parse(readFileSync(fixture('rollcall-filaments.json'), 'utf8'));
const upstreamArgs = [
	'--ofd',
	fixture('ofd-all.json'),
	'--spoolmandb',
	fixture('spoolmandb-filaments.json')
];
const tempDir = () => mkdtempSync(join(tmpdir(), 'rollcalldb-seed-'));

function run(input, dataDir, ...extra) {
	return spawnSync(
		process.execPath,
		[script, input, '--data', dataDir, ...upstreamArgs, ...extra],
		{
			encoding: 'utf8'
		}
	);
}

/** Every file under dir as { "additions/x/y.json": text }. */
function filesIn(dir) {
	if (!existsSync(dir)) return {};
	const out = {};
	for (const f of jsonFilesUnder(dir)) {
		out[relative(dir, f).replace(/\\/g, '/')] = readFileSync(f, 'utf8');
	}
	return out;
}

// A small zip writer: one entry per file, deflated or stored.
function zip(entries) {
	const parts = [];
	const central = [];
	let offset = 0;
	for (const [name, { data, store }] of Object.entries(entries)) {
		const raw = Buffer.from(data);
		const body = store ? raw : deflateRawSync(raw);
		const nameBytes = Buffer.from(name);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(store ? 0 : 8, 8);
		local.writeUInt32LE(crc32(raw), 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(raw.length, 22);
		local.writeUInt16LE(nameBytes.length, 26);
		parts.push(local, nameBytes, body);
		const c = Buffer.alloc(46);
		c.writeUInt32LE(0x02014b50, 0);
		c.writeUInt16LE(20, 4);
		c.writeUInt16LE(20, 6);
		c.writeUInt16LE(store ? 0 : 8, 10);
		c.writeUInt32LE(crc32(raw), 16);
		c.writeUInt32LE(body.length, 20);
		c.writeUInt32LE(raw.length, 24);
		c.writeUInt16LE(nameBytes.length, 28);
		c.writeUInt32LE(offset, 42);
		central.push(c, nameBytes);
		offset += local.length + nameBytes.length + body.length;
	}
	const cd = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(central.length / 2, 8);
	end.writeUInt16LE(central.length / 2, 10);
	end.writeUInt32LE(cd.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, cd, end]);
}

/** The sample as a backup's tables: raw rows, decimals as text, ids pointing to brands and materials. */
function backupOf(filaments) {
	const brands = new Map();
	const materials = new Map();
	for (const f of filaments) {
		brands.set(f.brand_id, { id: f.brand_id, name: f.brand_name, website: null });
		materials.set(f.material_id, { id: f.material_id, code: f.material_code });
	}
	const dec = (v) => (v === null || v === undefined ? null : String(v));
	const rows = filaments.map((f) => ({
		id: f.id,
		brand_id: f.brand_id,
		material_id: f.material_id,
		product_name: f.product_name ?? null,
		color_name: f.color_name,
		color_hex: f.color_hex ?? null,
		color_hex_secondary: f.color_hex_secondary ?? null,
		extra_color_hexes: f.color_hexes?.length > 2 ? f.color_hexes.slice(2).join(',') : null,
		multi_color: f.multi_color ?? null,
		finish: f.finish ?? null,
		diameter_mm: dec(f.diameter_mm),
		nominal_weight_g: dec(f.nominal_weight_g),
		typical_tare_g: dec(f.typical_tare_g),
		nozzle_temp_min_c: f.nozzle_temp_min_c ?? null,
		nozzle_temp_max_c: f.nozzle_temp_max_c ?? null,
		bed_temp_min_c: f.bed_temp_min_c ?? null,
		bed_temp_max_c: f.bed_temp_max_c ?? null,
		print_speed_min_mm_s: f.print_speed_min_mm_s ?? null,
		print_speed_max_mm_s: f.print_speed_max_mm_s ?? null,
		drying_temp_c: f.drying_temp_c ?? null,
		drying_time_min: f.drying_time_min ?? null,
		density_g_cm3: dec(f.density_g_cm3),
		td_value: dec(f.td_value),
		is_abrasive: f.is_abrasive ?? null,
		reorder_below: f.reorder_below ?? null,
		source_url: f.source_url ?? null,
		image_url: f.image_url ?? null,
		spec_source: f.spec_source ?? 'manual',
		owner_id: '5b1f0a0e-0000-4000-8000-00000000ffff'
	}));
	return {
		format: 'rollcall-backup',
		version: 1,
		created_at: '2026-12-01T00:00:00Z',
		database: 'sqlite',
		tables: {
			brands: [...brands.values()],
			materials: [...materials.values()],
			filaments: rows,
			// Never read, and never published.
			spools: [
				{ id: 's1', filament_id: filaments[0].id, price: '19.99', lot_number: 'LOT-77-SECRET' }
			]
		}
	};
}

const writeBackup = (dir, name = 'rollcall-backup.zip', data = backupOf(sample)) => {
	const file = join(dir, name);
	writeFileSync(
		file,
		zip({
			'manifest.json': { data: '{}' },
			'rollcall.json': { data: JSON.stringify(data) },
			'photos/a.jpg': { data: 'not a photo', store: true }
		})
	);
	return file;
};

const FIRST = 'additions/voxel-works/pla-matte-morandi-green.json';
const SECOND = 'additions/voxel-works/silk-dual-gold-teal-plum.json';

test('the API sample: two sizes fold into one file, the rest is written or skipped', () => {
	const out = tempDir();
	const r = run(fixture('rollcall-filaments.json'), out);
	assert.equal(r.status, 0, r.stderr + r.stdout);
	const files = filesIn(out);
	assert.deepEqual(Object.keys(files).sort(), [FIRST, SECOND]);

	assert.deepEqual(JSON.parse(files[FIRST]), {
		brand: 'Voxel Works',
		material: 'PLA',
		product: 'PLA Matte',
		color: 'Morandi Green',
		color_hex: '#7A8B6F',
		finish: 'matte',
		density_g_cm3: 1.24,
		td_value: 2.1,
		nozzle_temp_c: [190, 220],
		bed_temp_c: [50, 60],
		print_speed_mm_s: [30, 200],
		drying: { temp_c: 50, time_min: 240 },
		abrasive: false,
		sizes: [
			{ weight_g: 250, diameter_mm: 1.75, empty_spool_g: 55 },
			{ weight_g: 1000, diameter_mm: 1.75, empty_spool_g: 150 }
		],
		source_url: 'https://example.com/products/pla-matte'
	});
	// The three colors in order, no one-sided ranges, nothing unknown.
	assert.deepEqual(JSON.parse(files[SECOND]), {
		brand: 'Voxel Works',
		material: 'PLA-SILK',
		product: 'Silk Dual',
		color: 'Gold Teal Plum',
		color_hexes: ['#D4AF37', '#008080', '#800080'],
		multi_color: 'coextruded',
		finish: 'silk',
		density_g_cm3: 1.27,
		sizes: [{ weight_g: 1000, diameter_mm: 1.75, empty_spool_g: 170 }]
	});

	// What was left out is said, one line each, with the reason.
	const lines = r.stdout.split('\n');
	const has = (...words) => lines.some((l) => words.every((w) => l.includes(w)));
	assert.ok(has('skip', 'Prusament', 'Galaxy Black', 'Open Filament Database', 'v-galaxy-black'));
	assert.ok(has('skip', 'Sky Blue', 'weight'));
	assert.ok(has('skip', 'Brick Red', 'diameter'));
	assert.ok(has('conflict', 'Morandi Green', 'density_g_cm3'));
	assert.ok(has('Gold Teal Plum', 'nozzle_temp_c', 'one'));
	assert.ok(has('Gold Teal Plum', 'bed_temp_c', 'one'));
});

test('only schema fields are written, and nothing personal', () => {
	const out = tempDir();
	assert.equal(run(fixture('rollcall-filaments.json'), out).status, 0);
	const schema = JSON.parse(readFileSync(join(root, 'schema', 'addition.schema.json'), 'utf8'));
	const allowedTop = new Set(Object.keys(schema.properties));
	// Of those, the ones the script is meant to fill in.
	const neverSet = ['submitted_by', 'translucent', 'glow', 'discontinued'];
	assert.equal(Object.keys(filesIn(out)).length, 2);
	for (const [name, text] of Object.entries(filesIn(out))) {
		const json = JSON.parse(text);
		for (const key of Object.keys(json)) {
			assert.ok(allowedTop.has(key), `${name}: ${key} is not in the schema`);
			assert.ok(!neverSet.includes(key), `${name}: ${key} should not be set`);
		}
		for (const size of json.sizes) {
			for (const key of Object.keys(size)) {
				assert.ok(['weight_g', 'diameter_mm', 'empty_spool_g'].includes(key), key);
			}
		}
		for (const secret of [
			'Micro Center',
			'LOT-77',
			'21.99',
			'5b1f0a0e',
			'image',
			'reorder',
			'scraped'
		]) {
			assert.ok(!text.includes(secret), `${name} contains ${secret}`);
		}
	}
});

test('the files are formatted like the build: schema key order, Prettier clean', async () => {
	const out = tempDir();
	assert.equal(run(fixture('rollcall-filaments.json'), out).status, 0);
	const config = await prettier.resolveConfig(join(root, 'x.json'));
	for (const [name, text] of Object.entries(filesIn(out))) {
		assert.ok(text.endsWith('}\n') && !text.endsWith('\n\n'), name);
		assert.ok(!text.includes('\r'), name);
		assert.equal(
			await prettier.check(text, { ...config, filepath: join(root, 'x.json') }),
			true,
			name
		);
	}
	const first = Object.keys(JSON.parse(filesIn(out)[FIRST]));
	assert.deepEqual(first.slice(0, 5), ['brand', 'material', 'product', 'color', 'color_hex']);
	assert.equal(first.at(-1), 'source_url');
});

test('--dry-run says what it would write and writes nothing', () => {
	const out = tempDir();
	const r = run(fixture('rollcall-filaments.json'), out, '--dry-run');
	assert.equal(r.status, 0, r.stderr);
	assert.deepEqual(filesIn(out), {});
	assert.match(r.stdout, /would write .*pla-matte-morandi-green\.json/);
	assert.match(r.stdout, /would write .*silk-dual-gold-teal-plum\.json/);
	assert.match(r.stdout, /Galaxy Black/);
});

test('a backup zip gives the same files as the API', () => {
	const api = tempDir();
	assert.equal(run(fixture('rollcall-filaments.json'), api).status, 0);
	const input = tempDir();
	const out = tempDir();
	const r = run(writeBackup(input), out);
	assert.equal(r.status, 0, r.stderr + r.stdout);
	assert.deepEqual(filesIn(out), filesIn(api));
	assert.match(r.stdout, /Galaxy Black.*v-galaxy-black/);
});

test('a backup zip with a stored data file reads too', () => {
	const input = tempDir();
	const file = join(input, 'stored.zip');
	writeFileSync(
		file,
		zip({ 'rollcall.json': { data: JSON.stringify(backupOf(sample)), store: true } })
	);
	const out = tempDir();
	assert.equal(run(file, out).status, 0);
	assert.deepEqual(Object.keys(filesIn(out)).sort(), [FIRST, SECOND]);
});

test('a password-protected backup is refused with what to do instead', () => {
	const input = tempDir();
	const file = join(input, 'rollcall-backup.zip.enc');
	writeFileSync(file, Buffer.concat([Buffer.from('RCBKENC1'), Buffer.alloc(64, 7)]));
	const out = tempDir();
	const r = run(file, out);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr + r.stdout, /protected/i);
	assert.match(r.stderr + r.stdout, /plain backup|GET \/api\/filaments/);
	assert.deepEqual(filesIn(out), {});
});

test('a filament already among the additions is skipped, naming the file', () => {
	const out = tempDir();
	assert.equal(run(fixture('rollcall-filaments.json'), out).status, 0);
	const before = filesIn(out);
	// Same again: both files exist now.
	const again = run(fixture('rollcall-filaments.json'), out);
	assert.equal(again.status, 0, again.stderr);
	assert.deepEqual(filesIn(out), before);
	assert.match(again.stdout, /skip.*Morandi Green.*pla-matte-morandi-green\.json/);

	// One of them only.
	const some = tempDir();
	mkdirSync(join(some, 'additions', 'voxel-works'), { recursive: true });
	writeFileSync(join(some, FIRST), before[FIRST]);
	assert.equal(run(fixture('rollcall-filaments.json'), some).status, 0);
	assert.deepEqual(Object.keys(filesIn(some)).sort(), [FIRST, SECOND]);
});

test('--submitted-by is written only when given', () => {
	const out = tempDir();
	assert.equal(run(fixture('rollcall-filaments.json'), out, '--submitted-by', 'octocat').status, 0);
	assert.equal(Object.keys(filesIn(out)).length, 2);
	for (const text of Object.values(filesIn(out))) {
		assert.equal(JSON.parse(text).submitted_by, 'octocat');
	}
});

test('input that is not Rollcall data is an error', () => {
	const input = tempDir();
	const file = join(input, 'nope.json');
	writeFileSync(file, '{"hello": 1}');
	const out = tempDir();
	const r = run(file, out);
	assert.equal(r.status, 2);
	assert.match(r.stderr, /Rollcall/);
	assert.equal(dirname(file), input);
});

test('source_url is written without its query string and fragment', () => {
	const input = tempDir();
	const file = join(input, 'urls.json');
	const rows = [
		{ ...sample[0], source_url: 'https://example.com/products/pla-matte?ref=abc&utm_source=x#top' },
		{ ...sample[3], source_url: 'http://example.com/p?token=SECRET9' }
	];
	writeFileSync(file, JSON.stringify(rows));
	const out = tempDir();
	const r = run(file, out);
	assert.equal(r.status, 0, r.stderr);
	const files = filesIn(out);
	assert.equal(JSON.parse(files[FIRST]).source_url, 'https://example.com/products/pla-matte');
	assert.equal(JSON.parse(files[SECOND]).source_url, undefined);
	for (const text of Object.values(files))
		assert.ok(!/abc|utm|SECRET9|top/.test(text.replace('products/pla-matte', '')));
	assert.match(r.stdout, /note: .*Morandi Green.*query string/);
	assert.match(r.stdout, /note: .*Gold Teal Plum.*source_url/);
});

test('a zip with ZIP64 markers or cut short is a plain error', () => {
	const input = tempDir();
	const good = writeBackup(input);
	const bytes = readFileSync(good);
	const out = tempDir();
	const cut = join(input, 'cut.zip');
	writeFileSync(cut, bytes.subarray(0, bytes.length - 30));
	assert.equal(run(cut, out).status, 2);
	const z64 = Buffer.from(bytes);
	z64.writeUInt32LE(0xffffffff, z64.length - 22 + 16);
	const f64 = join(input, 'z64.zip');
	writeFileSync(f64, z64);
	const r = run(f64, out);
	assert.equal(r.status, 2);
	assert.match(r.stderr, /ZIP64/);
});
