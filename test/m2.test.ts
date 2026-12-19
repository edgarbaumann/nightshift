import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { FixtureWorker } from '../src/m2.js';
import { save } from '../src/state.js';
import { fixtures, gate } from '../src/m2-gate.js';
import { ownsGroup, tirionArgs } from '../src/m2-process.js';

const old = 'a'.repeat(40);
const head = 'b'.repeat(40);

test('current fixture gate passes, stale green and wrong PR head block', () => {
  const { pr, sonar, checks } = fixtures(head);
  expect(gate(head, pr, sonar, checks)).toBe('pass');
  expect(gate(head, pr, fixtures(old).sonar, checks)).toBe('block');
  expect(gate(head, { ...pr, headRefOid: old }, sonar, checks)).toBe('block');
  expect(gate(head, pr, [sonar[0], sonar[0]], checks)).toBe('block');
});

test.each(['neutral', 'skipped', 'failure', null])('a contradictory %s check blocks', (conclusion) => {
  const { pr, sonar, checks } = fixtures(head);
  expect(gate(head, pr, sonar, [{ ...checks[0], conclusion }])).toBe('block');
});

test('opaque Sonar revision needs explicit calibration and exact trusted check', () => {
  const { pr, sonar, checks } = fixtures(head);
  sonar[0].commit.sha = 'opaque-analysis-id';
  expect(gate(head, pr, sonar, checks)).toBe('block');
  expect(gate(head, pr, sonar, checks, true)).toBe('pass');
  expect(gate(head, pr, sonar, fixtures(old).checks, true)).toBe('block');
  expect(gate(head, pr, sonar, [{ ...checks[0], app: { id: 43 } }], true)).toBe('block');
  expect(gate(head, pr, sonar, [{ ...checks[0], pull_requests: [{ number: 8 }] }], true)).toBe('block');
  expect(gate(head, pr, sonar, [{ ...checks[0], status: 'queued' }], true)).toBe('block');
});

test('reused PID and non-leader process are refused', () => {
  const id = { pid: 123, pgid: 123, start: '1:234' };
  expect(ownsGroup(id, id)).toBe(true);
  expect(ownsGroup(id, { ...id, start: '2:345' })).toBe(false);
  expect(ownsGroup(id, { ...id, pgid: 124 })).toBe(false);
});

test('losing the workflow outcome after a local commit does not rerun repair', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-m2-'));
  try {
    const first = new FixtureWorker(dir, 'lost-outcome');
    const base = await first.prepare();
    save(join(dir, 'prepare.outcome.json'), base);
    // Deliberately do not write fix.outcome.json: the local effect already happened.
    const revision = await first.fix();
    const resumed = new FixtureWorker(dir, 'lost-outcome');
    expect(await resumed.fix()).toBe(revision);
    expect(execFileSync('/usr/bin/git', ['-C', join(dir, 'repo'), 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim()).toBe('2');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 15_000);

test('Tirion argv is noninteractive and does not delegate or use shell network', () => {
  expect(tirionArgs('/private/work dir', '/private/result')).toEqual([
    '--cd', '/private/work dir', '--mode', 'build', '--access', 'workspace', '--prompt', '-',
    '--prompt-permission-mode', 'fail-on-ask', '--shell-sandbox', 'required',
    '--no-subagents', '--no-memory-auto-save', '--format', 'result-json', '--result-file', '/private/result',
    '--max-model-requests', '30', '--timeout', '900',
  ]);
});
