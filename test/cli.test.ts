import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { caseDir, itemDir, load, outcome, save } from '../src/state.js';

function caseId() { return `test-${randomUUID()}`; }

test('CLI rejects invalid commands and paths', async () => {
  await expect(runCli(['status'])).rejects.toThrow('Usage');
  await expect(runCli(['status', '--id', '../outside'])).rejects.toThrow('Invalid');
  await expect(runCli(['status', '--id', 'test', '--drill-fix'])).rejects.toThrow('Usage');
  await expect(runCli(['nope', '--id', 'test'])).rejects.toThrow('Unknown');
});

test('M1 is idempotent and status reflects both tasks', async () => {
  const id = caseId();
  const dir = caseDir(id);
  const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runCli(['status', '--id', id]);
    expect(logs).toHaveBeenCalledWith('task-two: open');
    await runCli(['start', '--id', id]);
    await expect(runCli(['run-one', '--id', id])).rejects.toThrow('belongs to M1');
    logs.mockClear();
    await runCli(['start', '--id', id]);
    expect(logs.mock.calls.flat().filter((line) => String(line).startsWith('step '))).toEqual([]);
    await runCli(['status', '--id', id]);
    expect(logs).toHaveBeenCalledWith('task-two: offline-complete');
  } finally { logs.mockRestore(); rmSync(dir, { recursive: true, force: true }); }
});

test('M2 tests the committed revision and restores missing terminal bookkeeping without replay', async () => {
  const id = caseId();
  const dir = caseDir(id);
  const item = itemDir(dir, id);
  const done = join(item, 'done.json');
  const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runCli(['run-one', '--id', id]);
    const revision = outcome(item, 'fix');
    expect(revision).toMatch(/^[a-f0-9]{40}$/);
    expect(outcome(item, 'test')).toBe(`passed:${revision}`);
    expect(outcome(item, 'publish')).toBe('blocked-offline');
    expect(outcome(item, 'gate')).toBe('fixture-gate-pass');
    const prev = load(join(item, 'checkpoint.json'));
    rmSync(done);
    logs.mockClear();
    await runCli(['start', '--id', id]);
    expect(load(done)).toEqual({ result: 'offline-complete' });
    expect(load(join(item, 'checkpoint.json'))).toEqual(prev);
    await runCli(['status', '--id', id]);
    expect(logs.mock.calls).toEqual([[`${id}: offline-complete`]]);
    save(join(item, 'test.outcome.json'), 'passed:wrong-revision');
    await expect(runCli(['start', '--id', id])).rejects.toThrow('no verified terminal outcome');
  } finally { logs.mockRestore(); rmSync(dir, { recursive: true, force: true }); }
}, 15_000);
