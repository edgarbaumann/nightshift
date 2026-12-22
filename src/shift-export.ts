import { existsSync, lstatSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LocalAzureAdapter } from './azure-local.js';
import { readShift, type Journal, type ShiftEvent } from './shift.js';
import { caseDir, itemDir, load, outcome, steps, type Step } from './state.js';

const isRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const isOmegaId = (value: unknown): value is string => typeof value === 'string' &&
  /^workflow_run_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const timestamp = (at: number) => new Date(at).toISOString();
const reportOutcome = (step: Step, value: unknown, revision: string | null) => {
  switch (step) {
    case 'prepare': return value === 'fixture-ready' || isRevision(value) ? 'finished' : null;
    case 'fix': return isRevision(value) || value === 'fixture: normalized whitespace' ? 'finished' : null;
    case 'test': return value === 'passed' || (revision && value === `passed:${revision}`) ? 'finished' : null;
    case 'verify': return value === 'accept' ? 'accept' : null;
    case 'publish': return value === 'blocked-offline' ? 'blocked' : null;
    case 'gate': return value === 'blocked-offline' ? 'blocked' : value === 'fixture-gate-pass' ? 'finished' : null;
    case 'finalize': return value === 'offline-complete' ? 'finished' : null;
  }
};

type Counts = { proposed: number; checked: number; verified: number };

type RecordValue = Record<string, unknown>;
const recordValue = (value: unknown): RecordValue | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
const errorText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

function failureEvidence(item: string) {
  const snapshot = recordValue(load<unknown>(join(item, 'checkpoint.json')));
  const checkpoint = recordValue(snapshot?.checkpoint);
  const state = recordValue(checkpoint?.state);
  const savedSteps = Array.isArray(state?.steps) ? state.steps : [];
  let error = errorText(snapshot?.error) ?? errorText(checkpoint?.error);
  for (let index = savedSteps.length - 1; !error && index >= 0; index--) {
    const savedStep = recordValue(savedSteps[index]);
    error = errorText(savedStep?.error) ?? errorText(recordValue(savedStep?.result)?.error);
  }
  return {
    error: error ?? 'Task failed without a recorded reason',
    omegaId: isOmegaId(snapshot?.omegaRunId) ? snapshot.omegaRunId : '',
  };
}

function failedTaskEvents(
  item: string,
  task: string,
  makeEvent: (step: Step | null, state: string, revision: string | null, omegaId: string) => { event_id: string },
  recordedReason?: string,
) {
  const evidence = failureEvidence(item);
  if (recordedReason) evidence.error = recordedReason;
  const rejectionPrefix = 'Candidate rejected (reject:';
  const rejectedAgent = evidence.error.startsWith(rejectionPrefix) && evidence.error.endsWith(')')
    ? evidence.error.slice(rejectionPrefix.length, -1)
    : undefined;
  const fix = outcome(item, 'fix');
  const revision = isRevision(fix) ? fix : null;
  if (rejectedAgent) makeEvent('verify', 'reject', revision, evidence.omegaId);
  const failed = makeEvent(null, 'failed', revision, evidence.omegaId);
  const reason = rejectedAgent ? `rejected by ${rejectedAgent}` : evidence.error;
  return { failure: { event_id: failed.event_id, summary: `Task ${task}: ${reason}` } };
}

function reporterNextAction(dir: string, shift: Journal, finalEvent: { event_id: string } | undefined) {
  if (!finalEvent) return null;
  const reporter = load<{ text?: unknown }>(join(dir, 'morning-summary.json'));
  if (typeof reporter?.text === 'string') return { text: reporter.text, event_id: finalEvent.event_id };
  if (shift.plan?.mode === 'chrono-local') {
    return {
      text: 'Local rehearsal: replacement responses and exact diffs only; no Azure use or Docker results in this shift.',
      event_id: finalEvent.event_id,
    };
  }
  return null;
}

