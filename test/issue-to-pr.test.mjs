import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	COMMENT_MARKER,
	evaluate,
	isNewMaterial,
	knownMaterials,
	problemsMarkdown,
	templateOf
} from '../scripts/issue-to-pr.mjs';
import { valuesSeen } from '../scripts/lib/corrections.mjs';
import { loadUpstream } from '../scripts/lib/upstream.mjs';

const fixturePath = (name) =>
	new URL(`./fixtures/${name}`, import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const upstream = await loadUpstream({
	ofd: fixturePath('ofd-all.json'),
	spoolmandb: fixturePath('spoolmandb-filaments.json')
});
const brands = JSON.parse(readFileSync(fixturePath('data/brands.json'), 'utf8'));

const render = (sections) =>
	sections.map(([label, value]) => `### ${label}\n\n${value ?? '_No response_'}`).join('\n\n') +
	'\n';
const addBody = (change = {}) =>
	render(
		Object.entries({
			Brand: 'Sunlu',
			Material: 'PLA',
			'Product line': 'PLA Matte',
			'Color name': 'Black',
			'Color (hex)': '#1b1b1b',
			Sizes: '1000, 1.75',
			...change
		})
	);
const fixBody = (change = {}) =>
	render(
		Object.entries({
			'Filament id': 'v-galaxy-black',
			'What to change': 'nozzle_temp_c = [200, 230]',
			Reason: 'The maker says so.',
			'Evidence link': 'https://example.com/galaxy',
			...change
		})
	);
const run = (body, labels, extra = {}) =>
	evaluate({
		labels,
		body,
		login: 'octocat',
		upstream,
		additions: [],
		brands,
		...extra
	});

test('the label says which form the issue came from', () => {
	assert.equal(templateOf([{ name: 'addition' }]), 'addition');
	assert.equal(templateOf(['correction', 'bug']), 'correction');
	assert.equal(templateOf(['bug']), null);
	assert.equal(templateOf(['addition', 'correction']), 'both');
});

test('known materials: upstream, Rollcall’s own list and the additions', () => {
	const known = knownMaterials(upstream, [{ path: 'x', json: { material: 'PEEK' } }]);
	assert.equal(isNewMaterial('pla', known), false);
	assert.equal(isNewMaterial('PETG', known), false);
	assert.equal(isNewMaterial('PLA Matte', known), false); // PLA-MATTE ships with Rollcall
	assert.equal(isNewMaterial('PEEK', known), false); // an addition already uses it
	assert.equal(isNewMaterial('PEEK', knownMaterials(upstream, [])), true);
	assert.equal(isNewMaterial('PEKK', known), true);
});

test('a good addition is ok, with its title and submitted_by', () => {
	const r = run(addBody(), ['addition']);
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.equal(r.file, 'data/additions/sunlu/pla-matte-black.json');
	assert.equal(r.title, 'Add Sunlu PLA Matte Black');
	assert.equal(r.json.submitted_by, 'octocat');
	assert.deepEqual(r.labels, []);
});

test('an unknown material adds the new material label', () => {
	const r = run(addBody({ Material: 'PEEK' }), ['addition']);
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.deepEqual(r.labels, ['new material']);
});

test('an addition already upstream is a problem naming the record', () => {
	const r = run(
		addBody({ Brand: 'Prusament', 'Product line': 'PLA', 'Color name': 'Galaxy Black' }),
		['addition']
	);
	assert.equal(r.ok, false);
	assert.match(r.problems.map((p) => p.message).join('\n'), /v-galaxy-black/);
});

test('an addition the same as another addition is a problem', () => {
	const other = {
		path: 'data/additions/sunlu/other.json',
		json: { brand: 'Sunlu', material: 'PLA', product: 'x', color: 'Black', sizes: [] }
	};
	const r = run(addBody({ 'Product line': 'PLA' }), ['addition'], { additions: [other] });
	assert.equal(r.ok, false);
	assert.match(r.problems.map((p) => p.message).join('\n'), /other\.json/);
});

test('form problems stop the run and come back as problems', () => {
	const r = run(addBody({ Sizes: '1kg, 1.75' }), ['addition']);
	assert.equal(r.ok, false);
	assert.match(r.problems[0].message, /line 1/);
});

test('a good correction records the values it replaces', () => {
	const r = run(fixBody(), ['correction']);
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.equal(r.file, 'data/corrections/ofd/v-galaxy-black.json');
	assert.equal(r.title, 'Correct v-galaxy-black');
	assert.deepEqual(r.json.upstream_value_seen, { nozzle_temp_c: [205, 225] });
	assert.equal(r.json.submitted_by, 'octocat');
	assert.deepEqual(r.labels, []);
});

test('valuesSeen reads fields, sizes and missing values', () => {
	const c = {
		source: 'ofd',
		upstream_id: 'v-galaxy-black',
		fields: { 'sizes[1000,1.75].empty_spool_g': 150, td_value: 1, 'drying.temp_c': 55, color: 'X' }
	};
	assert.deepEqual(valuesSeen(c, upstream), {
		'sizes[1000,1.75].empty_spool_g': 193,
		td_value: null,
		'drying.temp_c': 50,
		color: 'Galaxy Black'
	});
	assert.equal(valuesSeen({ ...c, upstream_id: 'nope' }, upstream), undefined);
	assert.equal(valuesSeen({ ...c, source: 'rollcall' }, upstream), undefined);
});

test('a correction to a record that is not there is a problem', () => {
	const r = run(fixBody({ 'Filament id': 'no-such-id' }), ['correction']);
	assert.equal(r.ok, false);
	assert.equal(r.problems[0].field, 'upstream_id');
});

test('a rename gets the identity label, and needs evidence', () => {
	const ok = run(
		fixBody({
			'What to change': null,
			'Correct color name': 'Galaxy Noir',
			'Evidence link': 'https://www.prusa3d.com/galaxy'
		}),
		['correction']
	);
	assert.equal(ok.ok, true, JSON.stringify(ok.problems));
	assert.deepEqual(ok.labels, ['identity']);
	const bad = run(fixBody({ 'What to change': null, 'Correct color name': 'Galaxy Noir' }), [
		'correction'
	]);
	assert.equal(bad.ok, false);
	assert.equal(bad.problems[0].field, 'evidence_url');
});

test('an issue with neither or both labels is a problem, not a crash', () => {
	assert.equal(run(addBody(), ['bug']).ok, false);
	assert.equal(run(addBody(), ['addition', 'correction']).ok, false);
});

test('the comment starts with the marker, names every problem and defuses mentions', () => {
	const md = problemsMarkdown([
		{ path: '(issue)', field: 'Sizes', message: 'line 1 ("@everyone <b>"): bad' },
		{ path: 'data/additions/a/b.json', field: 'color_hex', message: 'is required' }
	]);
	assert.ok(md.startsWith(COMMENT_MARKER));
	assert.match(md, /Sizes/);
	assert.match(md, /color_hex/);
	assert.doesNotMatch(md, /@everyone/);
	assert.doesNotMatch(md, /<b>/);
	assert.match(md, /Edit this issue/);
});

// ---------------------------------------------------------------------------
// The script itself, as the workflow runs it

const script = fileURLToPath(new URL('../scripts/issue-to-pr.mjs', import.meta.url));
const prettierrc = readFileSync(new URL('../.prettierrc', import.meta.url), 'utf8');

function runScript(body, labels = [{ name: 'addition' }]) {
	const dir = mkdtempSync(join(tmpdir(), 'issue-to-pr-'));
	writeFileSync(join(dir, '.prettierrc'), prettierrc);
	const event = join(dir, 'event.json');
	writeFileSync(
		event,
		JSON.stringify({ issue: { number: 7, body, user: { login: 'octocat', id: 583231 }, labels } })
	);
	const output = join(dir, 'output.txt');
	const comment = join(dir, 'comment.md');
	execFileSync(
		process.execPath,
		[
			script,
			'--comment-file',
			comment,
			'--ofd',
			fixturePath('ofd-all.json'),
			'--spoolmandb',
			fixturePath('spoolmandb-filaments.json')
		],
		{ cwd: dir, env: { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output } }
	);
	const outputs = {};
	for (const m of readFileSync(output, 'utf8').matchAll(/^(\w+)<<(\S+)\n([\s\S]*?)\n\2$/gm)) {
		outputs[m[1]] = m[3];
	}
	return { dir, outputs, comment };
}

test('the script writes a formatted file and the outputs the workflow reads', () => {
	const { dir, outputs } = runScript(addBody());
	assert.equal(outputs.ok, 'true');
	assert.equal(outputs.file, 'data/additions/sunlu/pla-matte-black.json');
	assert.equal(outputs.title, 'Add Sunlu PLA Matte Black');
	assert.equal(outputs.number, '7');
	assert.equal(outputs.coauthor, 'octocat <583231+octocat@users.noreply.github.com>');
	const written = readFileSync(join(dir, outputs.file), 'utf8');
	assert.equal(JSON.parse(written).submitted_by, 'octocat');
	assert.ok(written.endsWith('}\n'));
	rmSync(dir, { recursive: true });
});

test('the script writes the comment, and no data file, when there are problems', () => {
	const { dir, outputs, comment } = runScript(addBody({ Sizes: '1kg, 1.75' }));
	assert.equal(outputs.ok, 'false');
	assert.ok(readFileSync(comment, 'utf8').startsWith(COMMENT_MARKER));
	assert.equal(existsSync(join(dir, 'data')), false);
	rmSync(dir, { recursive: true });
});

// ---------------------------------------------------------------------------
// Files that exist already, corrections to additions, titles, comment text

const existingAddition = {
	path: 'data/additions/sunlu/pla-matte-black.json',
	json: {
		brand: 'Sunlu',
		material: 'PLA',
		product: 'PLA Matte',
		color: 'Black',
		color_hex: '#1B1B1B',
		sizes: [{ weight_g: 1000, diameter_mm: 1.75, empty_spool_g: 150 }],
		submitted_by: 'first-author'
	}
};
const sunluBrands = { ...brands, Sunlu: ['sunlu.com'] };
const rc = (change = {}) =>
	fixBody({ 'Filament id': 'rollcall:additions/sunlu/pla-matte-black', ...change });

test('a new addition never replaces a file that is already there', () => {
	const r = run(addBody(), ['addition'], { additions: [existingAddition] });
	assert.equal(r.ok, false);
	assert.match(
		r.problems[0].message,
		/already added as data\/additions\/sunlu\/pla-matte-black\.json/
	);
	// The id as Rollcall shows it.
	assert.match(r.problems[0].message, /rollcall:data\/additions\/sunlu\/pla-matte-black\.json/);
});

test('a correction to an addition that is not there shows what the id looks like', () => {
	const r = run(
		rc({ 'Filament id': 'rollcall:data/additions/sunlu/nothing.json' }),
		['correction'],
		{
			additions: [existingAddition]
		}
	);
	assert.equal(r.ok, false);
	assert.match(r.problems[0].message, /is not an addition in this repository/);
	assert.match(r.problems[0].message, /rollcall:data\/additions\/<brand>\/<file>\.json/);
});

test('a second correction for the same record is a problem', () => {
	const file = 'data/corrections/ofd/v-galaxy-black.json';
	const r = run(fixBody(), ['correction'], { corrections: [{ path: file, json: {} }] });
	assert.equal(r.ok, false);
	assert.match(
		r.problems[0].message,
		new RegExp(`already exists \\(${file.replace(/\./g, '\\.')}\\)`)
	);
});

test('a correction to an addition edits the addition, keeping its submitted_by', () => {
	const r = run(rc(), ['correction'], { additions: [existingAddition] });
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.equal(r.file, existingAddition.path);
	assert.equal(r.oldFile, '');
	assert.deepEqual(r.json.nozzle_temp_c, [200, 230]);
	assert.equal(r.json.submitted_by, 'first-author');
	assert.equal(r.title, 'Correct Sunlu PLA Matte Black');
	assert.deepEqual(r.labels, []);
	assert.equal(existingAddition.json.nozzle_temp_c, undefined); // the input is not changed
});

test('a size field of an addition is changed in the matching size', () => {
	const r = run(rc({ 'What to change': 'sizes[1000,1.75].empty_spool_g = 160' }), ['correction'], {
		additions: [existingAddition]
	});
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.equal(r.json.sizes[0].empty_spool_g, 160);
	const none = run(
		rc({ 'What to change': 'sizes[500,1.75].empty_spool_g = 160' }),
		['correction'],
		{
			additions: [existingAddition]
		}
	);
	assert.equal(none.ok, false);
	assert.match(none.problems[0].message, /no 500 g, 1.75 mm size/);
});

test('a rename of an addition moves its file and is checked for duplicates', () => {
	const rename = {
		'What to change': null,
		'Correct color name': 'Jet Black',
		'Evidence link': 'https://www.sunlu.com/black'
	};
	const r = run(rc(rename), ['correction'], { brands: sunluBrands, additions: [existingAddition] });
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.equal(r.file, 'data/additions/sunlu/pla-matte-jet-black.json');
	assert.equal(r.oldFile, existingAddition.path);
	assert.equal(r.json.color, 'Jet Black');
	assert.deepEqual(r.labels, ['identity']);
	const clash = {
		path: 'data/additions/sunlu/other.json',
		json: { ...existingAddition.json, color: 'Jet Black', product: 'PLA Matte' }
	};
	const taken = run(rc(rename), ['correction'], {
		brands: sunluBrands,
		additions: [existingAddition, clash]
	});
	assert.equal(taken.ok, false);
	const upstreamClash = run(
		rc({
			'What to change': null,
			'Correct brand': 'Prusament',
			'Correct color name': 'Galaxy Black',
			'Correct product line': 'PLA',
			'Evidence link': 'https://www.prusament.com/x'
		}),
		['correction'],
		{ brands: sunluBrands, additions: [existingAddition] }
	);
	assert.equal(upstreamClash.ok, false);
	assert.match(upstreamClash.problems.map((p) => p.message).join('\n'), /v-galaxy-black/);
});

test('a correction to an addition that is not there is a problem', () => {
	const r = run(rc(), ['correction'], { additions: [] });
	assert.equal(r.ok, false);
	assert.equal(r.problems[0].field, 'upstream_id');
});

test('titles have no # or @ and are short', () => {
	const r = run(addBody({ 'Color name': 'Black fixes #42 @octocat' }), ['addition']);
	assert.equal(r.ok, true, JSON.stringify(r.problems));
	assert.doesNotMatch(r.title, /[#@]/);
	assert.equal(r.title, 'Add Sunlu PLA Matte Black fixes 42 octocat');
	const long = run(addBody({ 'Color name': 'x'.repeat(90) }), ['addition']);
	assert.ok(long.title.length <= 100);
});

test('the comment shows no links, images or issue references from the issue', () => {
	const md = problemsMarkdown([
		{
			path: '(issue)',
			field: '[Click](https://evil.example)',
			message: '![pic](https://evil.example/a.png) closes #123 `x`'
		}
	]);
	assert.doesNotMatch(md, /(?<!\\)\[Click\]/);
	assert.doesNotMatch(md, /(?<!\\)!\[/);
	assert.doesNotMatch(md, /(?<!\\)#123/);
	assert.doesNotMatch(md, /\]\(/);
	assert.match(md, /\\\[Click\\\]\\\(/);
});

test('a rename of an addition needs the brand own site or a photo', () => {
	const base = { 'What to change': null, 'Correct color name': 'Jet Black' };
	const opts = { brands: sunluBrands, additions: [existingAddition] };
	const listed = run(
		rc({ ...base, 'Evidence link': 'https://shop.sunlu.com/x' }),
		['correction'],
		opts
	);
	assert.equal(listed.ok, true, JSON.stringify(listed.problems));
	const unlisted = run(
		rc({ ...base, 'Evidence link': 'https://example.com/x' }),
		['correction'],
		opts
	);
	assert.equal(unlisted.ok, false);
	assert.equal(unlisted.problems[0].field, 'evidence_url');
	assert.match(unlisted.problems[0].message, /sunlu\.com/);
	const photo = run(
		rc({
			...base,
			'Evidence link': 'https://example.com/x',
			'Photo of the label or box': '![box](https://github.com/user-attachments/assets/abc-123)'
		}),
		['correction'],
		opts
	);
	assert.equal(photo.ok, true, JSON.stringify(photo.problems));
	// Edits that are not renames need none.
	const plain = run(rc({ 'Evidence link': 'https://example.com/x' }), ['correction'], opts);
	assert.equal(plain.ok, true, JSON.stringify(plain.problems));
});
