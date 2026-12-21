import { steps } from '../state.js';
import { isCount, MS_PER_MINUTE, parseTimestamp } from './format.js';
import { eventLines, isRecord } from './parse.js';
import { isOutcome, isRevision } from './prepare.js';
import type { ReportSummary } from './types.js';
import { isDirectory, loadEventsText, loadSummary } from './write.js';

const COUNTS = [
  'duration_ms', 'interventions', 'attempts', 'checks', 'restarts', 'proposed', 'verified', 'merged', 'confirmed_fixed',
] as const;
const ACTIONS = ['first_tirion_action', 'last_tirion_action'] as const;
const REQUIRED = ['event_id', 'timestamp', 'shift_id', 'task_id', 'outcome'] as const;
type EventData = Record<string, unknown>;
type ReportProblem = (message: string) => void;

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function timestamp(field: string, value: unknown, report: ReportProblem): Date | null {
  const instant = parseTimestamp(value);
  if (!instant) report(`${field} is not a valid ISO timestamp with a time zone.`);
  return instant;
}

function checkTimes(summary: ReportSummary, report: ReportProblem) {
  const start = timestamp('started_at', summary.started_at, report);
  const end = summary.ended_at == null ? null : timestamp('ended_at', summary.ended_at, report);
  if (!start || !end) return;
  const elapsed = end.getTime() - start.getTime();
  if (elapsed < 0) report('ended_at is before started_at.');
  if (isCount(summary.duration_ms) && Math.abs(summary.duration_ms - elapsed) > MS_PER_MINUTE) {
    report('duration_ms differs from the timestamps by more than one minute.');
  }
}

function checkAmounts(summary: ReportSummary, report: ReportProblem) {
  for (const field of COUNTS) {
    if (summary[field] != null && !isCount(summary[field])) report(`${field} must be a nonnegative safe integer.`);
  }
  const cost = summary.cost_usd;
  if (cost == null) return;
  if (!isRecord(cost)) return report('cost_usd must be an object.');
  for (const field of ['spent', 'reserved_open', 'budget'] as const) {
    const value = cost[field];
    if (value != null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      report(`cost_usd.${field} must be a nonnegative number.`);
    }
  }
}

function checkWaiting(waiting: unknown, report: ReportProblem) {
  if (waiting == null) return;
  if (!isRecord(waiting)) return report('waiting must be an object or null.');
  const from = timestamp('waiting.from', waiting.from, report);
  const to = timestamp('waiting.to', waiting.to, report);
  if (from && to && from > to) report('waiting.from is after waiting.to.');
  for (const field of ['heartbeats', 'idle_observations', 'longest_silence_ms']) {
    if (!isCount(waiting[field])) report(`waiting.${field} must be a nonnegative safe integer.`);
  }
}

function checkSummary(summary: ReportSummary, report: ReportProblem) {
  if (!nonempty(summary.shift_id)) report('shift_id must be a nonempty string.');
  if (summary.kind !== 'night' && summary.kind !== 'drill') report('kind must be night or drill.');
  checkTimes(summary, report);
  checkAmounts(summary, report);
  checkWaiting(summary.waiting, report);
  if (Array.isArray(summary.gaps)) {
    summary.gaps.forEach((gap, i) => {
      for (const key of ['from', 'to'] as const) {
        if (gap?.[key] !== undefined) timestamp(`gaps[${i}].${key}`, gap[key], report);
      }
    });
  }
  for (const key of ACTIONS) {
    const value = summary[key]?.timestamp;
    if (value !== undefined) timestamp(`${key}.timestamp`, value, report);
  }
}

function checkReferences(summary: ReportSummary, ids: Set<string>, report: ReportProblem) {
  function reference(field: string, id: string | undefined) {
    if (id !== undefined && !ids.has(id)) report(`${field}.event_id does not exist in events.jsonl.`);
  }
  reference('next_action', summary.next_action?.event_id);
  for (const field of ['failures', 'gaps'] as const) {
    const entries = summary[field];
    if (Array.isArray(entries)) entries.forEach((entry, i) => reference(`${field}[${i}]`, entry?.event_id));
  }
  for (const field of ACTIONS) reference(field, summary[field]?.event_id);
}

function checkStep({ step, step_name: name }: EventData, report: ReportProblem) {
  if (step === null) {
    if (name != null) report('step_name does not match step.');
  } else if (!isCount(step) || step < 1 || step > steps.length) {
    report('step must be 1 through 7 or null.');
  } else if (name !== steps[step - 1]) {
    report('step_name does not match step.');
  }
}

function checkEvent(event: EventData, shift: string | undefined, report: ReportProblem) {
  for (const field of REQUIRED) {
    if (!nonempty(event[field])) report(`${field} is missing.`);
  }
  if (nonempty(shift) && nonempty(event.shift_id) && event.shift_id !== shift) {
    report('shift_id differs from summary.json.');
  }
  if (nonempty(event.outcome) && !isOutcome(event.outcome)) report('outcome is not recognized.');
  checkStep(event, report);
  if (event.attempt !== 'a1' && event.attempt !== 'a2') report('attempt must be a1 or a2.');
  if (event.revision != null && !isRevision(event.revision)) report('revision must be a 40-character hex SHA.');
  if (event.process_change === true && event.previous_omega_run_id != null && !nonempty(event.previous_omega_run_id)) {
    report('previous_omega_run_id must be a nonempty string or null.');
  }
}

function checkEvents(text: string, shift: string | undefined, report: ReportProblem) {
  const ids = new Set<string>();
  let previous: Date | null = null;
  for (const { line, event } of eventLines(text)) {
    const location = `events.jsonl line ${line}`;
    if (!event) {
      report(`${location} could not be read.`);
      continue;
    }
    const problem = (message: string) => report(`${location}: ${message}`);
    checkEvent(event, shift, problem);
    if (nonempty(event.event_id)) {
      if (ids.has(event.event_id)) problem('duplicate event_id.');
      ids.add(event.event_id);
    }
    if (!nonempty(event.timestamp)) continue;
    const time = timestamp('timestamp', event.timestamp, problem);
    if (!time) continue;
    if (previous && time < previous) problem('timestamp goes backwards.');
    previous = time;
  }
  return ids;
}

/** Validate in file order, resolving references only after the entire log is known. */
export function checkRunDirectory(runDir: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const report = (message: string) => problems.push(message);
  const summary = loadSummary(runDir, problems);
  if (summary) checkSummary(summary, report);
  const text = loadEventsText(runDir, problems);
  if (text !== undefined) {
    const ids = checkEvents(text, summary?.shift_id, report);
    if (summary) checkReferences(summary, ids, report);
  }
  return { ok: problems.length === 0, problems };
}

export function runCheckCommand(args: string[], out: ReportProblem, err: ReportProblem): number {
  if (args.length !== 1) {
    err('Usage: check-run <run-dir>');
    return 2;
  }
  if (!isDirectory(args[0])) {
    err('Run directory not found: expected a run directory.');
    return 1;
  }
  const { ok, problems } = checkRunDirectory(args[0]);
  if (ok) out('ok');
  for (const problem of problems) out(problem);
  return ok ? 0 : 1;
}
