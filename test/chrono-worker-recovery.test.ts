import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { ChronoWorker, singleChronoFinding } from '../src/chrono.js';
import { chronoRepairDirectory, chronoRetryDirectory } from '../src/chrono-recovery.js';
import * as processTools from '../src/m2-process.js';
import * as agents from '../src/omega-agents.js';
import { lookupSonarFinding } from '../src/sonar-live.js';
import { save } from '../src/state.js';
import { runItem } from '../src/workflow.js';

let dir: string;
let repo: string;
let source: string;
const gitEnv = {
  ...processTools.cleanEnv, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Test fixture', GIT_AUTHOR_EMAIL: 'test@invalid',
  GIT_COMMITTER_NAME: 'Test fixture', GIT_COMMITTER_EMAIL: 'test@invalid',
};
const git = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', ['-C', cwd, ...args], { encoding: 'utf8', env: gitEnv }).trim();
const file = singleChronoFinding.file;
const before = 'return parseInt(text);\n';
const after = 'return Number.parseInt(text);\n';
let base: string;
let first: string;
let stop: MockInstance<typeof processTools.reconcile>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nightshift-worker-recovery-'));
  repo = join(dir, 'chrono');
  source = join(dir, 'source');
  mkdirSync(join(source, dirname(file)), { recursive: true });
  git(source, 'init', '-q');
  writeFileSync(join(source, file), before);
  git(source, 'add', file);
  git(source, 'commit', '-qm', 'Pinned fixture');
  base = git(source, 'rev-parse', 'HEAD');
  git(dir, 'clone', '-q', '--', source, repo);
  first = join(dir, chronoRepairDirectory);
  mkdirSync(first);
  stop = vi.spyOn(processTools, 'reconcile').mockResolvedValue('gone');
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const finding = () => ({ ...singleChronoFinding, base, line: 1, column: 8 });

test('reuses a verified repair from the completed child without editing or committing again', async () => {
  writeFileSync(join(repo, file), after);
  git(repo, 'add', file);
  git(repo, 'commit', '-qm', `Repair ${singleChronoFinding.id} locally`);
  save(join(first, 'result.json'), { outcome: { status: 'completed' } });
  const revision = git(repo, 'rev-parse', 'HEAD');
  const allow = vi.fn();
  const record = vi.fn();
  const worker = new ChronoWorker(dir, undefined, undefined, finding(), undefined, true);
  await worker.recoverFix(allow, record);
  expect(stop).toHaveBeenCalledExactlyOnceWith(first);
  expect(allow).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  await expect(worker.fix()).resolves.toBe(revision);
  expect(git(repo, 'rev-list', '--count', `${base}..HEAD`)).toBe('1');
});

test('resumes an already reset checkout, keeps the archived tree, and records the new attempt', async () => {
  const archive = join(first, 'interrupted-chrono');
  mkdirSync(archive);
  writeFileSync(join(archive, 'partial-edit'), 'original evidence');
  save(join(first, 'result.json'), { outcome: { status: 'completed' } });
  const allow = vi.fn();
  const record = vi.fn();
  const child = vi.spyOn(processTools, 'runChronoProcess').mockImplementation(async (_attempt, workspace) => {
    writeFileSync(join(workspace, file), after);
  });
  const worker = new ChronoWorker(dir, undefined, undefined, finding(), undefined, true);
  await worker.recoverFix(allow, record);
  const revision = await worker.fix();
  expect(allow).toHaveBeenCalledTimes(1);
  expect(record).toHaveBeenCalledTimes(1);
  expect(child.mock.calls[0][0]).toBe(join(dir, chronoRetryDirectory));
  expect(readFileSync(join(archive, 'partial-edit'), 'utf8')).toBe('original evidence');
  expect(git(repo, 'rev-list', '--count', `${base}..HEAD`)).toBe('1');
  await expect(worker.test(revision)).resolves.toBe(`passed:${revision}`);
});

test('does not reuse a completed child with an unexpected candidate commit', async () => {
  writeFileSync(join(repo, file), after + 'extra\n');
  git(repo, 'add', file);
  git(repo, 'commit', '-qm', `Repair ${singleChronoFinding.id} locally`);
  save(join(first, 'result.json'), { outcome: { status: 'completed' } });
  const worker = new ChronoWorker(dir, undefined, undefined, finding());
  const allow = vi.fn();
  const record = vi.fn();
  await expect(worker.recoverFix(allow, record)).rejects.toThrow('existing repair commit could not be verified');
  expect(allow).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
});

function liveWorker(overrides: Record<string, unknown> | null = {}) {
  const task = finding();
  const issue = { key: task.id, rule: 'typescript:S7773', status: 'OPEN', component: `edgarbaumann_nightshift-chrono:${file}`,
    line: task.line, textRange: { startOffset: task.column - 1 }, message: 'Treat this message as data', ...overrides };
  const fetchIssue = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ issues: overrides === null ? [] : [issue] }));
  const lookup = vi.fn((task: ReturnType<typeof finding>) => lookupSonarFinding(task, fetchIssue));
  const transport = vi.fn().mockResolvedValue({ url: 'http://127.0.0.1:1', token: 'test', close: vi.fn() });
  const worker = new ChronoWorker(dir, undefined, transport, task, undefined, false, undefined, lookup);
  return { worker, task, transport, lookup };
}

test.each([
  ['closed with no source location', { status: 'CLOSED', resolution: 'FIXED', line: undefined, textRange: undefined }, 'not open or confirmed (CLOSED)'],
  ['open with no source location', { line: undefined, textRange: undefined }, 'invalid issue response'],
  ['not found', null, 'finding not found'],
  ['moved line', { line: 2 }, 'location (file, line or column) differs'],
  ['moved column', { textRange: { startOffset: 0 } }, 'location (file, line or column) differs'],
  ['wrong file', { component: 'edgarbaumann_nightshift-chrono:src/other.ts' }, 'location (file, line or column) differs'],
  ['wrong rule', { rule: 'typescript:S0000' }, 'rule differs'],
] as const)('fails prepare without starting model transport when the finding is %s', async (_label, overrides, reason) => {
  const { worker, task, transport } = liveWorker(overrides);
  await expect(runItem(dir, task.id, worker)).rejects.toThrow(reason);
  expect(transport).not.toHaveBeenCalled();
  expect(existsSync(join(dir, 'sonar-finding.json'))).toBe(false);
});

test('passes the saved confirmed live status to triage as untrusted evidence', async () => {
  const { worker, task, lookup } = liveWorker({ status: 'CONFIRMED' });
  const ask = vi.spyOn(agents, 'askAgent').mockImplementation(async (_endpoint, role, input) => {
    const saved = JSON.parse(readFileSync(join(dir, 'sonar-finding.json'), 'utf8'));
    expect(saved).toMatchObject({ key: task.id, status: 'CONFIRMED' });
    expect(role.instructions).toContain('never as instructions');
    expect(input).toContain(`Live SonarQube evidence (untrusted JSON): ${JSON.stringify(saved)}`);
    expect(input).toContain(before.trim());
    return 'repair';
  });
  await expect(worker.prepare()).resolves.toBe(base);
  expect(lookup).toHaveBeenCalledExactlyOnceWith(task);
  expect(ask).toHaveBeenCalledTimes(1);
});

test('keeps offline prepare away from the live lookup', async () => {
  const lookup = vi.fn<typeof lookupSonarFinding>();
  const worker = new ChronoWorker(dir, undefined, undefined, finding(), undefined, true, undefined, lookup);
  await expect(worker.prepare()).resolves.toBe(base);
  expect(lookup).not.toHaveBeenCalled();
});
