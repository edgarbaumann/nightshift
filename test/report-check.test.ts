import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkRunDirectory, runCheckCommand } from '../src/report/index.js';

const summary = {
  shift_id: 'S', kind: 'night', started_at: '2026-02-01T10:00+02:00', ended_at: '2026-02-01T08:03Z',
  duration_ms: 180_000, proposed: 0, checks: null, cost_usd: { spent: 0.15, reserved_open: 0, budget: 10 },
};
const event = {
  event_id: 'e1', shift_id: 'S', task_id: 'task', timestamp: '2026-02-01T08:01Z',
  step: 1, step_name: 'prepare', attempt: 'a1', outcome: 'started', revision: null,
};
const restart = {
  ...event, event_id: 'e2', timestamp: '2026-02-01T08:02Z', outcome: 'reused', attempt: 'a2',
  process_change: true, previous_omega_run_id: 'old', revision: 'abCD'.repeat(10),
};
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'report-check-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function inputs(data: unknown, events: unknown[]) {
  const files = {
    'summary.json': `\uFEFF${JSON.stringify(data)}`,
    'events.jsonl': '\uFEFF' + events.map((e) => typeof e === 'string' ? e : JSON.stringify(e)).join('\r\n'),
  };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return files;
}

const clean = { ok: true, problems: [] };
const missing = ['summary.json not found.', 'events.jsonl not found.'];

