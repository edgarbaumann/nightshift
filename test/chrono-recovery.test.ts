import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { recoverChronoFix, assertRetryBudget, ChronoRecoveryBlocked, ChronoRetryFailed } from '../src/chrono-recovery.js';
import { chronoOutstandingReserve, chronoShiftFindings } from '../src/chrono-shift.js';
import { readShift, runShift, type ShiftPlan } from '../src/shift.js';
import { caseDir, itemDir, outcome, save } from '../src/state.js';

function child(id: string, mode: string, phase?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'tsx', 'test/fixtures/chrono-restart-child.ts', id, mode, phase ?? ''],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let error = '';
    let targeted = false;
    proc.stdout.on('data', data => {
      output += String(data);
      if (phase && !targeted && output.includes(`READY ${phase}\n`)) targeted = proc.kill('SIGKILL');
    });
    proc.stderr.on('data', data => { error += String(data); });
    proc.once('error', reject);
    proc.once(phase ? 'exit' : 'close', (code, signal) => {
      if (phase) { proc.stdout.destroy(); proc.stderr.destroy(); }
      if (phase ? targeted && signal === 'SIGKILL' : code === 0) resolve(output);
      else reject(Error(`Fixture restart failed: ${code}/${signal}\n${output}\n${error}`));
    });
  });
}

it.each((['chrono-local', 'chrono-azure'] as const).flatMap(mode =>
  (['fix', 'test', 'verify'] as const).map(phase => ({ mode, phase }))))('resumes $mode after SIGKILL in $phase', async ({ mode, phase }) => {
  const id = `chaos-${randomUUID()}`;
  const task = chronoShiftFindings[0].id;
  const item = itemDir(caseDir(id), task);
  try {
    const initial = await child(id, mode, phase);
    expect(outcome(item, phase)).toBeUndefined();
    const firstRevision = outcome(item, 'fix');
    const resumed = await child(id, mode);
    const output = initial + resumed;
    expect(output.match(/prepare · started/g)).toHaveLength(1);
    if (phase !== 'fix') expect(outcome(item, 'fix')).toBe(firstRevision);
    expect(outcome(item, 'test')).toBe(`passed:${outcome(item, 'fix')}`);
    expect(outcome(item, 'verify')).toBe('accept');
    const events = readShift(id)!.events;
    expect(events.filter(event => event.kind === 'resumed')).toHaveLength(1);
    expect(events.filter(event => event.kind === 'task-retried')).toHaveLength(phase === 'fix' ? 1 : 0);
    expect(events.filter(event => event.kind === 'task-completed')).toHaveLength(3);
  } finally { rmSync(caseDir(id), { recursive: true, force: true }); }
}, 30_000);

function item() {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-recover-'));
  const first = join(dir, 'repair-process');
  const second = join(dir, 'repair-process-a2');
  mkdirSync(first);
  writeFileSync(join(first, 'evidence'), 'retain this');
  return { dir, first, second };
}

