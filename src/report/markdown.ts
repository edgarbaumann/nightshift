import { UNKNOWN } from './format.js';
import { NO_EVENTS, NO_FAILURES, NO_GAPS, SUCCESS_HINT, copyNotices, prepareReport, statements } from './prepare.js';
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

function evidenceLink(url: URL): string {
  // URL serialization handles controls and spaces; also protect Markdown delimiters and entities.
  const href = url.href.replace(/[!()`\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replaceAll('&', '&amp;');
  return `[evidence](${href})`;
}

function renderEvent(event: PreparedEvent, index: number): string {
  const id = typeof event.id === 'string' && event.id !== '' ? prose(event.id) : UNKNOWN;
  const parts = [`ID: ${id}`, `**${event.outcome}**`, ...event.details.map(prose)];
  if (event.evidence) parts.push(event.evidence.url ? evidenceLink(event.evidence.url) : code(event.evidence.text));
  if (event.revision) parts.push(`commit ${code(event.revision)}`);
  return `### Event ${index + 1}\n\n${parts.join('; ')}`;
}

function timelineBody({ events, unreadable }: PreparedReport): string {
  const body = events === null ? UNKNOWN : events.map(renderEvent).join('\n\n') || NO_EVENTS;
  return unreadable ? `${unreadable}\n\n${body}` : body;
}

function list(items: string[] | null, empty: string): string {
  if (items === null) return UNKNOWN;
  return items.map((item) => `- ${item}`).join('\n') || empty;
}

/** Values are formatted numbers/times or already escaped statements. */
function rows(values: Row[]): string {
  return values.map(([label, value]) => `- ${label}: ${value}`).join('\n');
}

export function renderReportMarkdown(summary: ReportSummary, timeline?: TimelineInput, options?: ReportOptions): string {
  const report = prepareReport(summary, timeline, copyNotices(options));
  // Numbered headings have predictable GitHub fragments even for duplicate or hostile event IDs.
  const text = statements(summary, prose, (id) => {
    const label = `event ${prose(id)}`;
    const index = report.first.get(id);
    return index === undefined ? label : `[${label}](#event-${index + 1})`;
  });
  const blocks = ['# Nightshift morning report', `Shift: ${prose(report.shift)} · ${report.badge}`];
  if (report.notices.length) blocks.push('## Report input', list(report.notices.map(prose), ''));
  blocks.push(
    '## Next action', text.next,
    '## Shift', rows(report.times),
    '## Results', rows(report.categories), SUCCESS_HINT, rows(report.activity),
    '## Failures', list(text.failures, NO_FAILURES),
    '## Gaps', list(text.gaps, NO_GAPS),
    '## Tirion activity', rows(text.tirion),
    '## Timeline', timelineBody(report),
    '## Cost', rows(report.cost),
  );
  return `${blocks.join('\n\n')}\n`;
}
