import {
  UNKNOWN,
  escapeHtml,
  formatCount,
  formatDuration,
  formatStep,
  formatTimestamp,
  formatUsd,
} from './format.js';
import type { ReportAction, ReportEvent, ReportSummary } from './types.js';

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
.badge { display: inline-block; margin: 0 0 1.25rem; padding: 0.25rem 0.75rem; border: 2px solid var(--accent); border-radius: 0.25rem; font-weight: 600; }
.hint { color: var(--muted); margin: 0.5rem 0; }
ul, ol { padding-left: 1.25rem; margin: 0; }
li { margin: 0 0 0.5rem; overflow-wrap: anywhere; }
li:target { outline: 3px solid var(--accent); outline-offset: 2px; }
code { font-family: ui-monospace, monospace; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: 10rem 1fr; gap: 0.25rem 1rem; margin: 0; }
dt { color: var(--muted); }
dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
@media (max-width: 30rem) { dl { grid-template-columns: 1fr; } dd { margin-bottom: 0.5rem; } }
`;

/** A label and a plain-text value; both are escaped when rendered. */
type Row = [label: string, value: string];

/** Events and the number of unreadable lines, as returned by `parseEvents`. */
export interface TimelineInput {
  events: ReportEvent[];
  unreadable: number;
}

function hasShiftId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** Keep partial logs intact unless there is evidence of more than one shift. */
function selectEvents(shiftId: string, events: ReportEvent[], notices: string[]): ReportEvent[] | null {
  const shifts = new Set(events.map((event) => event.shift_id).filter(hasShiftId));
  const identified = hasShiftId(shiftId);
  if (identified) shifts.add(shiftId);
  if (shifts.size <= 1) return events;

  // Once sources conflict, an unidentified entry cannot safely supply evidence either.
  if (!identified) {
    notices.push(`Excluded ${events.length} events: multiple shifts and no summary shift ID.`);
    return null;
  }
  const matching = events.filter((event) => event.shift_id === shiftId);
  const excluded = events.length - matching.length;
  notices.push(`Excluded ${excluded} ${excluded === 1 ? 'event' : 'events'} without a matching shift ID.`);
  return matching.length === 0 ? null : matching;
}

/** Renders "event <id>" as trusted HTML: a link when the event is on the page, else plain text. */
type EventRef = (eventId: string) => string;

/** An id that is safe in an HTML attribute and a URL fragment. */
function eventAnchor(eventId: string): string {
  return `event-${eventId.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
}

/** Element ids of the timeline items (one per event, in order) and the first item per event id. */
interface Anchors {
  ids: string[];
  first: Map<unknown, string>;
}

