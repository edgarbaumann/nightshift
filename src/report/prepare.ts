import { UNKNOWN, formatCount, formatDuration, formatStep, formatTimestamp, formatUsd } from './format.js';
import type { ReportAction, ReportEvent, ReportSummary } from './types.js';
import type { ParsedEvents } from './parse.js';

export type TimelineInput = ParsedEvents;
export interface ReportOptions {
  notices?: unknown[];
}

export type Row = [label: string, value: string];
export const SUCCESS_HINT = 'Only “Confirmed fixed” counts as a maintenance success.';
export const NO_FAILURES = 'No failures recorded.';
export const NO_GAPS = 'No gaps recorded.';
export const NO_EVENTS = 'No events recorded.';

const KIND_BADGES: Record<ReportSummary['kind'], string> = {
  night: 'Night run',
  drill: 'Crash drill (test, not a night-run crash)',
};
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

function label(labels: Record<string, string>, key: unknown, fallback: string): string {
  return typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key] : fallback;
}

function textOrUnknown(value: unknown): string {
  return typeof value === 'string' && value !== '' ? value : UNKNOWN;
}

function normalizedShiftId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Keep partial logs intact unless there is evidence of more than one shift. */
function selectEvents(shiftId: string, events: ReportEvent[], notices: string[]): ReportEvent[] | null {
  const summaryId = normalizedShiftId(shiftId);
  const shifts = new Set(events.map((event) => normalizedShiftId(event.shift_id)));
  shifts.add(summaryId);
  shifts.delete('');
  if (shifts.size <= 1) return events;

  // Once sources conflict, an unidentified entry cannot safely supply evidence either.
  if (summaryId === '') {
    notices.push(`Excluded ${events.length} events: multiple shifts and no summary shift ID.`);
    return null;
  }
  const matching = events.filter((event) => normalizedShiftId(event.shift_id) === summaryId);
  const excluded = events.length - matching.length;
  notices.push(`Excluded ${excluded} ${excluded === 1 ? 'event' : 'events'} without a matching shift ID.`);
  return matching.length === 0 ? null : matching;
}

function unreadableLinesNotice(count: number | undefined): string {
  if (count === undefined || !Number.isSafeInteger(count) || count <= 0) return '';
  return `${count} event ${count === 1 ? 'line' : 'lines'} could not be read.`;
}

function evidence(value: unknown) {
  if (typeof value !== 'string' || value === '') return null;
  try {
    const url = new URL(value);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
      return { text: value, href: url.href };
    }
  } catch {
    // Repo-relative paths are literal text, not links.
  }
  return { text: value, href: null };
}

function prepareEvent(event: ReportEvent) {
  const step = formatStep(event.step, typeof event.step_name === 'string' ? event.step_name : null);
  const previous = event.previous_omega_run_id;
  const details = [formatTimestamp(event.timestamp), `task ${textOrUnknown(event.task_id)}`];
  if (step !== null) details.push(step);
  details.push(`attempt ${textOrUnknown(event.attempt)}`);
  if (event.process_change === true) {
    details.push('Process restarted');
    if (typeof previous === 'string' && previous !== '') details.push(`previous Omega run ${previous}`);
  }
  return {
    id: event.event_id,
    displayId: textOrUnknown(event.event_id),
    outcome: label(OUTCOME_LABELS, event.outcome, 'Unknown outcome'),
    details,
    evidence: evidence(event.evidence),
    revision: typeof event.revision === 'string' && /^[a-fA-F0-9]{40}$/.test(event.revision) ? event.revision : null,
  };
}

export type PreparedEvent = ReturnType<typeof prepareEvent>;

function entries<T extends object>(list: T[] | null, describe: (entry: T) => string): string[] | null {
  if (!Array.isArray(list)) return null;
  return list.map((entry) => (typeof entry === 'object' && entry !== null ? describe(entry) : UNKNOWN));
}

/** Only the syntax for escaping a statement and linking its evidence varies by renderer. */
export function statements(
  summary: ReportSummary,
  escape: (text: string) => string,
  reference: (id: string) => string,
) {
  function describe(text: unknown, id: unknown): string {
    const title = escape(textOrUnknown(text));
    return typeof id === 'string' && id !== '' ? `${title} (${reference(id)})` : title;
  }
  function action(value: ReportAction | null): string {
    return describe(formatTimestamp(value?.timestamp), value?.event_id);
  }
  const next = summary.next_action;
  const tirion: Row[] = [
    ['First action', action(summary.first_tirion_action)],
    ['Last action', action(summary.last_tirion_action)],
  ];
  return {
    next: describe(next?.text, next?.event_id),
    failures: entries(summary.failures, (f) => describe(f.summary, f.event_id)),
    gaps: entries(summary.gaps, (g) => describe(`${formatTimestamp(g.from)} to ${formatTimestamp(g.to)}`, g.event_id)),
    tirion,
  };
}

export function copyNotices(options?: ReportOptions): string[] {
  return Array.isArray(options?.notices) ? Array.from(options.notices, String) : [];
}

/** Filter before resolving references, collecting warnings in the writer's or renderer's own list. */
export function prepareReport(summary: ReportSummary, timeline: TimelineInput | undefined, notices: string[]) {
  const input = Array.isArray(timeline?.events) ? timeline : null;
  const selected = input && selectEvents(summary.shift_id, input.events, notices);
  const events = selected?.map(prepareEvent) ?? null;
  const first = new Map<string, number>();
  events?.forEach(({ id }, index) => {
    if (!first.has(id)) first.set(id, index);
  });
  const times: Row[] = [
    ['Started', formatTimestamp(summary.started_at)],
    ['Ended', formatTimestamp(summary.ended_at)],
    ['Duration', formatDuration(summary.duration_ms)],
  ];
  const categories: Row[] = [
    ['Proposed', formatCount(summary.proposed)],
    ['Verified', formatCount(summary.verified)],
    ['Merged', formatCount(summary.merged)],
    ['Confirmed fixed', formatCount(summary.confirmed_fixed)],
  ];
  const activity: Row[] = [
    ['Attempts', formatCount(summary.attempts)],
    ['Checks', formatCount(summary.checks)],
    ['Restarts', formatCount(summary.restarts)],
    ['Interventions', formatCount(summary.interventions)],
  ];
  const cost: Row[] = [
    ['Spent', formatUsd(summary.cost_usd?.spent)],
    ['Reserved open', formatUsd(summary.cost_usd?.reserved_open)],
    ['Budget', formatUsd(summary.cost_usd?.budget)],
  ];
  return {
    shift: textOrUnknown(summary.shift_id),
    badge: label(KIND_BADGES, summary.kind, 'Kind unknown'),
    times, categories, activity, cost, notices, events, first,
    unreadable: unreadableLinesNotice(input?.unreadable),
  };
}

export type PreparedReport = ReturnType<typeof prepareReport>;
