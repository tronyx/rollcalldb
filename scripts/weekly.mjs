// The weekly check: lists corrections whose upstream value has changed since
// they were filed, and additions that the Open Filament Database or
// SpoolmanDB now have.
//
//   node scripts/weekly.mjs [--issue] [--ofd <file|url>] [--spoolmandb <file|url>]
//
// Without --issue it prints the report as Markdown. With --issue it also
// keeps one open issue titled "Weekly check" (label "weekly") in step with it,
// using the gh command and its GH_TOKEN: the issue is opened or updated when
// the report has items, and closed with a comment when it has none.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { staleDetails } from './lib/corrections.mjs';
import { sameAsUpstream, upstreamLines } from './lib/duplicates.mjs';
import { jsonFilesUnder, kindOf } from './lib/files.mjs';
import { ofdKeys, recordLine } from './lib/keys.mjs';
import { loadUpstream } from './lib/upstream.mjs';

export const ISSUE_TITLE = 'Weekly check';
export const ISSUE_LABEL = 'weekly';

const SOURCE_LABEL = { ofd: 'Open Filament Database', spoolmandb: 'SpoolmanDB' };
const text = (v) => (typeof v === 'string' ? v : '');
const code = (v) => `\`${JSON.stringify(v).replace(/`/g, "'")}\``;

/**
 * The report as Markdown, and how many items it lists.
 * @param {{ corrections: { path: string, json: any }[], additions: { path: string, json: any }[],
 *   upstream: import('./lib/upstream.mjs').UpstreamRecord[] }} input
 * @returns {{ items: number, markdown: string }}
 */
export function buildWeeklyReport({ corrections, additions, upstream }) {
	const stale = [];
	for (const { path, json } of corrections) {
		const details = staleDetails(json, upstream, additions);
		if (details.length > 0) stale.push({ path, json, details });
	}

	const nowUpstream = [];
	const lineOf = upstreamLines(upstream);
	for (const { path, json } of additions) {
		if (!json || typeof json !== 'object') continue;
		const keys = ofdKeys(
			text(json.brand),
			text(json.material),
			text(json.product),
			text(json.color)
		);
		// Another product line in the same color is a filament of its own.
		const line = recordLine('rollcall', text(json.brand), text(json.material), text(json.product));
		const matches = upstream.filter(
			(r) => r.keys.some((k) => keys.includes(k)) && sameAsUpstream(line, lineOf.get(r))
		);
		if (matches.length > 0) nowUpstream.push({ path, matches });
	}

	const lines = ['## Stale corrections', ''];
	if (stale.length === 0) lines.push('None.');
	else {
		lines.push(
			'Upstream has changed these fields since the correction was filed. Rollcall still applies the correction. Check it, then update or remove the file.',
			''
		);
		for (const { path, json, details } of stale) {
			const target = text(json.upstream_id);
			lines.push(`- \`${path}\` (\`${target}\`)`);
			for (const d of details) {
				lines.push(
					d.gone
						? `  - \`${d.field}\`: the record is no longer there`
						: `  - \`${d.field}\`: seen ${code(d.seen)}, now ${code(d.current)}`
				);
			}
		}
	}

	lines.push('', '## Additions now upstream', '');
	if (nowUpstream.length === 0) lines.push('None.');
	else {
		lines.push(
			"Upstream now has these filaments. Rollcall shows upstream's entry, and the addition only fills the gaps it leaves. Send any values upstream lacks to upstream, then remove the addition.",
			''
		);
		for (const { path, matches } of nowUpstream) {
			lines.push(`- \`${path}\``);
			for (const r of matches) {
				const names = [r.brand, r.product, r.color].filter(Boolean).join(' / ');
				lines.push(`  - ${SOURCE_LABEL[r.source] ?? r.source} \`${r.id}\`: ${names}`);
			}
		}
	}

	const items = stale.length + nowUpstream.length;
	return { items, markdown: `${lines.join('\n')}\n` };
}

/** Reads every addition and correction under data/ that parses. */
export function loadData(dir = 'data') {
	const corrections = [];
	const additions = [];
	if (!existsSync(dir)) return { corrections, additions };
	for (const file of jsonFilesUnder(dir).sort()) {
		const kind = kindOf(file);
		if (kind !== 'addition' && kind !== 'correction') continue;
		const path = file.replace(/\\/g, '/');
		try {
			(kind === 'addition' ? additions : corrections).push({
				path,
				json: JSON.parse(readFileSync(file, 'utf8'))
			});
		} catch {
			// Reported by validate.mjs.
		}
	}
	return { corrections, additions };
}

// The GitHub part. Everything above is pure; this runs gh.

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });

/** Keeps the "Weekly check" issue in step with the report. */
export function syncIssue({ items, markdown }, run = gh) {
	const found = JSON.parse(
		run(
			'issue',
			'list',
			'--state',
			'open',
			'--label',
			ISSUE_LABEL,
			'--search',
			`"${ISSUE_TITLE}" in:title`,
			'--json',
			'number,title',
			'--limit',
			'100'
		)
	).find((i) => i.title === ISSUE_TITLE);

	if (items === 0) {
		if (found) {
			run(
				'issue',
				'close',
				String(found.number),
				'--comment',
				'Nothing to check this week: no stale corrections and no additions now upstream.'
			);
			console.log(`Closed issue #${found.number}.`);
		} else console.log('Nothing to report, and no open issue.');
		return;
	}
	if (found) {
		run('issue', 'edit', String(found.number), '--body', markdown);
		console.log(`Updated issue #${found.number}.`);
		return;
	}
	// A new repository has no such label yet.
	const labels = JSON.parse(run('label', 'list', '--search', ISSUE_LABEL, '--json', 'name'));
	if (!labels.some((l) => l.name === ISSUE_LABEL)) {
		run(
			'label',
			'create',
			ISSUE_LABEL,
			'--color',
			'FBCA04',
			'--description',
			'The weekly check of corrections and additions'
		);
	}
	const url = run(
		'issue',
		'create',
		'--title',
		ISSUE_TITLE,
		'--label',
		ISSUE_LABEL,
		'--body',
		markdown
	);
	console.log(`Opened ${url.trim()}`);
}

async function main(argv) {
	const options = { issue: false, ofd: undefined, spoolmandb: undefined };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--issue') options.issue = true;
		else if (argv[i] === '--ofd' || argv[i] === '--spoolmandb') {
			if (argv[i + 1] === undefined) {
				console.error(`${argv[i]} needs a file path or an https address`);
				process.exit(2);
			}
			options[argv[i].slice(2)] = argv[++i];
		} else {
			console.error(`Unknown argument: ${argv[i]}`);
			process.exit(2);
		}
	}
	let upstream;
	try {
		upstream = await loadUpstream({ ofd: options.ofd, spoolmandb: options.spoolmandb });
	} catch (err) {
		console.error(`Could not load the upstream catalogs: ${err.message}`);
		process.exit(2);
	}
	const report = buildWeeklyReport({ ...loadData(), upstream });
	console.log(report.markdown);
	if (options.issue) syncIssue(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main(process.argv.slice(2));
}
