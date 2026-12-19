import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

const hasCode = (error: unknown, code: string) => (error as NodeJS.ErrnoException)?.code === code;

export function load<T>(path: string): T | undefined {
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; }
  catch (error) { if (!hasCode(error, 'ENOENT')) throw error; }
}

function publish(path: string, value: unknown, exclusive = false): void {
  const data = JSON.stringify(value);
  if (data === undefined) throw Error('Not a JSON value');
  const temp = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, `${data}\n`); fsyncSync(fd); }
    finally { closeSync(fd); }
    if (exclusive) linkSync(temp, path);
    else renameSync(temp, path);
    const dir = openSync(dirname(path), 'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
  } catch (error) {
    try { rmSync(temp, { force: true }); }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Could not publish or clean up state'); }
    throw error;
  }
  rmSync(temp, { force: true });
}

export function save(path: string, value: unknown, backup = false): void {
  const data = JSON.stringify(value);
  if (data === undefined) throw Error('Not a JSON value');
  if (backup) {
    const previous = load(path);
    if (previous !== undefined) publish(`${path}.prev`, previous);
  }
  publish(path, value);
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (hasCode(error, 'ESRCH')) return false; throw error; }
}

// Claims are immutable and numbered; contenders cannot unlink or overwrite a new owner's claim.
export function claim(dir: string, isAlive = alive): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const host = hostname();
  for (let generation = 0; ; generation++) {
    const path = join(dir, `claim-${generation}.json`);
    const owner = load<{ host: string; pid: number }>(path);
    if (owner !== undefined) {
      if (load(join(dir, `claim-${generation + 1}.json`)) !== undefined) continue;
      if (!load(`${path}.released`) && (owner.host !== host || !Number.isSafeInteger(owner.pid) || owner.pid < 1 || isAlive(owner.pid))) {
        throw Error('Case locked or lock owner unclear');
      }
      continue;
    }
    try { publish(path, { pid: process.pid, host }, true); }
    catch (error) { if (hasCode(error, 'EEXIST')) throw Error('Case locked'); throw error; }
    return () => save(`${path}.released`, true);
  }
}

export const steps = ['prepare', 'fix', 'test', 'verify', 'publish', 'gate', 'finalize'] as const;
export type Step = typeof steps[number];

export function stepLine(step: string, event: string): string {
  const index = steps.findIndex((name) => name === step);
  if (index < 0 || !['started', 'finished', 'reused'].includes(event)) throw Error('Unknown step event');
  return `step ${index + 1} of 7 · ${steps[index]} · ${event}`;
}

export function outcome(dir: string, step: Step): string | undefined {
  return load<string>(join(dir, `${step}.outcome.json`));
}

// For M1, committing this outcome IS the effect. The worker only computes its value.
export async function effect(dir: string, step: Step, perform: () => Promise<string>): Promise<string> {
  const path = join(dir, `${step}.outcome.json`);
  const existing = outcome(dir, step);
  if (existing !== undefined) return existing;
  save(join(dir, `${step}.intent.json`), { step });
  const result = await perform();
  publish(path, result, true);
  return result;
}

export function caseDir(id: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)) throw Error('Invalid case id');
  return join('.nightshift', id);
}

export function itemDir(dir: string, task: string): string {
  return join(dir, 'items', task, 'a1');
}
