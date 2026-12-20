import {
  UNKNOWN,
  escapeHtml,
  formatCount,
  formatDuration,
  formatTimestamp,
  formatUsd,
} from './format.js';
import type { ReportAction, ReportSummary } from './types.js';

const CSS = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1a1a1a; --muted: #4d4d4d; --line: #c8c8c8; --accent: #0b57d0;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #121212; --fg: #eeeeee; --muted: #b3b3b3; --line: #444444; --accent: #8ab4f8; }
}
body { background: var(--bg); color: var(--fg); font: 1rem/1.5 system-ui, sans-serif; margin: 0; }
main { max-width: 40rem; margin: 0 auto; padding: 1rem; overflow-wrap: break-word; }
section { border-top: 1px solid var(--line); padding: 1rem 0; }
section:first-child { border-top: 0; }
h1 { font-size: 1.75rem; line-height: 1.25; margin: 0 0 0.5rem; }
h2 { font-size: 1.25rem; margin: 0 0 0.5rem; }
a { color: var(--accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.shift-id { font-family: ui-monospace, monospace; margin: 0 0 0.75rem; word-break: break-all; overflow-wrap: anywhere; }
.badge { display: inline-block; margin: 0; padding: 0.25rem 0.75rem; border: 2px solid var(--accent); border-radius: 0.25rem; font-weight: 600; }
.hint { color: var(--muted); margin: 0.5rem 0; }
ul { padding-left: 1.25rem; margin: 0; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; margin: 0; }
dt { color: var(--muted); }
dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
@media (max-width: 30rem) { dl { grid-template-columns: 1fr; } dd { margin-bottom: 0.5rem; } }
`;

/** A label and a plain-text value; both are escaped when rendered. */
type Row = [label: string, value: string];

const KIND_BADGES: Record<ReportSummary['kind'], string> = {
  night: 'Night run',
  drill: 'Crash drill (test, not a night-run crash)',
};
const UNKNOWN_KIND_BADGE = 'Kind unknown';

/** The summary is read at runtime, so `kind` may hold any value; only own keys count. */
function kindBadge(kind: string | null | undefined): string {
  return typeof kind === 'string' && Object.hasOwn(KIND_BADGES, kind)
    ? KIND_BADGES[kind as ReportSummary['kind']]
    : UNKNOWN_KIND_BADGE;
}

/** Points a statement to its evidence. */
function withEvidence(text: string, eventId: string): string {
  return `${text} (event ${eventId})`;
}

function describeAction(action: ReportAction | null | undefined): string {
  return action ? withEvidence(formatTimestamp(action.timestamp), action.event_id) : UNKNOWN;
}

function renderDl(rows: Row[]): string {
  const items = rows.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`);
  return `<dl>\n${items.join('\n')}\n</dl>`;
}

/** Renders plain-text items; a null list is "unknown", an empty one shows `emptyText`. */
function renderList(items: string[] | null, emptyText: string): string {
  if (items === null) return `<p>${UNKNOWN}</p>`;
  if (items.length === 0) return `<p>${emptyText}</p>`;
  const entries = items.map((item) => `<li>${escapeHtml(item)}</li>`);
  return `<ul>\n${entries.join('\n')}\n</ul>`;
}

/** Renders a <section> labelled by its <h2>; `body` is trusted HTML. */
function renderSection(id: string, title: string, body: string): string {
  return `<section aria-labelledby="${id}">\n<h2 id="${id}">${title}</h2>\n${body}\n</section>`;
}

function renderHeader(summary: ReportSummary): string {
  const times = renderDl([
    ['Started', formatTimestamp(summary.started_at)],
    ['Ended', formatTimestamp(summary.ended_at)],
    ['Duration', formatDuration(summary.duration_ms)],
  ]);
  return `<section aria-labelledby="report-title">
<h1 id="report-title">Nightshift morning report</h1>
<p class="shift-id">${escapeHtml(summary.shift_id)}</p>
<p class="badge">${kindBadge(summary.kind)}</p>
<h2 id="shift-heading">Shift</h2>
${times}
</section>`;
}

function renderNextAction(summary: ReportSummary): string {
  const next = summary.next_action;
  const text = next ? withEvidence(next.text, next.event_id) : UNKNOWN;
  return renderSection('next-action', 'Next action', `<p>${escapeHtml(text)}</p>`);
}

function renderResults(summary: ReportSummary): string {
  const categories = renderDl([
    ['Proposed', formatCount(summary.proposed)],
    ['Verified', formatCount(summary.verified)],
    ['Merged', formatCount(summary.merged)],
    ['Confirmed fixed', formatCount(summary.confirmed_fixed)],
  ]);
  const hint = '<p class="hint">Only “Confirmed fixed” counts as a maintenance success.</p>';
  const activity = renderDl([
    ['Attempts', formatCount(summary.attempts)],
    ['Checks', formatCount(summary.checks)],
    ['Restarts', formatCount(summary.restarts)],
    ['Interventions', formatCount(summary.interventions)],
  ]);
  return renderSection('results', 'Results', `${categories}\n${hint}\n${activity}`);
}

/** The summary is read at runtime, so a list may be null or missing; that means unknown. */
function toArray<T>(value: T[] | null | undefined): T[] | null {
  return Array.isArray(value) ? value : null;
}

function renderFailures(summary: ReportSummary): string {
  const items = toArray(summary.failures)?.map((f) => withEvidence(f.summary, f.event_id)) ?? null;
  return renderSection('failures', 'Failures', renderList(items, 'No failures recorded.'));
}

function renderGaps(summary: ReportSummary): string {
  const items =
    toArray(summary.gaps)?.map((gap) =>
      withEvidence(`${formatTimestamp(gap.from)} to ${formatTimestamp(gap.to)}`, gap.event_id),
    ) ?? null;
  return renderSection('gaps', 'Gaps', renderList(items, 'No gaps recorded.'));
}

function renderTirionActivity(summary: ReportSummary): string {
  const rows = renderDl([
    ['First action', describeAction(summary.first_tirion_action)],
    ['Last action', describeAction(summary.last_tirion_action)],
  ]);
  return renderSection('tirion-activity', 'Tirion activity', rows);
}

function renderCost(summary: ReportSummary): string {
  const cost = summary.cost_usd;
  const rows = renderDl([
    ['Spent', formatUsd(cost?.spent)],
    ['Reserved open', formatUsd(cost?.reserved_open)],
    ['Budget', formatUsd(cost?.budget)],
  ]);
  return renderSection('cost', 'Cost', rows);
}

/** Renders the summary as one self-contained HTML document. */
export function renderReportHtml(summary: ReportSummary): string {
  const sections = [
    renderHeader(summary),
    renderNextAction(summary),
    renderResults(summary),
    renderFailures(summary),
    renderGaps(summary),
    renderTirionActivity(summary),
    renderCost(summary),
  ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Nightshift report ${escapeHtml(summary.shift_id)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
${sections.join('\n')}
</main>
</body>
</html>
`;
}
