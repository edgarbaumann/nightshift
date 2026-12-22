import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as processTools from 'node:child_process';
import * as shift from '../src/shift.js';
import * as processIdentity from '../src/m2-process.js';
import { chronoBase, chronoIssue } from '../src/chrono.js';
import { caseDir, itemDir, save } from '../src/state.js';

vi.mock('node:child_process', { spy: true });

let bin: string;
let id: string | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  bin = mkdtempSync(join(tmpdir(), 'nightshift-plug-test-'));
  const executable = join(bin, 'tirion');
  writeFileSync(executable, '', { mode: 0o700 });
  vi.stubEnv('NIGHTSHIFT_TIRION', executable);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(bin, { recursive: true, force: true });
  if (id) rmSync(caseDir(id), { recursive: true, force: true });
  id = undefined;
});

function fakeChildren({ commits = '1', signal = 'SIGKILL' }: { commits?: string; signal?: string } = {}) {
  const revision = 'a'.repeat(40);
  vi.spyOn(processTools, 'execFileSync').mockImplementation((_cmd, args) =>
    args?.includes('rev-list') ? commits : args?.includes('rev-parse') ? chronoBase : '');
  vi.spyOn(shift, 'readShift').mockReturnValue({ events: [
    { kind: 'task-started', task: chronoIssue }, { kind: 'resumed' },
    { kind: 'task-retried', task: chronoIssue, attempt: 'a2' }, { kind: 'task-completed', task: chronoIssue },
  ] } as ReturnType<typeof shift.readShift>);
  const reconcile = vi.spyOn(processIdentity, 'reconcile').mockResolvedValue('gone');
  const kill = vi.fn(() => true);
  const spawn = vi.spyOn(processTools, 'spawn').mockImplementation((_cmd, args) => {
    id = args![4];
    const item = itemDir(caseDir(id), chronoIssue);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill });
    queueMicrotask(() => {
      if (args!.includes('--interrupt')) {
        mkdirSync(join(item, 'repair-process'), { recursive: true });
        save(join(item, 'prepare.outcome.json'), chronoBase);
        save(join(item, 'repair-process', 'pid.json'), {});
        child.stdout.write('prepare · started\nTirion is in fix; the local model ');
        child.stdout.end('has received its final request.\n');
        child.emit('close', null, signal);
      } else {
        save(join(item, 'fix.outcome.json'), revision);
        save(join(item, 'test.outcome.json'), `passed:${revision}`);
        save(join(item, 'verify.outcome.json'), 'accept');
        child.stdout.end('prepare · started\nprepare · started\n');
        child.emit('close', 0, null);
      }
    });
    return child as unknown as ReturnType<typeof processTools.spawn>;
  });
  return { reconcile, kill, spawn };
}

test('interrupts only the first child and checks the resumed task and cleanup', async () => {
  const { runDrill } = await import('../scripts/plug-test-tirion.js');
  const { reconcile, kill, spawn } = fakeChildren();
  const log = vi.spyOn(console, 'log');
  await runDrill();
  expect(kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
  expect(spawn).toHaveBeenCalledTimes(2);
  expect(reconcile).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('a2 completed'));
});

test('reports missing prerequisites without launching a child', async () => {
  const { runDrill } = await import('../scripts/plug-test-tirion.js');
  const { spawn } = fakeChildren();
  const exec = vi.mocked(processTools.execFileSync).mockClear().mockImplementation(() => { throw Error('missing base'); });
  await expect(runDrill()).rejects.toThrow('../chrono is missing');
  vi.stubEnv('NIGHTSHIFT_TIRION', join(bin, 'not-tirion'));
  await expect(runDrill()).rejects.toThrow('Tirion is missing');
  expect(exec).toHaveBeenCalledTimes(1);
  expect(spawn).not.toHaveBeenCalled();
});

test('rejects duplicate commits and an unconfirmed SIGKILL', async () => {
  const { runDrill } = await import('../scripts/plug-test-tirion.js');
  fakeChildren({ commits: '2' });
  await expect(runDrill()).rejects.toThrow(/2.*1/s);
  if (id) rmSync(caseDir(id), { recursive: true, force: true });
  const { spawn } = fakeChildren({ signal: 'SIGTERM' });
  spawn.mockClear();
  await expect(runDrill()).rejects.toThrow('SIGTERM');
  expect(spawn).toHaveBeenCalledTimes(1);
});
