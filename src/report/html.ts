import { UNKNOWN, escapeHtml } from './format.js';
import {
  ASK_CALL_HREF, ASK_CALL_LABEL, ASK_DOCS_HREF, ASK_DOCS_LABEL, ASK_INTRO,
  NO_EVENTS, NO_FAILURES, NO_GAPS, NO_RESTARTS, NO_TASKS, SUCCESS_HINT, copyNotices, prepareReport, statements,
} from './prepare.js';
import type { PreparedEvent, PreparedReport, ReportOptions, Row, TimelineInput } from './prepare.js';
import type { ReportSummary } from './types.js';

export type { ReportOptions, TimelineInput } from './prepare.js';

const CSS = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1a1a1a; --muted: #4d4d4d; --line: #c8c8c8; --accent: #0b57d0; --restart-bg: #eef3fd; --code-bg: #f3f4f6;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #121212; --fg: #eeeeee; --muted: #b3b3b3; --line: #444444; --accent: #8ab4f8; --restart-bg: #1e2a3d; --code-bg: #1e1e1e; }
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
.restart { border-left: 4px solid var(--accent); padding-left: 0.5rem; background: var(--restart-bg); }
.quiet { list-style: none; margin-left: -1.25rem; padding: 0.25rem 0.5rem; border: 1px dashed var(--line); color: var(--muted); }
li:target { outline: 3px solid var(--accent); outline-offset: 2px; }
code { font-family: ui-monospace, monospace; overflow-wrap: anywhere; }
pre { margin: 0.5rem 0; padding: 0.5rem 0.75rem; background: var(--code-bg); border: 1px solid var(--line); border-radius: 0.25rem; overflow-x: auto; white-space: pre; }
pre code { white-space: pre; overflow-wrap: normal; }
dl { display: grid; grid-template-columns: 10rem 1fr; gap: 0.25rem 1rem; margin: 0; }
dt { color: var(--muted); }
dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
@media (max-width: 30rem) { dl { grid-template-columns: 1fr; } dd { margin-bottom: 0.5rem; } }
`;

/** Sanitized ids can collide, and event ids can repeat; every item still gets its own id. */
function assignAnchors(events: PreparedEvent[]): string[] {
  const used = new Set<string>();
  return events.map((event, index) => {
    const base = `event-${String(event.id).replace(/[^A-Za-z0-9_.-]/g, '_')}`;
    let id = base;
    let suffix = index;
    while (used.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(id);
    return id;
  });
}

/** Renders rows whose values are trusted HTML. */
function renderDlHtml(rows: Row[]): string {
  const items = rows.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`);
  return `<dl>\n${items.join('\n')}\n</dl>`;
}

function renderDl(rows: Row[]): string {
  return renderDlHtml(rows.map(([label, value]) => [label, escapeHtml(value)]));
}

function renderList(items: string[] | null, emptyText: string): string {
  if (items === null) return `<p>${UNKNOWN}</p>`;
  if (items.length === 0) return `<p>${emptyText}</p>`;
  const entries = items.map((item) => `<li>${item}</li>`);
  return `<ul>\n${entries.join('\n')}\n</ul>`;
}

function renderSection(id: string, title: string, body: string): string {
  return `<section aria-labelledby="${id}">\n<h2 id="${id}">${title}</h2>\n${body}\n</section>`;
}

function renderHeader(report: PreparedReport): string {
  return `<section aria-labelledby="report-title">
<h1 id="report-title">Nightshift morning report</h1>
<p class="shift-id">${escapeHtml(report.shift)}</p>
<p>${report.headline}</p>
<p class="badge">${report.badge}</p>
<h2 id="shift-heading">Shift</h2>
${renderDl(report.times)}
</section>`;
}

function renderNotices(notices: string[]): string[] {
  if (notices.length === 0) return [];
  const items = notices.map(escapeHtml);
  return [
    `<section aria-labelledby="report-input" role="status">\n<h2 id="report-input">Report input</h2>\n${renderList(items, '')}\n</section>`,
  ];
}

