// Turns an issue made from one of the two forms into the file for a pull
// request, for .github/workflows/issue-to-pr.yml.
//
//   node scripts/issue-to-pr.mjs [--comment-file <path>] [--ofd <file|url>] [--spoolmandb <file|url>]
//
// It reads the issue from the event file GitHub gives the workflow
// ($GITHUB_EVENT_PATH), never from the command line or the environment: the
// issue text is whatever a stranger typed. It writes the file, runs the same
// checks as CI, and tells the workflow what to do through the step outputs
// ($GITHUB_OUTPUT):
//
//   ok        "true" when the file is written and passed every check
//   template  addition | correction
//   file      the path of the file
//   old_file  the path it moved from (a rename of an addition), or empty
//   title     the title for the pull request
//   labels    labels to add, comma separated: identity, new material
//   number    the issue number
//   login     the issue's author
//   coauthor  "login <id+login@users.noreply.github.com>", for the commit trailer
//
// When something is wrong it writes the comment for the issue to --comment-file
// instead, and writes no data file.

import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as prettier from 'prettier';
import { checkAddition, slugify } from './lib/rules.mjs';
import {
	checkCorrectionAgainst,
	checkEvidence,
	isIdentity,
	valuesSeen
} from './lib/corrections.mjs';
import { findDuplicates } from './lib/duplicates.mjs';
import { checkFile } from './lib/files.mjs';
import { parseIssue } from './lib/form.mjs';
import { SHIPPED, ofdMaterialCode } from './lib/keys.mjs';
import { loadUpstream } from './lib/upstream.mjs';
import { loadData } from './weekly.mjs';

/** @typedef {import('./lib/corrections.mjs').Problem} Problem */

/** Hidden in the comment, so the workflow finds its own comment again. */
export const COMMENT_MARKER = '<!-- rollcalldb:issue-to-pr -->';

