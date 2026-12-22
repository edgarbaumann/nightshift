import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, test, vi } from 'vitest';
import { readDrillChild } from '../scripts/m2-child.js';

test('M2 waits for the resumed child stdout to drain after process exit', async () => {
  const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn(() => true) });
  const output = readDrillChild(proc, undefined);
  proc.stdout.write('prepare\n');
  proc.emit('exit', 0, null);
  proc.stdout.end('fix finished\n');
  proc.emit('close', 0, null);
  await expect(output).resolves.toBe('prepare\nfix finished\n');
  expect(proc.kill).not.toHaveBeenCalled();
});

test('M2 does not wait for pipes inherited by a deliberately orphaned process', async () => {
  const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn(() => true) });
  const output = readDrillChild(proc, 'fix');
  proc.stdout.write('m2: fix ');
  proc.stdout.write('in flight\n');
  proc.emit('exit', null, 'SIGKILL');
  await expect(output).resolves.toBe('m2: fix in flight\n');
  expect(proc.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
});

// Run the actual drivers under coverage; they in turn exercise real child process recovery.
test('M1 driver verifies exactly-once fixture work across a hard stop', async () => {
  const log = vi.spyOn(console, 'log');
  try {
    await import('../scripts/plug-test.js');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('committed repairs=1'));
  } finally { log.mockRestore(); }
}, 45_000);

test('M2 driver verifies abandoned group cleanup and revision-preserving retries', async () => {
  const log = vi.spyOn(console, 'log');
  try {
    await import('../scripts/m2-drill.js');
    expect(log).toHaveBeenCalledWith('PASS fix: prepare=1, fix starts=2, test starts=1, repair commits=1');
    expect(log).toHaveBeenCalledWith('PASS test: prepare=1, fix starts=1, test starts=2, repair commits=1');
  } finally { log.mockRestore(); }
}, 45_000);
