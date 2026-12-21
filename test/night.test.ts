import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const args = ['--id', 'test-42'];
let root: string, script: string, dir: string, lock: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nightshift-night-'));
  mkdirSync(join(root, 'scripts'));
  script = join(root, 'scripts', 'night.sh');
  copyFileSync('scripts/night.sh', script);
  dir = join(root, '.nightshift', args[1]);
  lock = join(dir, 'night.lock');
  env = { PATH: process.env.PATH, NIGHTSHIFT_NIGHT_COMMAND: 'node fake.mjs', NIGHTSHIFT_RESTART_DELAY: '0' };
  writeFileSync(join(root, 'worker.mjs'), `
    import { writeFileSync } from 'node:fs';
    process.on('SIGTERM', () => {
      writeFileSync('worker-term', 'yes');
      if (process.env.WORKER !== 'stubborn') process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000);
    process.send('ready');
  `);
  writeFileSync(join(root, 'fake.mjs'), `
    import { fork } from 'node:child_process';
    import { once } from 'node:events';
    import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
    appendFileSync('calls', JSON.stringify(process.argv.slice(2)) + '\\n');
    const attempt = readFileSync('calls', 'utf8').trim().split('\\n').length;
    if (process.env.WORKER && attempt === 1) {
      const worker = fork('worker.mjs', { stdio: 'ignore' });
      writeFileSync('worker-pid', String(worker.pid));
      await once(worker, 'message');
      worker.disconnect();
      worker.unref();
    } else if (process.env.WORKER) {
      try {
        process.kill(Number(readFileSync('worker-pid', 'utf8')), 0);
        writeFileSync('overlap', 'yes');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    if (process.env.HOLD) {
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
        writeFileSync('stopped', signal);
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 3000);
      writeFileSync('ready', 'yes');
    } else if (process.env.CRASH && attempt === 1) process.kill(process.pid, 'SIGKILL');
    else if (attempt <= Number(process.env.FAILURES)) process.exitCode = 1;
  `);
});
const workerPid = () => Number(readFileSync(join(root, 'worker-pid'), 'utf8'));
afterEach(() => {
  try {
    if (existsSync(join(root, 'worker-pid'))) process.kill(workerPid(), 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function run(argv = args) {
  const result = spawnSync(script, argv, { cwd: tmpdir(), env, encoding: 'utf8', timeout: 3000 });
  if (result.error) throw result.error;
  return result;
}
const log = () => readFileSync(join(dir, 'night.log'), 'utf8');
const calls = () => readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));

test('closes on the first attempt and mirrors UTC events to a private case directory', () => {
  const result = run();
  expect(result.status).toBe(0);
  expect(calls()).toEqual([['shift', ...args]]);
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(log()).toBe(result.stdout);
  expect(log().trim().split('\n')).toEqual([
    expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ start attempt 1$/),
    expect.stringMatching(/Z closed after 1 attempt[s]?$/),
  ]);
  expect(existsSync(lock)).toBe(false);
});

test.each(['--chrono-local', '--chrono-azure', '--chrono-azure-probe'])('retries twice with unchanged arguments: %s', mode => {
  env.FAILURES = '2';
  expect(run([...args, mode]).status).toBe(0);
  expect(calls()).toEqual(Array(3).fill(['shift', ...args, mode]));
  expect(log().match(/restart attempt . after 0 s/g)).toEqual(['restart attempt 2 after 0 s', 'restart attempt 3 after 0 s']);
  expect(log()).toContain('closed after 3 attempts');
});

test('restarts a killed child', () => {
  env.CRASH = 'yes';
  expect(run().status).toBe(0);
  expect(log()).toContain('stop attempt 1 exit 137');
  expect(log()).toContain('closed after 2 attempts');
});

test.each(['cooperative', 'stubborn'])('cleans up a %s grandchild before retrying', worker => {
  env.WORKER = worker;
  env.FAILURES = '1';
  env.NIGHTSHIFT_STOP_GRACE = '1';
  const started = Date.now();
  expect(run().status).toBe(0);
  expect(calls()).toHaveLength(2);
  expect(existsSync(join(root, 'overlap'))).toBe(false);
  expect(() => process.kill(workerPid(), 0)).toThrow(/ESRCH/);
  expect(existsSync(join(root, 'worker-term'))).toBe(true);
  if (worker === 'stubborn') expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
  expect(log()).toMatch(/cleaned up attempt 1\n.*stop attempt 1 exit 1/);
  expect(log()).not.toContain('cleaned up attempt 2');
});

test('cleans up a grandchild even when the shift closes', () => {
  env.WORKER = 'cooperative';
  expect(run().status).toBe(0);
  expect(() => process.kill(workerPid(), 0)).toThrow(/ESRCH/);
  expect(log()).toMatch(/cleaned up attempt 1\n.*closed after 1 attempt/);
});

test('rejects invalid stop grace before starting the shift', () => {
  for (const grace of ['-1', '1.5', 'oops']) {
    env.NIGHTSHIFT_STOP_GRACE = grace;
    expect(run().status).toBe(2);
  }
  expect(existsSync(join(root, 'calls'))).toBe(false);
});

test('limits restarts, not attempts', () => {
  env.FAILURES = '99';
  env.NIGHTSHIFT_MAX_RESTARTS = '2';
  expect(run().status).toBe(1);
  expect(calls()).toHaveLength(3);
  expect(log()).toContain('restart limit 2 reached');
  expect(existsSync(lock)).toBe(false);
});

test('takes over a dead PID and appends to the previous log', () => {
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), '99999999\n');
  writeFileSync(join(dir, 'night.log'), 'previous run\n');
  expect(run().status).toBe(0);
  expect(log()).toMatch(/^previous run\n/);
  expect(calls()).toHaveLength(1);
  expect(existsSync(lock)).toBe(false);
});