/** The explicit value keeps numbering at the event position even when separators sit in the list. */
function renderEventItem(event: PreparedEvent, id: string, position: number): string {
  const parts = [`ID: ${escapeHtml(event.displayId)}`, `<strong>${event.outcome}</strong>`, ...event.details.map(escapeHtml)];
  if (event.evidence) {
    const { href, text } = event.evidence;
    parts.push(href
      ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">evidence</a>`
      : `<code>${escapeHtml(text)}</code>`);
  }
  if (event.revision) parts.push(`commit <code>${event.revision}</code>`);
  if (event.restart) {
    return `<li id="${id}" value="${position}" class="restart"><span aria-hidden="true">↻</span> Process restart · ${parts.join('; ')}</li>`;
  }
  return `<li id="${id}" value="${position}">${parts.join('; ')}</li>`;
}

/** A separator is not an event: no ID, no anchor. */
function renderQuiet(text: string): string {
  return `<li class="quiet">${escapeHtml(text)}</li>`;
}

function renderEventItems(events: PreparedEvent[], separators: Map<number, string>, anchors: string[]): string[] {
  return events.flatMap((event, index) => {
    const item = renderEventItem(event, anchors[index], index + 1);
    const quiet = separators.get(index);
    return quiet === undefined ? [item] : [renderQuiet(quiet), item];
  });
}

function renderTimeline(report: PreparedReport, anchors: string[]): string {
  const { events, unreadable } = report;
  const notice = unreadable ? `<p>${unreadable}</p>\n` : '';
  if (events === null) return renderSection('timeline', 'Timeline', `${notice}<p>${UNKNOWN}</p>`);
  const list = events.length === 0
    ? `<p>${NO_EVENTS}</p>`
    : `<ol>\n${renderEventItems(events, report.separators, anchors).join('\n')}\n</ol>`;
  return renderSection('timeline', 'Timeline', `${notice}${list}`);
}

function renderAsk({ ask }: PreparedReport): string {
  const links = [`<p><a href="${ASK_DOCS_HREF}">${ASK_DOCS_LABEL}</a></p>`];
  if (ask.callPage) links.push(`<p><a href="${ASK_CALL_HREF}">${ASK_CALL_LABEL}</a></p>`);
  const body = [`<p>${ASK_INTRO}</p>`, `<pre><code>${escapeHtml(ask.command)}</code></pre>`, ...links];
  return renderSection('ask', 'Ask this run', body.join('\n'));
}

export function renderReportHtml(summary: ReportSummary, timeline?: TimelineInput, options?: ReportOptions): string {
  return renderWithNotices(summary, timeline, copyNotices(options), options?.callPage === true);
}

/** The writer collects input warnings in the same list that the page displays. */
export function renderWithNotices(
  summary: ReportSummary,
  timeline: TimelineInput | undefined,
  notices: string[],
  callPage = false,
): string {
  const report = prepareReport(summary, timeline, notices, callPage);
  const anchors = assignAnchors(report.events ?? []);
  const text = statements(summary, report.overview, escapeHtml, (id) => {
    const label = `event ${escapeHtml(id)}`;
    const index = report.first.get(id);
    return index === undefined ? label : `<a href="#${anchors[index]}">${label}</a>`;
  });
  const results = [renderDl(report.categories), `<p class="hint">${SUCCESS_HINT}</p>`, renderDl(report.activity)];
  const drillNote = report.drillNote ? `<p>${report.drillNote}</p>\n` : '';
  const sections = [
    renderHeader(report),
    ...renderNotices(notices),
    renderSection('next-action', 'Next action', `<p>${text.next}</p>`),
    renderSection('results', 'Results', results.join('\n')),
    renderSection('tasks', 'Tasks', renderList(text.tasks, NO_TASKS)),
    renderSection('recovery', 'Recovery', drillNote + renderList(text.recovery, NO_RESTARTS)),
    renderSection('failures', 'Failures', renderList(text.failures, NO_FAILURES)),
    renderSection('gaps', 'Gaps', renderList(text.gaps, NO_GAPS)),
    renderSection('tirion-activity', 'Tirion activity', renderDlHtml(text.tirion)),
    renderTimeline(report, anchors),
    renderSection('cost', 'Cost', renderDl(report.cost)),
    renderAsk(report),
  ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Nightshift report ${escapeHtml(report.shift)}</title>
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
