import { expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as workflow from '../src/workflow.js';
import { startLiveChronoAzure } from '../src/chrono-forwarder.js';
import { join } from 'node:path';
import { approveChrono, chronoIssue } from '../src/chrono.js';
import { caseDir, load, itemDir } from '../src/state.js';
import { runCli } from '../src/cli.js';

const status = ' M src/locales/ko/constants.ts\n';
const base = 'return parseInt(text);\n';
const candidate = 'return Number.parseInt(text);\n';

test('only the exact Chrono one-file substitution passes', () => {
  expect(() => approveChrono(base, candidate, status)).not.toThrow();
  expect(() => approveChrono(base, candidate + '// extra\n', status)).toThrow('allowlist');
  expect(() => approveChrono(base, candidate, status + '?? extra\n')).toThrow('allowlist');
  expect(() => approveChrono(base + base, candidate, status)).toThrow('allowlist');
});

test('runs exactly one simulated Chrono Azure test and keeps real repair blocked', async () => {
  const id = `chrono-test-${Date.now()}`;
  const args = ['run-one', '--id', id, '--chrono-test', '--issue', chronoIssue];
  try {
    await runCli(args);
    const item = itemDir(caseDir(id), id);
    expect(load(join(item, 'azure-budget.json'))).toMatchObject({ limitCents: 200, reservedCents: 0, spentCents: 1, requests: 1 });
    await expect(runCli(args)).rejects.toThrow('exactly one run');
    await expect(runCli(['run-one', '--id', `chrono-headless-${Date.now()}`, '--chrono-headless', '--issue', chronoIssue]))
      .rejects.toThrow('provider-enforced spending cap');
  } finally { rmSync(caseDir(id), { recursive: true, force: true }); }
});

test('explicit Azure mode fails closed before creating a case without Tirion', async () => {
  const id = `chrono-azure-blocked-${Date.now()}`;
  vi.stubEnv('NIGHTSHIFT_TIRION', '');
  try {
    await expect(runCli(['run-one', '--id', id, '--chrono-azure', '--issue', chronoIssue]))
      .rejects.toThrow('Azure start blocked');
    expect(load(join(caseDir(id), 'mode.json'))).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    rmSync(caseDir(id), { recursive: true, force: true });
  }
});

test('Azure CLI mode selects the live adapter once and blocks replay even after failure', async () => {
  const id = `chrono-azure-once-${Date.now()}`;
  const bin = mkdtempSync(join(tmpdir(), 'nightshift-tirion-'));
  const executable = join(bin, 'tirion');
  writeFileSync(executable, '', { mode: 0o700 });
  vi.stubEnv('NIGHTSHIFT_TIRION', executable);
  const runItem = vi.spyOn(workflow, 'runItem').mockRejectedValue(new Error('simulated workflow failure'));
  const args = ['run-one', '--id', id, '--chrono-azure', '--issue', chronoIssue];
  try {
    await expect(runCli(args)).rejects.toThrow('simulated workflow failure');
    expect(runItem).toHaveBeenCalledWith(itemDir(caseDir(id), id), id, expect.objectContaining({ executable, liveTransport: startLiveChronoAzure }));
    await expect(runCli(args)).rejects.toThrow('replay is disabled');
    expect(runItem).toHaveBeenCalledTimes(1);
  } finally {
    runItem.mockRestore();
    vi.unstubAllEnvs();
    rmSync(bin, { recursive: true, force: true });
    rmSync(caseDir(id), { recursive: true, force: true });
  }
});

test('run-one rejects other issues', async () => {
  const args = ['run-one', '--id', 'chrono-cap-test'];
  await expect(runCli([...args, '--chrono-fixture', '--issue', 'other'])).rejects.toThrow('not allowlisted');
});