// Saved checkpoints are observations at task completion, not reconstructed step times.
function checkpoints(item: string, local: boolean, counts: Counts) {
  const saved = new Map(steps.map(step => [step, outcome(item, step)]));
  const fix = saved.get('fix');
  const revision = isRevision(fix) ? fix : null;
  const omega = load<{ omegaRunId?: unknown }>(join(item, 'checkpoint.json'))?.omegaRunId;
  return steps.flatMap(step => {
    const value = saved.get(step);
    const state = reportOutcome(step, value, revision);
    if (!state) return [];
    if (step === 'fix' && revision) counts.proposed++;
    if (step === 'test' && !local) counts.checked++;
    if (step === 'verify' && revision && !local) counts.verified++;
    const stepRevision = (step === 'prepare' || step === 'fix') && isRevision(value) ? value : null;
    const omegaId = step === 'finalize' && isOmegaId(omega) ? omega : '';
    return [{ step, state, revision: stepRevision, omegaId }];
  });
}

function projectEvents(dir: string, shift: Journal) {
  const { id } = shift;
  const started = shift.events[0].at;
  const starts = shift.events.filter(entry => entry.kind === 'task-started');
  const events = [];
  const failures: Array<{ event_id: string; summary: string }> = [];
  let completed = 0;
  let restarts = 0;
  const counts = { proposed: 0, checked: 0, verified: 0 };
  const local = shift.plan?.mode === 'chrono-local';
  const retried = new Set<string>();
  for (const [index, entry] of shift.events.entries()) {
    const resumed = entry.kind === 'resumed';
    if (resumed) restarts++;
    // Tasks are serial: the first uncompleted start is either active or next.
    const task = resumed ? starts[completed]?.task : entry.task;
    if (!task) continue;
    const event = (step: Step | null, state: string, revision: string | null, omegaId: string) => ({
      event_id: `E${events.length + 1}`, timestamp: timestamp(entry.at), elapsed_ms: entry.at - started,
      shift_id: id, run_id: id, task_id: task, omega_run_id: omegaId, previous_omega_run_id: null,
      process_change: resumed, stage: step ? 'checkpoint' : 'task', step: step ? steps.indexOf(step) + 1 : null,
      step_name: step, outcome: state, attempt: retried.has(task) && step !== 'prepare' ? 'a2' : 'a1', checkpoint: step, revision, evidence: null,
    });
    if (resumed || entry.kind === 'task-started') {
      const retryFollows = resumed && shift.events[index + 1]?.kind === 'task-retried' && shift.events[index + 1]?.task === task;
      events.push(event(retryFollows ? 'fix' : null, 'started', null, ''));
      continue;
    }
    if (entry.kind === 'task-retried') {
      const prepared = outcome(itemDir(dir, task), 'prepare');
      if (isRevision(prepared)) events.push(event('prepare', 'reused', prepared, ''));
      retried.add(task);
      events.push(event('fix', 'started', null, ''));
      continue;
    }
    if (entry.kind === 'task-failed') {
      const failure = failedTaskEvents(itemDir(dir, task), task, (step, state, revision, omegaId) => {
        const projected = event(step, state, revision, omegaId);
        events.push(projected);
        return projected;
      }, entry.reason);
      failures.push(failure.failure);
      completed++;
      continue;
    }
    completed++;
    for (const { step, state, revision, omegaId } of checkpoints(itemDir(dir, task), local, counts)) {
      events.push(event(step, state, revision, omegaId));
    }
  }
  return { events, failures, attempts: starts.length, restarts, ...counts };
}

const MAX_IDLE_MS = 10 * 60_000;
const isWaitEntry = (entry: ShiftEvent) => entry.kind === 'heartbeat' || entry.kind === 'idle-observation';

// The journal is the only evidence for the hours between tasks; none of it becomes an event row.
function waitingSummary(journal: ShiftEvent[]) {
  const waits = journal.filter(isWaitEntry);
  if (waits.length === 0) return null;
  const from = waits[0].at;
  const to = waits[waits.length - 1].at;
  let longest = 0;
  for (let i = 1; i < journal.length; i++) {
    if (journal[i - 1].at >= from && journal[i].at <= to) longest = Math.max(longest, journal[i].at - journal[i - 1].at);
  }
  return {
    from: timestamp(from), to: timestamp(to),
    heartbeats: waits.filter(entry => entry.kind === 'heartbeat').length,
    idle_observations: waits.filter(entry => entry.kind === 'idle-observation').length,
    longest_silence_ms: longest,
  };
}

