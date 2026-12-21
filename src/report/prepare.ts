import {
  MS_PER_MINUTE, UNKNOWN, formatClock, formatCount, formatDuration, formatInstant, formatStep, formatTimestamp, formatUsd,
  isCount, parseTimestamp,
} from './format.js';
import { isRecord } from './parse.js';
import type { ReportEvent, ReportSummary } from './types.js';
import type { ParsedEvents } from './parse.js';

export type TimelineInput = ParsedEvents;
export interface ReportOptions {
  notices?: unknown[];
  /** True when a `morning-call.html` page sits next to the report. Default false. */
  callPage?: boolean;
}

export type Row = [label: string, value: string];
export const SUCCESS_HINT = 'Only “Confirmed fixed” counts as a maintenance success.';
export const NO_TASKS = 'No tasks recorded.';
export const NO_RESTARTS = 'No process restarts recorded.';
export const NO_FAILURES = 'No failures recorded.';
export const NO_GAPS = 'No gaps recorded.';
export const NO_EVENTS = 'No events recorded.';
export const ASK_INTRO = 'Ask Morning Call what happened in this run. Every answer names its evidence.';
export const ASK_DOCS_HREF = '../../docs/morning-call.md';
export const ASK_DOCS_LABEL = 'How Morning Call works';
export const ASK_CALL_HREF = 'morning-call.html';
export const ASK_CALL_LABEL = 'Open Morning Call';

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SHIFT_PLACEHOLDER = '<shift_id>';

/** The serve command; an ID that is not a safe path segment is replaced by the placeholder. */
function askCommand(shiftId: unknown): string {
  const safe = typeof shiftId === 'string' && SAFE_SEGMENT.test(shiftId) && shiftId !== '.' && shiftId !== '..';
  return `node --import tsx scripts/morning-call.ts serve runs/${safe ? shiftId : SHIFT_PLACEHOLDER}`;
}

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
  // The renderers lead a restart entry with "Process restart ·", so no detail repeats it.
  if (restart && typeof previous === 'string' && previous !== '') details.push(`previous Omega run ${previous}`);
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

const QUIET_MIN_MS = 15 * MS_PER_MINUTE;
const WAITING_NOTE = ' · heartbeats recorded in this period (see Waiting)';

/** A stretch without exported events; `between` is true when events bound both ends. */
interface Quiet {
  from: number;
  to: number;
  between: boolean;
}

interface Waiting {
  from: number;
  to: number;
  heartbeats: number;
  idleObservations: number;
  longestSilenceMs: number;
}

/** Only a complete, consistent waiting summary is shown; anything else is unknown. */
function parseWaiting(value: unknown): Waiting | null {
  if (!isRecord(value)) return null;
  const from = parseTimestamp(value.from)?.getTime();
  const to = parseTimestamp(value.to)?.getTime();
  const { heartbeats, idle_observations: idleObservations, longest_silence_ms: longestSilenceMs } = value;
  if (from === undefined || to === undefined || from > to) return null;
  if (!isCount(heartbeats) || !isCount(idleObservations) || !isCount(longestSilenceMs)) return null;
  return { from, to, heartbeats, idleObservations, longestSilenceMs };
}

function formatSilence(ms: number): string {
  return ms < 60 * MS_PER_MINUTE ? `${Math.floor(ms / MS_PER_MINUTE)} min` : formatDuration(ms);
}

function waitingRow(waiting: Waiting | null): string {
  if (waiting === null) return UNKNOWN;
  const window = `${formatClock(new Date(waiting.from))}–${formatClock(new Date(waiting.to))} UTC`;
  return `${window} · ${waiting.heartbeats} heartbeats, ${waiting.idleObservations} idle observations`
    + ` · longest silence ${formatSilence(waiting.longestSilenceMs)}`;
}

function quietRange({ from, to }: Quiet): string {
  return `${formatClock(new Date(from))}–${formatClock(new Date(to))} UTC`;
}

/** Intervals of at least 15 minutes without an exported event, from sorted event times and the summary bounds. */
function quietStretches(times: number[], summary: ReportSummary): Quiet[] {
  const started = parseTimestamp(summary.started_at)?.getTime();
  const ended = parseTimestamp(summary.ended_at)?.getTime();
  const stretches: Quiet[] = [];
  const add = (from: number, to: number, between: boolean) => {
    if (to - from >= QUIET_MIN_MS) stretches.push({ from, to, between });
  };
  if (started !== undefined) add(started, times[0], false);
  for (let i = 1; i < times.length; i++) add(times[i - 1], times[i], true);
  if (ended !== undefined) add(times[times.length - 1], ended, false);
  return stretches;
}

function quietRow(stretches: Quiet[] | null): string {
  if (stretches === null) return UNKNOWN;
  if (stretches.length === 0) return 'None over 15 min';
  const longest = stretches.reduce((best, next) => (next.to - next.from > best.to - best.from ? next : best), stretches[0]!);
  return `${stretches.length} over 15 min · longest ${formatDuration(longest.to - longest.from)} (${quietRange(longest)})`
    + ' · no exported events in between';
}

/** Separator texts keyed by the index of the event they precede. */
function quietSeparators(stamps: (number | null)[], stretches: Quiet[], waiting: Waiting | null) {
  const separators = new Map<number, string>();
  for (const stretch of stretches) {
    if (!stretch.between) continue;
    const inside = waiting !== null && waiting.from <= stretch.from && stretch.to <= waiting.to;
    const text = `${formatDuration(stretch.to - stretch.from)} without exported events (${quietRange(stretch)})`;
    separators.set(stamps.indexOf(stretch.to), inside ? text + WAITING_NOTE : text);
  }
  return separators;
}

function analyzeQuiet(events: ReportEvent[] | null, summary: ReportSummary, waiting: Waiting | null) {
  const stamps = (events ?? []).map((event) => parseTimestamp(event.timestamp)?.getTime() ?? null);
  const times = stamps.filter((stamp): stamp is number => stamp !== null).sort((a, b) => a - b);
  const stretches = times.length === 0 ? null : quietStretches(times, summary);
  const separators = stretches ? quietSeparators(stamps, stretches, waiting) : new Map<number, string>();
  return { row: quietRow(stretches), separators };
}

export function copyNotices(options?: ReportOptions): string[] {
  return Array.isArray(options?.notices) ? Array.from(options.notices, String) : [];
}

/** Filter before resolving references, collecting warnings in the writer's or renderer's own list. */
export function prepareReport(
  summary: ReportSummary,
  timeline: TimelineInput | undefined,
  notices: string[],
  callPage = false,
) {
  const input = Array.isArray(timeline?.events) ? timeline : null;
  const selected = input && selectEvents(summary.shift_id, input.events, notices);
  const events = selected?.map(prepareEvent) ?? null;
  const first = new Map<string, number>();
  events?.forEach(({ id }, index) => {
    if (!first.has(id)) first.set(id, index);
  });
  const waiting = parseWaiting(summary.waiting);
  const quiet = analyzeQuiet(selected ?? null, summary, waiting);
  const times: Row[] = [
    ['Started', formatTimestamp(summary.started_at)],
    ['Ended', formatTimestamp(summary.ended_at)],
    ['Duration', formatDuration(summary.duration_ms)],
    ['Quiet stretches', quiet.row],
    ['Waiting', waitingRow(waiting)],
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
    ask: { command: askCommand(summary.shift_id), callPage },
    times, categories, activity, cost, notices, events, first, separators: quiet.separators,
    unreadable: unreadableLinesNotice(input?.unreadable),
  };
}

export type PreparedReport = ReturnType<typeof prepareReport>;
