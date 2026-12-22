import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chronoShiftFindings } from '../src/chrono-shift.js';
import { runCli } from '../src/cli.js';
import { checkRunDirectory, writeMorningReport } from '../src/report/index.js';
import { chronoReporterInput, exportShift } from '../src/shift-export.js';
import { runShift } from '../src/shift.js';
import { caseDir, save } from '../src/state.js';

const privateValue = '/private/path/never-export-me';

test('export projects a closed shift into one allowlisted pair of files', async () => {
  const id = `export-${randomUUID()}`;
  const input = caseDir(id);
  const target = join('runs', id);
  let now = Date.UTC(2026, 11, 20);
  const revision = 'c'.repeat(40);
  try {
    await runShift(id, {
      plan: { mode: 'chrono-azure-probe', tasks: chronoShiftFindings },
      clock: { now: () => now, wait: async () => { throw Error('unexpected wait'); } },
      work: async item => {
        mkdirSync(item, { recursive: true });
        save(join(item, 'prepare.outcome.json'), 'b'.repeat(40));
        save(join(item, 'fix.outcome.json'), revision);
        save(join(item, 'test.outcome.json'), `passed:${revision}`);
        save(join(item, 'verify.outcome.json'), 'accept');
        save(join(item, 'publish.outcome.json'), 'blocked-offline');
        save(join(item, 'gate.outcome.json'), 'blocked-offline');
        save(join(item, 'finalize.outcome.json'), 'offline-complete');
        save(join(item, 'checkpoint.json'), { omegaRunId: 'workflow_run_11111111-2222-3333-4444-555555555555', checkpoint: { prompt: privateValue } });
        save(join(item, 'done.json'), { result: 'offline-complete', privateValue });
        now += 1_000;
      },
    });
    save(join(input, 'azure-budget.json'), { limitCents: 200, spentCents: 9, reservedCents: 0, requests: 9, privateValue });
    await runCli(['export', '--id', id]);
    const summaryText = readFileSync(join(target, 'summary.json'), 'utf8');
    const jsonl = readFileSync(join(target, 'events.jsonl'), 'utf8');
    expect(summaryText + jsonl).not.toContain(privateValue);
    expect(summaryText + jsonl).not.toContain('offline-complete');
    expect(JSON.parse(summaryText)).toMatchObject({ shift_id: id, kind: 'drill', attempts: 3, restarts: 0, duration_ms: 3_000, checks: 3,
      confirmed_fixed: 0, cost_usd: { spent: 0.09, reserved_open: 0, budget: 2 } });
    const events = jsonl.trimEnd().split('\n').map(line => JSON.parse(line));
    expect(events).toHaveLength(24);
    expect(new Set(events.map(event => event.event_id)).size).toBe(events.length);
    expect(events.filter(event => event.step_name === 'fix').map(event => event.revision)).toEqual(Array(3).fill(revision));
    expect(events.filter(event => event.step_name === 'gate').every(event => event.outcome === 'blocked' && event.evidence === null)).toBe(true);
    expect(events.every(event => event.shift_id === id && !event.process_change && event.previous_omega_run_id === null)).toBe(true);
    expect(events.map(event => event.timestamp)).toEqual(events.map(event => event.timestamp).sort());
    expect(checkRunDirectory(target)).toEqual({ ok: true, problems: [] });
    expect(() => exportShift(id)).toThrow('already exists');
    expect(readFileSync(join(target, 'events.jsonl'), 'utf8')).toBe(jsonl);
  } finally {
    rmSync(input, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('export records a restart during the second task at the resume time', async () => {
  const id = `export-resume-${randomUUID()}`;
  const target = join('runs', id);
  const start = Date.UTC(2026, 11, 20);
  let now = start;
  let interrupted = false;
  const clock = { now: () => now, wait: async (ms: number) => { now += ms; } };
  const work = async (item: string, task: string) => {
    now += 1_000;
    if (task === 'fixture-2' && !interrupted) {
      interrupted = true;
      throw Error('interrupted');
    }
    mkdirSync(item, { recursive: true });
    save(join(item, 'prepare.outcome.json'), 'fixture-ready');
  };
  try {
    await expect(runShift(id, { clock, minutes: 1, work })).rejects.toThrow('interrupted');
    now += 5_000;
    const resumed = now;
    await runShift(id, { clock, work });
    exportShift(id);
    const events = readFileSync(join(target, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    expect(events.filter(event => event.process_change)).toEqual([{
      event_id: 'E4', timestamp: new Date(resumed).toISOString(), elapsed_ms: resumed - start,
      shift_id: id, run_id: id, task_id: 'fixture-2', process_change: true, previous_omega_run_id: null,
      omega_run_id: '', stage: 'task', step: null, step_name: null, checkpoint: null, revision: null,
      outcome: 'started', attempt: 'a1', evidence: null,
    }]);
    expect(events.map(event => event.event_id)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
    expect(JSON.parse(readFileSync(join(target, 'summary.json'), 'utf8'))).toMatchObject({ restarts: 1, attempts: 2 });
    expect(checkRunDirectory(target)).toEqual({ ok: true, problems: [] });
    expect(readFileSync(writeMorningReport(target).path, 'utf8')).toContain('Process restarts: 1');
  } finally {
    rmSync(caseDir(id), { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('idle resumes use the next started task or count only when none follows', () => {
  const id = `export-idle-${randomUUID()}`;
  const input = caseDir(id);
  const target = join('runs', id);
  try {
    mkdirSync(input, { recursive: true });
    save(join(input, 'shift.json'), { id, deadline: 100, events: [
      { kind: 'opened', at: 0 }, { kind: 'task-started', at: 1, task: 'fixture-1' },
      { kind: 'task-completed', at: 2, task: 'fixture-1' }, { kind: 'resumed', at: 3 },
      { kind: 'heartbeat', at: 4 }, { kind: 'task-started', at: 5, task: 'fixture-2' },
      { kind: 'task-completed', at: 6, task: 'fixture-2' }, { kind: 'resumed', at: 7 }, { kind: 'closed', at: 100 },
    ] });
    exportShift(id);
    const events = readFileSync(join(target, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    expect(events).toMatchObject([
      { task_id: 'fixture-1', process_change: false },
      { task_id: 'fixture-2', process_change: true, elapsed_ms: 3 },
      { task_id: 'fixture-2', process_change: false, elapsed_ms: 5 },
    ]);
    expect(JSON.parse(readFileSync(join(target, 'summary.json'), 'utf8')).restarts).toBe(2);
  } finally {
    rmSync(input, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('export refuses an open shift without publishing either file', async () => {
  const id = `export-open-${randomUUID()}`;
  try {
    await expect(runShift(id, { work: async () => { throw Error('interrupted'); } })).rejects.toThrow('interrupted');
    expect(() => exportShift(id)).toThrow('Only finalized shifts');
    expect(existsSync(join('runs', id))).toBe(false);
  } finally { rmSync(caseDir(id), { recursive: true, force: true }); }
});

const base = Date.UTC(2026, 11, 20);
const minute = 60_000;
type Entry = [kind: string, minutes: number, task?: string];

// Exports a hand-written journal; entries are [kind, minutes after opening, task].
function exportJournal(prefix: string, entries: Entry[]) {
  const id = `${prefix}-${randomUUID()}`;
  const input = caseDir(id);
  const target = join('runs', id);
  mkdirSync(input, { recursive: true });
  const events = entries.map(([kind, at, task]) => ({ kind, at: base + at * minute, ...(task ? { task } : {}) }));
  save(join(input, 'shift.json'), { id, deadline: events.at(-1)!.at, events });
  exportShift(id);
  const read = (name: string) => readFileSync(join(target, name), 'utf8');
  return {
    id, target, summary: JSON.parse(read('summary.json')),
    jsonl: read('events.jsonl'),
    rows: read('events.jsonl').trimEnd().split('\n').map(line => JSON.parse(line)),
    cleanup: () => { rmSync(input, { recursive: true, force: true }); rmSync(target, { recursive: true, force: true }); },
  };
}

const at = (minutes: number) => new Date(base + minutes * minute).toISOString();
const waitingShift: Entry[] = [
  ['opened', 0], ['task-started', 1, 'fixture-1'], ['task-completed', 3, 'fixture-1'],
  ['heartbeat', 8], ['heartbeat', 13], ['idle-observation', 18], ['heartbeat', 23], ['heartbeat', 28], ['idle-observation', 33],
  ['task-started', 35, 'fixture-2'], ['task-completed', 37, 'fixture-2'], ['closed', 38],
];

test('export summarizes the waiting period between tasks without gaps', () => {
  const run = exportJournal('export-waiting', waitingShift);
  try {
    expect(run.summary.waiting).toEqual({
      from: at(8), to: at(33), heartbeats: 4, idle_observations: 2, longest_silence_ms: 5 * minute,
    });
    expect(run.summary.gaps).toEqual([]);
    expect(checkRunDirectory(run.target)).toEqual({ ok: true, problems: [] });
    const report = readFileSync(writeMorningReport(run.target).path, 'utf8');
    expect(report).toContain('00:08–00:33 UTC');
    expect(report).toContain('4 heartbeats, 2 idle observations');
    expect(report).toContain('longest silence 5 min');
  } finally { run.cleanup(); }
});

test('heartbeats and idle observations never become rows of events.jsonl', () => {
  const quiet = exportJournal('export-rows-quiet', waitingShift.filter(([kind]) => kind !== 'heartbeat' && kind !== 'idle-observation'));
  const waiting = exportJournal('export-rows-waiting', waitingShift);
  try {
    expect(waiting.rows).toHaveLength(2);
    expect(waiting.rows.every(row => row.stage === 'task' && row.step_name === null)).toBe(true);
    expect(waiting.jsonl.split(waiting.id).join('ID')).toBe(quiet.jsonl.split(quiet.id).join('ID'));
  } finally { quiet.cleanup(); waiting.cleanup(); }
});

test('export reports a hole outside a task as a gap pointing at the next event', () => {
  const run = exportJournal('export-hole', [
    ['opened', 0], ['task-started', 1, 'fixture-1'], ['task-completed', 3, 'fixture-1'],
    ['heartbeat', 8], ['heartbeat', 13], ['heartbeat', 43], ['heartbeat', 48],
    ['task-started', 50, 'fixture-2'], ['task-completed', 52, 'fixture-2'], ['closed', 53],
  ]);
  try {
    expect(run.summary.gaps).toEqual([{ from: at(13), to: at(43), event_id: 'E2' }]);
    expect(run.rows[1]).toMatchObject({ event_id: 'E2', task_id: 'fixture-2', timestamp: at(50) });
    expect(run.summary.waiting).toMatchObject({ from: at(8), to: at(48), heartbeats: 4, longest_silence_ms: 30 * minute });
    expect(checkRunDirectory(run.target)).toEqual({ ok: true, problems: [] });
  } finally { run.cleanup(); }
});

test('a task running 20 minutes without heartbeats is not a gap', () => {
  const run = exportJournal('export-long-task', [
    ['opened', 0], ['heartbeat', 5], ['task-started', 7, 'fixture-1'], ['task-completed', 27, 'fixture-1'],
    ['heartbeat', 32], ['closed', 33],
  ]);
  try {
    expect(run.summary.gaps).toEqual([]);
    expect(run.summary.waiting).toMatchObject({ from: at(5), to: at(32), heartbeats: 2, longest_silence_ms: 20 * minute });
    expect(checkRunDirectory(run.target)).toEqual({ ok: true, problems: [] });
  } finally { run.cleanup(); }
});

test('a shift without heartbeats has no waiting summary; a failed task ends the running interval', () => {
  const run = exportJournal('export-no-waiting', [
    ['opened', 0], ['task-started', 1, 'fixture-1'], ['task-failed', 21, 'fixture-1'], ['closed', 60],
  ]);
  try {
    expect(run.summary.waiting).toBeNull();
    expect(run.summary.gaps).toEqual([{ from: at(21), to: at(60) }]);
    expect(checkRunDirectory(run.target)).toEqual({ ok: true, problems: [] });
    expect(readFileSync(writeMorningReport(run.target).path, 'utf8')).toContain('unknown');
  } finally { run.cleanup(); }
});

const failedTask = chronoShiftFindings[0].id;
const checkpointOmega = 'workflow_run_11111111-2222-3333-4444-555555555555';

function seedFailedShift(id: string, error: string) {
  const dir = caseDir(id);
  const started = Date.UTC(2026, 11, 20);
  const item = join(dir, 'items', failedTask, 'a1');
  mkdirSync(item, { recursive: true });
  save(join(dir, 'shift.json'), {
    id,
    deadline: started + 450 * 60_000,
    plan: { mode: 'chrono-azure', tasks: chronoShiftFindings, lateFrom: 1 },
    events: [
      { kind: 'opened', at: started },
      { kind: 'task-started', at: started + 1_000, task: failedTask },
      { kind: 'task-failed', at: started + 2_000, task: failedTask },
      { kind: 'closed', at: started + 450 * 60_000 },
    ],
  });
  save(join(item, 'checkpoint.json'), {
    version: 'm2-chrono-v1', omegaRunId: checkpointOmega,
    checkpoint: { phase: 'failed', state: { steps: [{ nodeId: 'verify', error }] } },
  });
}

function checkExportWithScript(target: string) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/check-run.ts', target], { encoding: 'utf8' });
  expect(result).toMatchObject({ status: 0, stdout: 'ok\n', stderr: '' });
}

test('export includes a failed task and its checkpoint error in summary.failures', () => {
  const id = `export-failed-${randomUUID()}`;
  const target = join('runs', id);
  const reason = 'Docker test failed: expected output was missing';
  try {
    seedFailedShift(id, reason);
    const input = JSON.parse(chronoReporterInput(id));
    expect(input.failures).toEqual([{ event_id: expect.stringMatching(/^E\d+$/), summary: `Task ${failedTask}: ${reason}` }]);
    expect(input).toMatchObject({ repairsPublished: false, confirmedFixed: 0 });
    exportShift(id);
    const events = readFileSync(join(target, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const failure = events.at(-1);
    const summary = JSON.parse(readFileSync(join(target, 'summary.json'), 'utf8'));
    expect(failure).toMatchObject({ task_id: failedTask, stage: 'task', step: null, step_name: null, outcome: 'failed' });
    expect(summary.failures).toEqual([{ event_id: failure.event_id, summary: `Task ${failedTask}: ${reason}` }]);
    checkExportWithScript(target);
  } finally {
    rmSync(caseDir(id), { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('export records a rejected verifier decision before the failed task event', () => {
  const id = `export-rejected-${randomUUID()}`;
  const target = join('runs', id);
  const reason = 'Candidate rejected (reject:nightshift-skeptic)';
  try {
    seedFailedShift(id, reason);
    const item = join(caseDir(id), 'items', failedTask, 'a1');
    save(join(item, 'fix.outcome.json'), 'a'.repeat(40));
    exportShift(id);
    const events = readFileSync(join(target, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const verification = events.at(-2);
    const failure = events.at(-1);
    const summary = JSON.parse(readFileSync(join(target, 'summary.json'), 'utf8'));
    expect(verification).toMatchObject({ task_id: failedTask, stage: 'checkpoint', step: 4, step_name: 'verify', outcome: 'reject' });
    expect(failure).toMatchObject({ task_id: failedTask, stage: 'task', step: null, outcome: 'failed' });
    expect(summary.failures).toEqual([{ event_id: failure.event_id, summary: `Task ${failedTask}: rejected by nightshift-skeptic` }]);
    checkExportWithScript(target);
  } finally {
    rmSync(caseDir(id), { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});

test('export uses the reporter text as next_action with the final event ID', () => {
  const id = `export-reporter-${randomUUID()}`;
  const dir = caseDir(id);
  const target = join('runs', id);
  const started = Date.UTC(2026, 11, 20);
  const task = 'fixture-1';
  const item = join(dir, 'items', task, 'a1');
  const text = 'Review the failed candidate before another run.';
  try {
    mkdirSync(item, { recursive: true });
    save(join(dir, 'shift.json'), {
      id, deadline: started + 1_000,
      events: [
        { kind: 'opened', at: started },
        { kind: 'task-started', at: started + 100, task },
        { kind: 'task-completed', at: started + 200, task },
        { kind: 'closed', at: started + 1_000 },
      ],
    });
    save(join(item, 'prepare.outcome.json'), 'fixture-ready');
    save(join(item, 'fix.outcome.json'), 'fixture: normalized whitespace');
    save(join(item, 'test.outcome.json'), 'passed');
    save(join(item, 'verify.outcome.json'), 'accept');
    save(join(item, 'publish.outcome.json'), 'blocked-offline');
    save(join(item, 'gate.outcome.json'), 'blocked-offline');
    save(join(item, 'finalize.outcome.json'), 'offline-complete');
    save(join(dir, 'morning-summary.json'), { agent: 'nightshift-reporter', text });
    exportShift(id);
    const events = readFileSync(join(target, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const summary = JSON.parse(readFileSync(join(target, 'summary.json'), 'utf8'));
    expect(summary.next_action).toEqual({ text, event_id: events.at(-1).event_id });
    checkExportWithScript(target);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  }
});