/** Sanitized ids can collide, and event ids can repeat; every item still gets its own id. */
function assignAnchors(events: ReportEvent[]): Anchors {
  const used = new Set<string>();
  const first = new Map<unknown, string>();
  const ids = events.map((event, index) => {
    const base = eventAnchor(String(event.event_id));
    let id = base;
    let suffix = index;
    while (used.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(id);
    if (!first.has(event.event_id)) first.set(event.event_id, id);
    return id;
  });
  return { ids, first };
}

function createEventRef(anchors: Anchors): EventRef {
  return (eventId) => {
    const label = `event ${escapeHtml(String(eventId))}`;
    const anchor = anchors.first.get(eventId);
    return anchor === undefined ? label : `<a href="#${anchor}">${label}</a>`;
  };
}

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

/** The value if it is an object, else null; the summary is read at runtime and may hold anything. */
function asObject<T extends object>(value: T | null | undefined): T | null {
  return typeof value === 'object' && value !== null ? value : null;
}

/**
 * Points a statement to its evidence; returns trusted HTML.
 * Missing text reads "unknown"; without a usable event id only the text is shown.
 */
function withEvidence(text: unknown, eventId: unknown, ref: EventRef): string {
  const label = escapeHtml(textOrUnknown(text));
  return typeof eventId === 'string' && eventId !== '' ? `${label} (${ref(eventId)})` : label;
}

/** Returns trusted HTML. */
function describeAction(value: ReportAction | null | undefined, ref: EventRef): string {
  const action = asObject(value);
  return action ? withEvidence(formatTimestamp(action.timestamp), action.event_id, ref) : UNKNOWN;
}

/** Renders rows whose values are trusted HTML. */
function renderDlHtml(rows: Row[]): string {
  const items = rows.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`);
  return `<dl>\n${items.join('\n')}\n</dl>`;
}

function renderDl(rows: Row[]): string {
  return renderDlHtml(rows.map(([label, value]) => [label, escapeHtml(value)]));
}

/** Renders trusted-HTML items; a null list is "unknown", an empty one shows `emptyText`. */
function renderList(items: string[] | null, emptyText: string): string {
  if (items === null) return `<p>${UNKNOWN}</p>`;
  if (items.length === 0) return `<p>${emptyText}</p>`;
  const entries = items.map((item) => `<li>${item}</li>`);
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
<p class="shift-id">${escapeHtml(textOrUnknown(summary.shift_id))}</p>
<p class="badge">${kindBadge(summary.kind)}</p>
<h2 id="shift-heading">Shift</h2>
${times}
</section>`;
}

/** Options for `renderReportHtml`. */
export interface ReportOptions {
  /** Short plain-text notes about missing or unreadable input files; shown below the header. */
  notices?: string[];
}

/** The "Report input" block; nothing is rendered without notices. */
function renderNotices(notices: string[]): string[] {
  if (notices.length === 0) return [];
  const items = notices.map((notice) => `<li>${escapeHtml(String(notice))}</li>`);
  return [
    `<section aria-labelledby="report-input" role="status">\n<h2 id="report-input">Report input</h2>\n<ul>\n${items.join('\n')}\n</ul>\n</section>`,
  ];
}

function renderNextAction(summary: ReportSummary, ref: EventRef): string {
  const next = asObject(summary.next_action);
  const text = next ? withEvidence(next.text, next.event_id, ref) : UNKNOWN;
  return renderSection('next-action', 'Next action', `<p>${text}</p>`);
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

/** Describes each list entry; an entry that is not an object is "unknown". A missing list is null. */
function describeEntries<T extends object>(list: T[] | null | undefined, describe: (entry: T) => string): string[] | null {
  return toArray(list)?.map((entry) => (asObject(entry) ? describe(entry) : UNKNOWN)) ?? null;
}

function renderFailures(summary: ReportSummary, ref: EventRef): string {
  const items = describeEntries(summary.failures, (f) => withEvidence(f.summary, f.event_id, ref));
  return renderSection('failures', 'Failures', renderList(items, 'No failures recorded.'));
}

function renderGaps(summary: ReportSummary, ref: EventRef): string {
  const items = describeEntries(summary.gaps, (gap) =>
    withEvidence(`${formatTimestamp(gap.from)} to ${formatTimestamp(gap.to)}`, gap.event_id, ref),
  );
  return renderSection('gaps', 'Gaps', renderList(items, 'No gaps recorded.'));
}

function renderTirionActivity(summary: ReportSummary, ref: EventRef): string {
  const rows = renderDlHtml([
    ['First action', describeAction(summary.first_tirion_action, ref)],
    ['Last action', describeAction(summary.last_tirion_action, ref)],
  ]);
  return renderSection('tirion-activity', 'Tirion activity', rows);
}

const OUTCOME_LABELS: Record<string, string> = {
  started: 'Started',
  finished: 'Finished',
  reused: 'Reused (already done)',
  blocked: 'Blocked',
  failed: 'Failed',
  accept: 'Accepted',
  retry: 'Retry',
  reject: 'Rejected',
  needs_human: 'Needs a human',
  unknown: 'Unknown',
};
const UNKNOWN_OUTCOME_LABEL = 'Unknown outcome';

/** Events are read at runtime, so `outcome` may hold any value; only own keys count. */
function outcomeLabel(outcome: unknown): string {
  return typeof outcome === 'string' && Object.hasOwn(OUTCOME_LABELS, outcome)
    ? OUTCOME_LABELS[outcome]
    : UNKNOWN_OUTCOME_LABEL;
}

/** A non-empty string, else "unknown". */
function textOrUnknown(value: unknown): string {
  return typeof value === 'string' && value !== '' ? value : UNKNOWN;
}

function isHttpUrl(text: string): boolean {
  try {
    const { protocol } = new URL(text);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Only http(s) URLs become links; any other text is shown as code. Returns trusted HTML or null. */
function renderEvidence(evidence: unknown): string | null {
  if (typeof evidence !== 'string' || evidence === '') return null;
  const text = escapeHtml(evidence);
  return isHttpUrl(evidence)
    ? `<a href="${text}" rel="noopener noreferrer">evidence</a>`
    : `<code>${text}</code>`;
}

/** The visible pieces of one timeline item, as trusted HTML. */
function eventParts(event: ReportEvent): string[] {
  const step = formatStep(event.step, event.step_name);
  const previous = event.previous_omega_run_id;
  const evidence = renderEvidence(event.evidence);
  const parts = [
    `<strong>${outcomeLabel(event.outcome)}</strong>`,
    escapeHtml(formatTimestamp(event.timestamp)),
    `task ${escapeHtml(textOrUnknown(event.task_id))}`,
  ];
  if (step !== null) parts.push(escapeHtml(step));
  parts.push(`attempt ${escapeHtml(textOrUnknown(event.attempt))}`);
  if (event.process_change === true) {
    parts.push('Process restarted');
    if (typeof previous === 'string' && previous !== '') {
      parts.push(`previous Omega run ${escapeHtml(previous)}`);
    }
  }
  if (evidence !== null) parts.push(evidence);
  return parts;
}

function renderEventItem(event: ReportEvent, id: string): string {
  return `<li id="${id}">${eventParts(event).join('; ')}</li>`;
}

/** Says how many event lines were skipped; nothing for zero or an invalid count. */
function renderUnreadableNotice(count: number): string {
  if (!(count > 0)) return '';
  return `<p>${count} event ${count === 1 ? 'line' : 'lines'} could not be read.</p>\n`;
}

function renderTimeline(events: ReportEvent[] | null, unreadable: number, anchors: Anchors): string {
  const notice = renderUnreadableNotice(unreadable);
  if (events === null) return renderSection('timeline', 'Timeline', `<p>${UNKNOWN}</p>${notice}`);
  const list =
    events.length === 0
      ? '<p>No events recorded.</p>'
      : `<ol>\n${events.map((event, index) => renderEventItem(event, anchors.ids[index])).join('\n')}\n</ol>`;
  return renderSection('timeline', 'Timeline', `${notice}${list}`);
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

/**
 * Renders the summary as one self-contained HTML document.
 * `timeline` holds the parsed events; without it the timeline is "unknown".
 * `options.notices` are shown in a status block right below the header.
 */
export function renderReportHtml(
  summary: ReportSummary,
  timeline?: TimelineInput,
  options?: ReportOptions,
): string {
  const notices = Array.isArray(options?.notices) ? [...options.notices] : [];
  return renderWithNotices(summary, timeline, notices);
}

/** The writer collects input warnings in the same list that the page displays. */
export function renderWithNotices(summary: ReportSummary, timeline: TimelineInput | undefined, notices: string[]): string {
  const input = toArray(timeline?.events);
  const events = input === null ? null : selectEvents(summary.shift_id, input, notices);
  const unreadable = input === null ? 0 : Number(timeline?.unreadable);
  const anchors = assignAnchors(events ?? []);
  const ref = createEventRef(anchors);
  const sections = [
    renderHeader(summary),
    ...renderNotices(notices),
    renderNextAction(summary, ref),
    renderResults(summary),
    renderFailures(summary, ref),
    renderGaps(summary, ref),
    renderTirionActivity(summary, ref),
    renderTimeline(events, unreadable, anchors),
    renderCost(summary),
  ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Nightshift report ${escapeHtml(textOrUnknown(summary.shift_id))}</title>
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