describe('checkRunDirectory', () => {
  it('accepts BOMs, offsets, null counts, forward references and restart evidence without writing', () => {
    const files = inputs({
      ...summary, next_action: { event_id: 'e2' }, first_tirion_action: event, last_tirion_action: restart,
      failures: [{ event_id: 'e1' }], gaps: [{ from: event.timestamp, to: restart.timestamp, event_id: 'e2' }],
    }, [event, '', restart]);
    expect(checkRunDirectory(dir)).toEqual(clean);
    expect(readdirSync(dir).sort()).toEqual(Object.keys(files).sort());
    for (const [file, text] of Object.entries(files)) expect(readFileSync(join(dir, file), 'utf8')).toBe(text);
  });

  it('accepts a drill with an open end and events outside steps', () => {
    inputs({ ...summary, kind: 'drill', ended_at: null, duration_ms: null, cost_usd: null }, [
      { ...event, step: null, step_name: null, outcome: 'unknown' },
    ]);
    expect(checkRunDirectory(dir)).toEqual(clean);
  });

  it('distinguishes missing and unreadable files without inventing field errors', () => {
    expect(checkRunDirectory(dir)).toEqual({ ok: false, problems: missing });
    writeFileSync(join(dir, 'summary.json'), '{');
    mkdirSync(join(dir, 'events.jsonl'));
    expect(checkRunDirectory(dir).problems).toEqual(['summary.json could not be read.', 'events.jsonl could not be read.']);
  });

  it('still checks the log when the summary is missing', () => {
    writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n[]`);
    expect(checkRunDirectory(dir).problems).toEqual(['summary.json not found.', 'events.jsonl line 2 could not be read.']);
  });

  it('checks a supplied gap endpoint even if the other is absent', () => {
    inputs({ ...summary, gaps: [null, { from: 'not a date' }] }, []);
    expect(checkRunDirectory(dir).problems).toEqual(['gaps[1].from is not a valid ISO timestamp with a time zone.']);
  });

  it('reports summary, physical line and reference problems in stable order', () => {
    inputs({ ...summary, shift_id: ' ', kind: 'other', started_at: '2026-02-29T08:00Z', ended_at: '2026-02-01T08:03',
      next_action: { event_id: 'missing' } }, [event, ' ', 'broken', 'null', { ...restart, event_id: 'e1' }]);
    expect(checkRunDirectory(dir)).toEqual({ ok: false, problems: [
      'shift_id must be a nonempty string.', 'kind must be night or drill.',
      'started_at is not a valid ISO timestamp with a time zone.', 'ended_at is not a valid ISO timestamp with a time zone.',
      'events.jsonl line 3 could not be read.', 'events.jsonl line 4 could not be read.',
      'events.jsonl line 5: duplicate event_id.', 'next_action.event_id does not exist in events.jsonl.',
    ] });
  });

  it('accepts unknown costs alongside known or omitted values', () => {
    for (const cost_usd of [{ spent: null, reserved_open: null, budget: null }, { spent: 0, budget: null }]) {
      inputs({ ...summary, cost_usd }, []);
      expect(checkRunDirectory(dir)).toEqual(clean);
    }
  });

  it('rejects a cost that overflows to infinity when parsed', () => {
    const files = inputs({ ...summary, cost_usd: { spent: 'overflow' } }, []);
    writeFileSync(join(dir, 'summary.json'), files['summary.json'].replace('"overflow"', '1e400'));
    expect(checkRunDirectory(dir).problems).toEqual(['cost_usd.spent must be a nonnegative number.']);
  });

  it('validates every supplied count and cost without coercing strings', () => {
    const counts = { interventions: -1, attempts: 0.5, checks: '0', restarts: false, proposed: 1e20,
      verified: -1, merged: [], confirmed_fixed: {}, duration_ms: -1 };
    inputs({ ...summary, ...counts, cost_usd: { spent: -0.01, reserved_open: '0', budget: false } }, []);
    const { problems } = checkRunDirectory(dir);
    expect(problems).toHaveLength(12);
    for (const field of [...Object.keys(counts), 'cost_usd.spent', 'cost_usd.reserved_open', 'cost_usd.budget']) {
      expect(problems).toContainEqual(expect.stringContaining(`${field} must be`));
    }
    inputs({ ...summary, cost_usd: '10' }, []);
    expect(checkRunDirectory(dir).problems).toEqual(['cost_usd must be an object.']);
  });

  it('checks time order and allows exactly one minute of duration drift', () => {
    inputs({ ...summary, ended_at: '2026-02-01T07:59Z', duration_ms: null }, []);
    expect(checkRunDirectory(dir).problems).toEqual(['ended_at is before started_at.']);
    for (const duration_ms of [120_000, 240_000, undefined]) {
      inputs({ ...summary, duration_ms }, []);
      expect(checkRunDirectory(dir)).toEqual(clean);
    }
    for (const duration_ms of [119_999, 240_001]) {
      inputs({ ...summary, duration_ms }, []);
      expect(checkRunDirectory(dir).problems).toEqual(['duration_ms differs from the timestamps by more than one minute.']);
    }
  });

  it('checks nested timestamps and all five reference locations by index', () => {
    const bad = { event_id: 'absent', timestamp: 'invalid' };
    inputs({ ...summary, next_action: bad, failures: [null, bad], gaps: [{ ...bad, from: 'x', to: 'y' }],
      first_tirion_action: bad, last_tirion_action: bad }, []);
    const fields = checkRunDirectory(dir).problems.map((problem) => problem.split(' ')[0]);
    expect(fields).toEqual(['gaps[0].from', 'gaps[0].to', 'first_tirion_action.timestamp', 'last_tirion_action.timestamp',
      'next_action.event_id', 'failures[1].event_id', 'gaps[0].event_id', 'first_tirion_action.event_id', 'last_tirion_action.event_id']);
  });

  it('retains objects without an event_id for all missing-field diagnostics', () => {
    inputs(summary, [{ step: null, attempt: 'a1' }]);
    expect(checkRunDirectory(dir).problems).toEqual(['event_id', 'timestamp', 'shift_id', 'task_id', 'outcome']
      .map((field) => `events.jsonl line 1: ${field} is missing.`));
  });

  it.each([
    ['shift_id', 'foreign'], ['task_id', ' '], ['event_id', 4], ['timestamp', '2026-04-31T12:00Z'],
    ['outcome', '__proto__'], ['attempt', 'a3'], ['attempt', undefined], ['step', 0], ['step', 8],
    ['step', '1'], ['step', undefined], ['step_name', 'fix'], ['step_name', null],
    ['revision', 'g'.repeat(40)], ['revision', 'a'.repeat(39)], ['revision', 1],
  ])('flags invalid %s: %j', (field, value) => {
    inputs(summary, [{ ...event, [field as string]: value }]);
    expect(checkRunDirectory(dir).problems).toEqual([expect.stringContaining(`line 1: ${field}`)]);
  });

  it('rejects a name outside steps', () => {
    inputs(summary, [{ ...restart, step: null }]);
    expect(checkRunDirectory(dir).problems).toEqual(['events.jsonl line 1: step_name does not match step.']);
  });

  it.each([null, undefined])('accepts an unknown previous run: %j', previous_omega_run_id => {
    inputs(summary, [{ ...restart, previous_omega_run_id }]);
    expect(checkRunDirectory(dir)).toEqual(clean);
  });

  it.each(['', ' ', 42])('rejects an invalid previous run: %j', previous_omega_run_id => {
    inputs(summary, [{ ...restart, previous_omega_run_id }]);
    expect(checkRunDirectory(dir).problems).toEqual([
      'events.jsonl line 1: previous_omega_run_id must be a nonempty string or null.',
    ]);
  });

  it('accepts multiple events recorded in the same second', () => {
    inputs(summary, [event, { ...restart, timestamp: event.timestamp }]);
    expect(checkRunDirectory(dir)).toEqual(clean);
  });

  it('compares valid instants across broken records, rejecting only backwards times', () => {
    inputs(summary, [event, { ...event, event_id: 'bad', timestamp: 'bad' },
      { ...restart, timestamp: '2026-02-01T10:01+02:00' }, { ...event, event_id: 'early', timestamp: summary.started_at }]);
    expect(checkRunDirectory(dir).problems).toEqual([
      'events.jsonl line 2: timestamp is not a valid ISO timestamp with a time zone.',
      'events.jsonl line 4: timestamp goes backwards.',
    ]);
  });
});

describe('check-run', () => {
  function invoke(...args: string[]) {
    return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/check-run.ts', ...args], { encoding: 'utf8' });
  }

  it('does not execute on import', async () => {
    const before = process.exitCode;
    await import('../scripts/check-run.js');
    expect(process.exitCode).toBe(before);
  });

  it('prints one line per problem or ok both in-process and as a script', () => {
    const out: string[] = [];
    const err: string[] = [];
    const run = () => runCheckCommand([dir], (line) => out.push(line), (line) => err.push(line));
    expect(run()).toBe(1);
    expect(out).toEqual(missing);
    expect(invoke(dir)).toMatchObject({ status: 1, stdout: `${missing.join('\n')}\n`, stderr: '' });
    inputs(summary, [event]);
    expect(run()).toBe(0);
    expect(out).toEqual([...missing, 'ok']);
    expect(err).toEqual([]);
    expect(invoke(dir)).toMatchObject({ status: 0, stdout: 'ok\n', stderr: '' });
  });

  it.each([[], ['a', 'b'], ['not-a-run-dir']])('rejects invalid arguments %#', (...args) => {
    const out: string[] = [];
    const err: string[] = [];
    const status = args.length === 1 ? 1 : 2;
    expect(runCheckCommand(args, (line) => out.push(line), (line) => err.push(line))).toBe(status);
    expect(out).toEqual([]);
    expect(err).toEqual([status === 1 ? 'Run directory not found: expected a run directory.' : 'Usage: check-run <run-dir>']);
    expect(invoke(...args)).toMatchObject({ status, stdout: '', stderr: `${err[0]}\n` });
  });
});