// Heartbeats stop while a repair runs, so only intervals that start outside a task can be gaps.
function gapsOf(journal: ShiftEvent[], events: { event_id: string; timestamp: string }[]) {
  const gaps: { from: string; to: string; event_id?: string }[] = [];
  let running = false;
  for (let i = 1; i < journal.length; i++) {
    const { kind, at: from } = journal[i - 1];
    if (kind === 'task-started') running = true;
    if (kind === 'task-completed' || kind === 'task-failed') running = false;
    const to = journal[i].at;
    if (running || to - from <= MAX_IDLE_MS) continue;
    const next = events.find(event => Date.parse(event.timestamp) >= to);
    gaps.push({ from: timestamp(from), to: timestamp(to), ...(next ? { event_id: next.event_id } : {}) });
  }
  return gaps;
}

export function chronoReporterInput(id: string): string {
  const shift = readShift(id);
  if (!shift || shift.events.at(-1)?.kind !== 'closed') throw Error('Only finalized shifts have reporter input');
  const dir = caseDir(id);
  const { attempts, checked, verified, failures, restarts } = projectEvents(dir, shift);
  const budgetPath = join(dir, 'azure-budget.json');
  const budget = existsSync(budgetPath) ? new LocalAzureAdapter(budgetPath).snapshot() : null;
  return JSON.stringify({
    attempts, tested: checked, verified, failures, restarts,
    repairsPublished: false, repairGateRan: false, confirmedFixed: 0,
    costUsd: budget ? budget.spentCents / 100 : null,
    requestsBeforeReport: budget?.requests ?? null,
    reservedUsd: budget ? budget.reservedCents / 100 : null,
  });
}

export function exportShift(id: string): string {
  const dir = caseDir(id);
  const shift = readShift(id);
  const last = shift?.events.at(-1);
  if (!shift || last?.kind !== 'closed') throw Error('Only finalized shifts can be exported');
  const started = shift.events[0].at;
  const { events, failures, attempts, restarts, proposed, checked, verified } = projectEvents(dir, shift);
  const budgetPath = join(dir, 'azure-budget.json');
  const azure = shift.plan?.mode === 'chrono-azure' || shift.plan?.mode === 'chrono-azure-probe';
  const budget = azure && existsSync(budgetPath) ? new LocalAzureAdapter(budgetPath).snapshot() : null;
  const finalEvent = events.at(-1);
  const summary = {
    shift_id: id, kind: shift.plan?.mode === 'chrono-azure' ? 'night' : 'drill',
    started_at: timestamp(started), ended_at: timestamp(last.at), duration_ms: last.at - started,
    interventions: null, gaps: gapsOf(shift.events, events), waiting: waitingSummary(shift.events), first_tirion_action: null, last_tirion_action: null,
    attempts, checks: checked, restarts, proposed, verified, merged: 0, confirmed_fixed: 0, failures,
    cost_usd: budget ? { spent: budget.spentCents / 100, reserved_open: budget.reservedCents / 100, budget: budget.limitCents / 100 } : null,
    next_action: reporterNextAction(dir, shift, finalEvent),
  };

  const destination = join('runs', id);
  if (!lstatSync('runs').isDirectory() || existsSync(destination)) throw Error('Export destination unavailable or already exists');
  const staging = mkdtempSync(join('runs', '.export-'));
  try {
    writeFileSync(join(staging, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
    writeFileSync(join(staging, 'events.jsonl'), events.map(row => `${JSON.stringify(row)}\n`).join(''), { flag: 'wx' });
    renameSync(staging, destination);
  } finally { rmSync(staging, { recursive: true, force: true }); }
  return destination;
}
