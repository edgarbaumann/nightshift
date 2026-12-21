import { UNKNOWN } from './format.js';
import {
  ASK_CALL_HREF, ASK_CALL_LABEL, ASK_DOCS_HREF, ASK_DOCS_LABEL, ASK_INTRO,
  NO_EVENTS, NO_FAILURES, NO_GAPS, NO_RESTARTS, NO_TASKS, SUCCESS_HINT, copyNotices, prepareReport, statements,
} from './prepare.js';
import type { PreparedEvent, PreparedReport, ReportOptions, Row, TimelineInput } from './prepare.js';
import type { ReportSummary } from './types.js';

function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
}

/** Character references display as text without opening Markdown constructs or autolinks. */
function prose(text: string): string {
  return oneLine(text).trim()
    .replace(/[&<>\\`*_{}[\]()#!|~@]|:(?=\/\/)|(?<=www)\.|^[-+=]|(?<=^\d{1,9})\./gi,
      (char) => `&#${char.charCodeAt(0)};`);
}

/** A code span's delimiter must be longer than any run of backticks in its contents. */
function code(text: string): string {
  const value = oneLine(text);
  let length = 1;
  for (const [run] of value.matchAll(/`+/g)) length = Math.max(length, run.length + 1);
  const fence = '`'.repeat(length);
  const pad = /^[` ]|[` ]$/.test(value) ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

function evidenceLink(href: string): string {
  // Protect link delimiters, escapes, entities and image openers, not ordinary punctuation.
  const destination = href.replaceAll('&', '&amp;').replaceAll('\\', '\\\\')
    .replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('![', '&#33;[');
  return `[evidence](${destination})`;
}

function renderEvent(event: PreparedEvent, index: number): string {
  const parts = [`ID: ${prose(event.displayId)}`, `**${event.outcome}**`, ...event.details.map(prose)];
  const lead = event.restart ? 'Process restart · ' : '';
  if (event.evidence) parts.push(event.evidence.href ? evidenceLink(event.evidence.href) : code(event.evidence.text));
  if (event.revision) parts.push(`commit ${code(event.revision)}`);
  return `### Event ${index + 1}\n\n${lead}${parts.join('; ')}`;
}

/** A separator is not an event: it has no heading and no number. Its text is generated from numbers only. */
function renderEvents(events: PreparedEvent[], separators: Map<number, string>): string {
  const blocks = events.flatMap((event, index) => {
    const block = renderEvent(event, index);
    const quiet = separators.get(index);
    return quiet === undefined ? [block] : [`*${quiet}*`, block];
  });
  return blocks.join('\n\n');
}

function timelineBody(report: PreparedReport): string {
  const { events, unreadable } = report;
  let body: string;
  if (events === null) body = UNKNOWN;
  else if (events.length === 0) body = NO_EVENTS;
  else body = renderEvents(events, report.separators);
  return unreadable ? `${unreadable}\n\n${body}` : body;
}

function list(items: string[] | null, empty: string): string {
  if (items === null) return UNKNOWN;
  return items.map((item) => `- ${item}`).join('\n') || empty;
}

function askBody({ ask }: PreparedReport): string[] {
  const links = [`[${ASK_DOCS_LABEL}](${ASK_DOCS_HREF})`];
  if (ask.callPage) links.push(`[${ASK_CALL_LABEL}](${ASK_CALL_HREF})`);
  return [ASK_INTRO, code(ask.command), links.join(' · ')];
}

/** Values are formatted numbers/times or already escaped statements. */
function rows(values: Row[]): string {
  return values.map(([label, value]) => `- ${label}: ${value}`).join('\n');
}

export function renderReportMarkdown(summary: ReportSummary, timeline?: TimelineInput, options?: ReportOptions): string {
  const report = prepareReport(summary, timeline, copyNotices(options), options?.callPage === true);
  // Numbered headings have predictable GitHub fragments even for duplicate or hostile event IDs.
  const text = statements(summary, report.overview, prose, (id) => {
    const label = `event ${prose(id)}`;
    const index = report.first.get(id);
    return index === undefined ? label : `[${label}](#event-${index + 1})`;
  });
  const blocks = ['# Nightshift morning report', `Shift: ${prose(report.shift)} · ${report.badge}`, report.headline];
  if (report.notices.length) blocks.push('## Report input', list(report.notices.map(prose), ''));
  blocks.push(
    '## Next action', text.next,
    '## Shift', rows(report.times),
    '## Results', rows(report.categories), SUCCESS_HINT, rows(report.activity),
    '## Tasks', list(text.tasks, NO_TASKS),
    '## Recovery', ...(report.drillNote ? [report.drillNote] : []), list(text.recovery, NO_RESTARTS),
    '## Failures', list(text.failures, NO_FAILURES),
    '## Gaps', list(text.gaps, NO_GAPS),
    '## Tirion activity', rows(text.tirion),
    '## Timeline', timelineBody(report),
    '## Cost', rows(report.cost),
    '## Ask this run', ...askBody(report),
  );
  return `${blocks.join('\n\n')}\n`;
}