describe('Chrono fix restart', () => {
  it('reconciles before authorizing a second attempt and preserves a1', async () => {
    const { dir, first, second } = item();
    const order: string[] = [];
    try {
      const attempt = await recoverChronoFix(dir, {
        stop: async path => { expect(path).toBe(first); order.push('stop'); },
        allow: () => { order.push('budget'); },
        reset: () => { order.push('reset'); },
        record: () => { order.push('journal'); },
      });
      expect(attempt).toBe(second);
      expect(order).toEqual(['stop', 'budget', 'reset', 'journal']);
      expect(existsSync(join(first, 'evidence'))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('does not reset or launch anything when ownership is unclear', async () => {
    const { dir, second } = item();
    const untouched = vi.fn();
    try {
      await expect(recoverChronoFix(dir, {
        stop: async () => { throw Error('Stale group ownership not proven'); },
        allow: untouched, reset: untouched, record: untouched,
      })).rejects.toThrow('ownership');
      expect(untouched).not.toHaveBeenCalled();
      expect(existsSync(second)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('stops a2 but never grants a third attempt', async () => {
    const { dir, second } = item();
    mkdirSync(second);
    const stop = vi.fn(async () => {});
    const untouched = vi.fn();
    try {
      await expect(recoverChronoFix(dir, { stop, allow: untouched, reset: untouched, record: untouched }))
        .rejects.toThrow('a2 was also interrupted');
      expect(stop).toHaveBeenCalledExactlyOnceWith(second);
      expect(untouched).not.toHaveBeenCalled();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('reuses a verified repair commit even if the outcome was not yet published', async () => {
    const { dir, first } = item();
    const stop = vi.fn(async () => {});
    const reuse = vi.fn(() => true);
    const untouched = vi.fn();
    try {
      expect(await recoverChronoFix(dir, { stop, reuse, allow: untouched, reset: untouched, record: untouched })).toBeUndefined();
      expect(stop).toHaveBeenCalledExactlyOnceWith(first);
      expect(reuse).toHaveBeenCalledExactlyOnceWith(first);
      expect(untouched).not.toHaveBeenCalled();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('never retries a fix with a durable outcome, including before test or verify', async () => {
    const { dir } = item();
    const untouched = vi.fn();
    try {
      save(join(dir, 'fix.outcome.json'), 'a'.repeat(40));
      expect(await recoverChronoFix(dir, { stop: untouched, allow: untouched, reset: untouched, record: untouched })).toBeUndefined();
      expect(untouched).not.toHaveBeenCalled();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('only spends retry headroom, including abandoned reservations, and keeps 48 initial findings covered', () => {
    const budget = { limitCents: 3500, spentCents: 200, reservedCents: 6 };
    const initialReserve = 48 * 66 + 6;
    expect(initialReserve).toBe(3174);
    expect(() => assertRetryBudget(budget, initialReserve, 48)).not.toThrow();
    expect(() => assertRetryBudget({ ...budget, spentCents: 273 }, initialReserve, 48)).toThrow('retry budget exhausted');
    expect(() => assertRetryBudget({ ...budget, spentCents: 272 }, initialReserve, 48)).not.toThrow();
  });

  it('reserves the 48 first attempts and reporter, not 48 retries; resume protects later tasks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nightshift-reserve-'));
    const tasks = Array.from({ length: 48 }, (_, index) => ({ ...chronoShiftFindings[0], id: `test-${index}` }));
    try {
      expect(chronoOutstandingReserve(dir, tasks)).toBe(3174);
      const task = itemDir(dir, tasks[0].id);
      mkdirSync(join(task, 'repair-process'), { recursive: true });
      const remaining = chronoOutstandingReserve(dir, tasks);
      expect(remaining).toBe(47 * 66 + 12 + 6);
      const budget = { limitCents: 3500, spentCents: 3500 - remaining - 47, reservedCents: 0 };
      expect(budget.spentCents + remaining).toBeLessThan(3500);
      expect(() => assertRetryBudget(budget, remaining, 48)).toThrow('retry budget exhausted');
      save(join(task, 'verify.outcome.json'), 'accept');
      expect(chronoOutstandingReserve(dir, tasks)).toBe(remaining - 12);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each(['chrono-local', 'chrono-azure'] as const)('records a2 and moves on after a terminal retry failure in %s', async mode => {
    const id = `retry-${mode}-${Date.now()}`;
    const plan: ShiftPlan = { mode, tasks: chronoShiftFindings, ...(mode === 'chrono-azure' ? { lateFrom: 1 } : {}) };
    let now = 100;
    let interrupted = false;
    const later: string[] = [];
    const options: Parameters<typeof runShift>[1] = {
      plan, clock: { now: () => now, wait: async ms => { now += ms; } },
      budget: () => ({ limitCents: 3500, spentCents: 0, reservedCents: 0, requests: 0 }),
      work: async (_item, task, recordRetry) => {
        if (task !== plan.tasks[0].id) { later.push(task); return; }
        if (!interrupted) { interrupted = true; throw new ChronoRecoveryBlocked('stop here'); }
        recordRetry();
        throw new ChronoRetryFailed('Chrono fix a2 was also interrupted; no third attempt');
      },
    };
    try {
      await expect(runShift(id, options)).rejects.toThrow('stop here');
      await runShift(id, options);
      const events = readShift(id)!.events;
      expect(events.filter(event => event.task === plan.tasks[0].id)).toMatchObject([
        { kind: 'task-started' }, { kind: 'task-retried', attempt: 'a2' },
        { kind: 'task-failed', reason: 'Chrono fix a2 was also interrupted; no third attempt' },
      ]);
      expect(later).toEqual(plan.tasks.slice(1).map(task => task.id));
      expect(events.at(-1)?.kind).toBe('closed');
    } finally { rmSync(caseDir(id), { recursive: true, force: true }); }
  });
});
