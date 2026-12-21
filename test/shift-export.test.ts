import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chronoShiftFindings } from '../src/chrono-shift.js';
import { runCli } from '../src/cli.js';
import { exportShift } from '../src/shift-export.js';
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
    expect(JSON.parse(summaryText)).toMatchObject({ shift_id: id, kind: 'drill', attempts: 3, duration_ms: 3_000, checks: 3,
      confirmed_fixed: 0, cost_usd: { spent: 0.09, reserved_open: 0, budget: 2 } });
    const events = jsonl.trimEnd().split('\n').map(line => JSON.parse(line));
    expect(events).toHaveLength(24);
    expect(new Set(events.map(event => event.event_id)).size).toBe(events.length);
    expect(events.filter(event => event.step_name === 'fix').map(event => event.revision)).toEqual(Array(3).fill(revision));
    expect(events.filter(event => event.step_name === 'gate').every(event => event.outcome === 'blocked' && event.evidence === null)).toBe(true);
    expect(events.every(event => event.shift_id === id && !event.process_change && event.previous_omega_run_id === null)).toBe(true);
    expect(events.map(event => event.timestamp)).toEqual(events.map(event => event.timestamp).sort());
    expect(() => exportShift(id)).toThrow('already exists');
    expect(readFileSync(join(target, 'events.jsonl'), 'utf8')).toBe(jsonl);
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
