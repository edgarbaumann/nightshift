import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { claim, effect, save, stepLine } from '../src/state.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nightshift-test-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test('publishes complete snapshots and retains the previous snapshot', () => {
  const path = join(dir, 'checkpoint.json');
  save(path, { round: 1 });
  expect(() => save(path, 1n)).toThrow();
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ round: 1 });
  save(path, { round: 2 }, true);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ round: 2 });
  expect(JSON.parse(readFileSync(`${path}.prev`, 'utf8'))).toEqual({ round: 1 });
});

test('recovers a dead local lock but excludes a live owner', () => {
  claim(dir, () => false);
  const release = claim(dir, () => false);
  expect(() => claim(dir)).toThrow('locked');
  release();
  claim(dir)();
});

test('does not take over a foreign lock', () => {
  writeFileSync(join(dir, 'claim-0.json'), JSON.stringify({ pid: 1, host: 'foreign' }));
  expect(() => claim(dir, () => false)).toThrow('locked');
});

test('logs only known steps and event types', () => {
  expect(stepLine('fix', 'started')).toBe('step 2 of 7 · fix · started');
  expect(() => stepLine('secret\ninjected', 'started')).toThrow();
  expect(() => stepLine('fix', 'secret')).toThrow();
});

test('does not duplicate a committed effect even without a checkpoint', async () => {
  let calls = 0;
  const perform = async () => { calls++; return 'repaired'; };
  expect(await effect(dir, 'fix', perform)).toBe('repaired');
  expect(await effect(dir, 'fix', perform)).toBe('repaired');
  expect(calls).toBe(1);
});

test('preserves the winning outcome when another writer has already published', async () => {
  await expect(effect(dir, 'fix', async () => {
    await effect(dir, 'fix', async () => 'winner');
    return 'loser';
  })).rejects.toMatchObject({ code: 'EEXIST' });
  expect(JSON.parse(readFileSync(join(dir, 'fix.outcome.json'), 'utf8'))).toBe('winner');
});

test('retries an intent without an outcome', async () => {
  await expect(effect(dir, 'fix', async () => { throw Error('interrupted'); })).rejects.toThrow();
  expect(await effect(dir, 'fix', async () => 'repaired')).toBe('repaired');
});
