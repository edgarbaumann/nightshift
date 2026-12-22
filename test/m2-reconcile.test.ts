import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { reconcile } from '../src/m2-process.js';

vi.mock('node:child_process', { spy: true });
vi.mock('node:timers/promises', { spy: true });

const record = { pid: 12345, pgid: 12345, start: '100:42' };
const gone = () => Object.assign(Error('no such process'), { code: 'ESRCH' });
const absentLeader = () => { throw Object.assign(Error('no such leader'), { status: 3 }); };
const group = -record.pgid;
let attempt: string;

beforeEach(() => {
  vi.resetAllMocks();
  attempt = mkdtempSync(join(tmpdir(), 'nightshift-reconcile-'));
  writeFileSync(join(attempt, 'pid.json'), JSON.stringify(record));
  vi.mocked(execFileSync).mockImplementation(absentLeader);
  vi.mocked(sleep).mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(attempt, { recursive: true, force: true });
});

test('waits for the last group member when the saved leader is gone without signalling it', async () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValueOnce(true).mockReturnValueOnce(true).mockImplementation(() => { throw gone(); });
  await expect(reconcile(attempt)).resolves.toBe('gone');
  expect(kill.mock.calls).toEqual([[group, 0], [group, 0], [group, 0]]);
  expect(sleep).toHaveBeenCalledTimes(2);
});

test('treats EPERM from signal zero as unresolved presence, not as permission to signal or proceed', async () => {
  const kill = vi.spyOn(process, 'kill').mockImplementationOnce(() => {
    throw Object.assign(Error('not permitted'), { code: 'EPERM' });
  }).mockImplementation(() => { throw gone(); });
  await expect(reconcile(attempt)).resolves.toBe('gone');
  expect(kill.mock.calls).toEqual([[group, 0], [group, 0]]);
  expect(sleep).toHaveBeenCalledTimes(1);
});

test('refuses a group with a reused leader PID without sending a signal', async () => {
  vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ ...record, start: '101:0' }));
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  await expect(reconcile(attempt)).rejects.toThrow('Stale group ownership not proven');
  expect(kill).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
});

test('fails closed at the wait limit if the leaderless group never disappears', async () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  await expect(reconcile(attempt)).rejects.toThrow('Stale group ownership not proven');
  expect(sleep).toHaveBeenCalledTimes(200);
  expect(kill.mock.calls).toEqual(Array.from({ length: 201 }, () => [group, 0]));
});

test('does not escalate if the proven leader disappears while termination is in progress', async () => {
  vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(record));
  let probes = 0;
  const kill = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (signal === 0 && ++probes > 202) throw gone();
    return true;
  });
  await expect(reconcile(attempt)).resolves.toBe('stopped');
  expect(vi.mocked(execFileSync)).toHaveBeenCalledTimes(2);
  expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([[group, 'SIGTERM']]);
});