test.each(['SIGTERM', 'SIGINT'] as const)('rejects a second supervisor and forwards %s without restarting', async signal => {
  if (signal === 'SIGTERM') {
    env.WORKER = 'stubborn';
    env.NIGHTSHIFT_STOP_GRACE = '1';
  }
  const supervisor = spawn(script, args, { cwd: tmpdir(), env: { ...env, HOLD: 'yes' } });
  const closed = once(supervisor, 'close');
  try {
    await vi.waitFor(() => expect(existsSync(join(root, 'ready'))).toBe(true), { interval: 10, timeout: 1500 });
    const other = run();
    expect(other.status).toBe(1);
    expect(other.stderr).toMatch(/already running|locked/i);
    expect(readFileSync(join(lock, 'pid'), 'utf8').trim()).toBe(String(supervisor.pid));
    supervisor.kill(signal);
    expect(await closed).toEqual([signal === 'SIGTERM' ? 143 : 130, null]);
    expect(readFileSync(join(root, 'stopped'), 'utf8')).toBe(signal);
    expect(log()).toContain('supervisor stopped by signal');
    if (signal === 'SIGTERM') {
      expect(() => process.kill(workerPid(), 0)).toThrow(/ESRCH/);
      expect(log()).toMatch(/cleaned up attempt 1\n.*supervisor stopped by signal/);
    }
    expect(log()).not.toContain('restart');
    expect(calls()).toHaveLength(1);
    expect(existsSync(lock)).toBe(false);
  } finally {
    if (supervisor.exitCode === null && !supervisor.signalCode) supervisor.kill('SIGTERM');
    await closed;
  }
});

test('SIGTERM interrupts the restart delay before the next attempt', async () => {
  env.FAILURES = '1';
  env.NIGHTSHIFT_RESTART_DELAY = '3';
  const supervisor = spawn(script, args, { cwd: tmpdir(), env });
  const closed = once(supervisor, 'close');
  try {
    await vi.waitFor(() => expect(log()).toContain('restart attempt 2 after 3 s'), { interval: 10, timeout: 1500 });
    supervisor.kill('SIGTERM');
    expect(await closed).toEqual([143, null]);
    expect(log()).toContain('supervisor stopped by signal');
    expect(calls()).toHaveLength(1);
    expect(existsSync(lock)).toBe(false);
  } finally {
    if (supervisor.exitCode === null && !supervisor.signalCode) supervisor.kill('SIGTERM');
    await closed;
  }
});

test('rejects missing, invalid and extra arguments before creating state', () => {
  for (const argv of [[], ['--id'], ['--id', '../bad'], ['--id', 'A'], ['--id', 'a'.repeat(64)],
    ['--name', 'abc'], [...args, '--unknown'], [...args, '--chrono-local', '--chrono-azure']]) {
    const result = run(argv);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/^usage:/i);
  }
  expect(existsSync(join(root, '.nightshift'))).toBe(false);
  expect(existsSync(join(root, 'calls'))).toBe(false);
});
