import {
  UNKNOWN, formatCount, formatDuration, formatInstant, formatStep, formatTimestamp, formatUsd, parseTimestamp,
} from './format.js';
import type { ReportEvent, ReportSummary } from './types.js';
import type { ParsedEvents } from './parse.js';

export type TimelineInput = ParsedEvents;
export interface ReportOptions {
  notices?: unknown[];
}

export type Row = [label: string, value: string];
export const SUCCESS_HINT = 'Only “Confirmed fixed” counts as a maintenance success.';
export const NO_TASKS = 'No tasks recorded.';
export const NO_RESTARTS = 'No process restarts recorded.';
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

export function isOutcome(value: string): boolean {
  return Object.hasOwn(OUTCOME_LABELS, value);
}

export function isRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[a-fA-F0-9]{40}$/.test(value);
}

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
  const step = formatStep(event.step, event.step_name);
  const previous = event.previous_omega_run_id;
  const timestamp = formatTimestamp(event.timestamp);
  // Keep the missing-ID group distinct from a real task whose name is "unknown".
  const taskId = typeof event.task_id === 'string' ? event.task_id : '';
  const task = taskId || '(no task ID)';
  const details = [timestamp, `task ${task}`];
  if (step !== null) details.push(step);
  details.push(`attempt ${textOrUnknown(event.attempt)}`);
  const restart = event.process_change === true
    ? { previous: textOrUnknown(previous), current: textOrUnknown(event.omega_run_id) }
    : null;
  if (restart) {
    details.push('Process restarted');
    if (typeof previous === 'string' && previous !== '') details.push(`previous Omega run ${previous}`);
  }
  return {
    id: event.event_id,
    displayId: textOrUnknown(event.event_id),
    taskId, task, timestamp, step, restart,
    isGate: event.step === 6,
    outcomeKey: event.outcome,
    outcome: label(OUTCOME_LABELS, event.outcome, 'Unknown outcome'),
    details,
    evidence: evidence(event.evidence),
    revision: isRevision(event.revision) ? event.revision : null,
  };
}

export type PreparedEvent = ReturnType<typeof prepareEvent>;

interface Restart {
  id: string;
  text: string;
  reused: number;
}

interface TaskProgress {
  latest: PreparedEvent;
  lastStep?: PreparedEvent;
  gate: string;
  revision: string;
  restart?: Restart;
}

function recordProgress(tasks: Map<string, TaskProgress>, event: PreparedEvent): TaskProgress {
  let task = tasks.get(event.taskId);
  if (!task) {
    task = { latest: event, gate: UNKNOWN, revision: UNKNOWN };
    tasks.set(event.taskId, task);
  }
  task.latest = event;
  if (event.step !== null && event.step !== UNKNOWN) task.lastStep = event;
  if (event.isGate) task.gate = event.outcome;
  if (event.revision) task.revision = event.revision;
  return task;
}

function summarizeEvents(events: PreparedEvent[]) {
  const tasks = new Map<string, TaskProgress>();
  const restarts: Restart[] = [];
  let before = UNKNOWN;
  for (const event of events) {
    const task = recordProgress(tasks, event);
    if (event.restart) {
      const text = [
        event.timestamp, `task ${event.task}`, event.step ?? UNKNOWN,
        `previous Omega run: ${event.restart.previous}`, `new Omega run: ${event.restart.current}`,
        `last event before restart: ${before}`,
      ].join('; ');
      // Switch windows first: reuse on this event belongs to the new restart.
      task.restart = { id: event.id, text, reused: 0 };
      restarts.push(task.restart);
    }
    if (task.restart && event.outcomeKey === 'reused') task.restart.reused++;
    before = event.timestamp;
  }

  let needsHuman = 0;
  const taskEntries = [];
  for (const { latest, lastStep, gate, revision } of tasks.values()) {
    if (latest.outcomeKey === 'blocked' || latest.outcomeKey === 'needs_human') needsHuman++;
    const parts = [
      `Task ${latest.task}`, lastStep?.step ?? UNKNOWN, (lastStep ?? latest).outcome,
      `gate: ${gate}`, `revision: ${revision}`,
    ];
    if (lastStep && latest !== lastStep) parts.push(`now: ${latest.outcome}`);
    taskEntries.push({ id: latest.id, text: parts.join('; ') });
  }
  return {
    needsHuman,
    tasks: taskEntries,
    recovery: restarts.map(({ id, text, reused }) => ({
      id,
      text: `${text}; reused after restart: ${reused}`,
    })),
  };
}

function entries<T extends object>(list: T[] | null, describe: (entry: T) => string): string[] | null {
  if (!Array.isArray(list)) return null;
  return list.map((entry) => (typeof entry === 'object' && entry !== null ? describe(entry) : UNKNOWN));
}

/** Only the syntax for escaping a statement and linking its evidence varies by renderer. */
export function statements(
  summary: ReportSummary,
  overview: PreparedReport['overview'],
  escape: (text: string) => string,
  reference: (id: string) => string,
) {
  function describe(text: unknown, id: unknown): string {
    const title = escape(textOrUnknown(text));
    return typeof id === 'string' && id !== '' ? `${title} (${reference(id)})` : title;
  }
  const next = summary.next_action;
  const first = parseTimestamp(summary.first_tirion_action?.timestamp);
  const last = parseTimestamp(summary.last_tirion_action?.timestamp);
  const tirion: Row[] = [
    ['First action', describe(formatInstant(first), summary.first_tirion_action?.event_id)],
    ['Last action', describe(formatInstant(last), summary.last_tirion_action?.event_id)],
    ['Active span (first to last action)', first && last ? formatDuration(last.getTime() - first.getTime()) : UNKNOWN],
  ];
  return {
    next: describe(next?.text, next?.event_id),
    tasks: overview?.tasks.map(({ text, id }) => describe(text, id)) ?? null,
    recovery: overview?.recovery.map(({ text, id }) => describe(text, id)) ?? null,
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
  const overview = events && summarizeEvents(events);
  const fixed = formatCount(summary.confirmed_fixed);
  const headline = [
    `Confirmed fixed: ${fixed}`,
    `Failures: ${formatCount(Array.isArray(summary.failures) ? summary.failures.length : null)}`,
    `Process restarts: ${formatCount(overview?.recovery.length)}`,
    `Needs a human: ${formatCount(overview?.needsHuman)}`,
  ].join(' · ');
  const categories: Row[] = [
    ['Proposed', formatCount(summary.proposed)],
    ['Verified', formatCount(summary.verified)],
    ['Merged', formatCount(summary.merged)],
    ['Confirmed fixed', fixed],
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
    headline, overview,
    drillNote: summary.kind === 'drill' ? 'This is the separate crash drill, not a night-run crash.' : null,
    badge: label(KIND_BADGES, summary.kind, 'Kind unknown'),
    times, categories, activity, cost, notices, events, first,
    unreadable: unreadableLinesNotice(input?.unreadable),
  };
}

export type PreparedReport = ReturnType<typeof prepareReport>;