const names = (labels) => (labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/** @returns {'addition' | 'correction' | 'both' | null} by the labels the form put on the issue */
export function templateOf(labels) {
	const has = names(labels);
	const add = has.includes('addition');
	const fix = has.includes('correction');
	if (add && fix) return 'both';
	return add ? 'addition' : fix ? 'correction' : null;
}

/** The material codes upstream has, Rollcall ships with, or the additions already use. */
export function knownMaterials(upstream, additions) {
	const known = new Set(SHIPPED);
	for (const r of upstream) known.add(r.material);
	for (const a of additions) {
		if (typeof a.json?.material === 'string') known.add(ofdMaterialCode(a.json.material));
	}
	return known;
}

export const isNewMaterial = (material, known) => !known.has(ofdMaterialCode(material));

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

/** A title for the pull request and commit: no # or @ (a "#42" in a title would close issue 42 on merge). */
const safeTitle = (s) => oneLine(String(s).replace(/[#@]/g, ' ')).slice(0, 100).trim();

const SIZE_KEY = /^sizes\[(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)\]\.([a-z_]+)$/;
const pathKey = (p) =>
	String(p)
		.replace(/\\/g, '/')
		.replace(/^data\//, '')
		.replace(/\.json$/, '');

/** The addition's file with a correction's fields applied: { json, problems }. */
function applyFields(target, fields) {
	const json = structuredClone(target.json);
	const problems = [];
	for (const [key, value] of Object.entries(fields)) {
		const field = `fields[${key}]`;
		const m = SIZE_KEY.exec(key);
		if (m) {
			const size = json.sizes?.find(
				(z) => z.weight_g === Number(m[1]) && z.diameter_mm === Number(m[2])
			);
			if (!size) {
				problems.push({
					path: target.path,
					field,
					message: `${target.path} has no ${m[1]} g, ${m[2]} mm size`
				});
			} else size[m[3]] = value;
		} else if (key.startsWith('drying.')) {
			json.drying = { ...json.drying, [key.slice('drying.'.length)]: value };
		} else json[key] = value;
	}
	return { json, problems };
}

const additionPath = (j) =>
	`data/additions/${slugify(j.brand)}/${slugify(`${j.product} ${j.color}`)}.json`;

/**
 * A correction to one of this repository's own additions: the change is made
 * to that addition's file (moved when a rename changes its path).
 */
function editAddition({ json: correction, upstream, additions, existing, brands }) {
	const fail = (...problems) => ({ ok: false, problems });
	const id = correction.upstream_id;
	const want = pathKey(id.slice('rollcall:'.length));
	const target = existing.find((a) => pathKey(a.path) === want);
	if (!target) {
		return fail({
			path: '(issue)',
			field: 'upstream_id',
			message: `"${id}" is not an addition in this repository; the id looks like rollcall:data/additions/<brand>/<file>.json`
		});
	}
	const { json, problems } = applyFields(target, correction.fields);
	if (problems.length > 0) return fail(...problems);
	const file = additionPath(json);
	problems.push(...checkAddition(json, file));
	const others = existing.filter((a) => a.path !== target.path);
	if (file !== target.path && others.some((a) => a.path === file)) {
		problems.push({ path: file, field: '(path)', message: `${file} is already another addition` });
	}
	if (isIdentity(correction)) {
		problems.push(...checkEvidence(correction, target.json.brand, json.brand, brands, '(issue)'));
	}
	if (problems.length === 0 && isIdentity(correction)) {
		problems.push(
			...findDuplicates([...others, { path: file, json }], upstream).filter((p) => p.path === file)
		);
	}
	if (problems.length > 0) return fail(...problems);
	const found = [];
	if (isIdentity(correction)) found.push('identity');
	if (isNewMaterial(json.material, knownMaterials(upstream, others))) found.push('new material');
	return {
		ok: true,
		template: 'correction',
		file,
		oldFile: file === target.path ? '' : target.path,
		json,
		title: safeTitle(`Correct ${target.json.brand} ${target.json.product} ${target.json.color}`),
		labels: found
	};
}

/**
 * Everything about one issue, with no files or network: parses the form,
 * adds the author, and runs the checks against upstream and the additions.
 * @param {{ labels: any[], body: string, login: string, upstream: any[] | null,
 *   upstreamError?: string, additions: { path: string, json: any }[],
 *   corrections?: { path: string, json: any }[],
 *   brands: Record<string, string[]> }} input
 * @returns {{ ok: true, template: string, file: string, oldFile?: string, json: any, title: string, labels: string[] }
 *   | { ok: false, problems: Problem[] }}
 */
export function evaluate({
	labels,
	body,
	login,
	upstream,
	upstreamError,
	additions,
	corrections = [],
	brands
}) {
	const fail = (...problems) => ({ ok: false, problems });
	const template = templateOf(labels);
	if (template === null || template === 'both') {
		return fail({
			path: '(issue)',
			field: '(labels)',
			message:
				template === 'both'
					? 'has both the addition and the correction label; an issue is one or the other'
					: 'has neither the addition nor the correction label'
		});
	}

	const parsed = parseIssue(body, template);
	if (parsed.problems) return fail(...parsed.problems);
	if (!upstream) {
		return fail({
			path: '(upstream)',
			field: '(catalogs)',
			message: `could not load the Open Filament Database and SpoolmanDB to check against (${upstreamError ?? 'unknown error'}). This is not a problem with your submission. Edit this issue, or change nothing and save it, to check again.`
		});
	}

	if (template === 'correction' && parsed.json.source === 'rollcall') {
		return editAddition({ json: parsed.json, upstream, additions, existing: additions, brands });
	}

	const { file } = parsed;
	// A file already on develop is never replaced by a new submission.
	if (template === 'addition' && additions.some((a) => a.path === file)) {
		return fail({
			path: file,
			field: '(path)',
			message: `was already added as ${file}. To change it, use Correct a filament with the id rollcall:${file}`
		});
	}
	if (template === 'correction' && corrections.some((c) => c.path === file)) {
		return fail({
			path: file,
			field: '(path)',
			message: `a correction for ${parsed.json.upstream_id} already exists (${file}); ask about it in that file's pull request or issue`
		});
	}

	const json = { ...parsed.json };
	if (template === 'correction') {
		const seen = valuesSeen(json, upstream);
		if (seen) json.upstream_value_seen = seen;
	}
	json.submitted_by = login;

	const problems = [];
	if (template === 'addition') {
		problems.push(
			...findDuplicates([...additions, { path: file, json }], upstream).filter(
				(p) => p.path === file
			)
		);
	} else {
		problems.push(...checkCorrectionAgainst(json, upstream, additions, brands, file));
	}
	if (problems.length > 0) return fail(...problems);

	const found = [];
	let title;
	if (template === 'addition') {
		title = `Add ${json.brand} ${json.product} ${json.color}`;
		if (isNewMaterial(json.material, knownMaterials(upstream, additions)))
			found.push('new material');
	} else {
		title = `Correct ${json.upstream_id}`;
		if (isIdentity(json)) found.push('identity');
	}
	return { ok: true, template, file, oldFile: '', json, title: safeTitle(title), labels: found };
}

/** The comment for the issue: the marker, then what to fix. */
export function problemsMarkdown(problems) {
	// Text from the issue is quoted back, so no links, images, #123 references,
	// mentions or HTML.
	const safe = (s) =>
		String(s)
			.replace(/[\\[\]()!#`]/g, (c) => `\\${c}`)
			.replace(/@/g, '@\u200b')
			.replace(/</g, '&lt;');
	const lines = [
		COMMENT_MARKER,
		"Thanks for sending this in! Rollcall's checks found something to fix first:",
		''
	];
	for (const p of problems) {
		const where = p.path && !p.path.startsWith('(') ? ` in \`${p.path.replace(/`/g, "'")}\`` : '';
		lines.push(`- **${safe(p.field)}**${where}: ${safe(p.message)}`);
	}
	lines.push(
		'',
		'Edit this issue to fix it. The checks run again when you save, and this comment is updated.'
	);
	return `${lines.join('\n')}\n`;
}

/** The file as it is kept: the repository's Prettier settings. */
async function formatJson(json, file) {
	const config = (await prettier.resolveConfig(file)) ?? {};
	return prettier.format(JSON.stringify(json, null, 2), { ...config, filepath: file });
}

function setOutput(name, value) {
	const path = process.env.GITHUB_OUTPUT;
	const text = String(value);
	if (!path) {
		console.log(`${name}=${text}`);
		return;
	}
	// A delimiter nobody could have typed, so a value can't add outputs.
	const eof = `ghadelimiter_${randomBytes(12).toString('hex')}`;
	appendFileSync(path, `${name}<<${eof}\n${text}\n${eof}\n`);
}

async function main(argv) {
	const options = { commentFile: undefined, ofd: undefined, spoolmandb: undefined };
	for (let i = 0; i < argv.length; i++) {
		if (['--comment-file', '--ofd', '--spoolmandb'].includes(argv[i])) {
			if (argv[i + 1] === undefined) {
				console.error(`${argv[i]} needs a value`);
				process.exit(2);
			}
			const key = argv[i] === '--comment-file' ? 'commentFile' : argv[i].slice(2);
			options[key] = argv[++i];
		} else {
			console.error(`Unknown argument: ${argv[i]}`);
			process.exit(2);
		}
	}
	if (!process.env.GITHUB_EVENT_PATH) {
		console.error('GITHUB_EVENT_PATH is not set: this runs in a workflow for an issue.');
		process.exit(2);
	}
	const { issue } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
	const login = issue.user.login;

	let upstream = null;
	let upstreamError;
	try {
		upstream = await loadUpstream({ ofd: options.ofd, spoolmandb: options.spoolmandb });
	} catch (err) {
		upstreamError = err.message;
	}
	let brands = {};
	if (existsSync('data/brands.json')) {
		try {
			brands = JSON.parse(readFileSync('data/brands.json', 'utf8'));
		} catch {
			// Reported by validate.mjs.
		}
	}

	setOutput('number', issue.number);
	setOutput('login', login);
	setOutput('coauthor', `${login} <${issue.user.id}+${login}@users.noreply.github.com>`);

	const data = loadData();
	let result = evaluate({
		labels: issue.labels,
		body: issue.body ?? '',
		login,
		upstream,
		upstreamError,
		additions: data.additions,
		corrections: data.corrections,
		brands
	});

	if (result.ok) {
		// An edit of an existing file: keep what was there, to put back if the
		// file as written fails.
		const before = existsSync(result.file) ? readFileSync(result.file, 'utf8') : null;
		mkdirSync(dirname(result.file), { recursive: true });
		writeFileSync(result.file, await formatJson(result.json, result.file));
		// The file as written, with the same checks CI will run.
		const problems = checkFile(result.file);
		if (problems.length > 0) {
			if (before === null) rmSync(result.file);
			else writeFileSync(result.file, before);
			result = { ok: false, problems };
		} else if (result.oldFile) {
			rmSync(result.oldFile);
		}
	}

	setOutput('ok', result.ok);
	if (result.ok) {
		setOutput('template', result.template);
		setOutput('file', result.file);
		setOutput('old_file', result.oldFile ?? '');
		setOutput('title', result.title);
		setOutput('labels', result.labels.join(','));
		console.log(`Wrote ${result.file}`);
	} else {
		const markdown = problemsMarkdown(result.problems);
		if (options.commentFile) writeFileSync(options.commentFile, markdown);
		console.log(markdown);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main(process.argv.slice(2));
}
