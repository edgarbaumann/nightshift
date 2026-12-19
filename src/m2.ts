import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanEnv, reconcile, runFixtureProcess, type Drill, type Phase } from './m2-process.js';
import { fixtures, gate } from './m2-gate.js';
import { load, outcome, save } from './state.js';

const file = 'fixture.mjs';
const before = 'export const parse = (input) => parseInt(input, 10);\n';
const after = 'export const parse = (input) => Number.parseInt(input, 10);\n';
const issue = { rule: 'typescript:S7773', file, issues: ['fixture-1'] };
const sha = /^[a-f0-9]{40}$/;

export class FixtureWorker {
  readonly version = 'm2-local-v1';
  private readonly dir: string;
  private readonly repo: string;
  private readonly trailer: string;
  constructor(dir: string, id: string, private readonly drill?: Drill) {
    this.dir = resolve(dir);
    this.repo = join(this.dir, 'repo');
    this.trailer = `Nightshift-Item: ${id}/a1`;
  }
  private git(...args: string[]) {
    return execFileSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', '-C', this.repo, ...args], {
      env: { ...cleanEnv, HOME: this.dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Nightshift Fixture', GIT_AUTHOR_EMAIL: 'fixture@invalid',
        GIT_COMMITTER_NAME: 'Nightshift Fixture', GIT_COMMITTER_EMAIL: 'fixture@invalid' }, encoding: 'utf8',
    });
  }
  async prepare() {
    const path = join(this.dir, 'base.json');
    const base = load<string>(path);
    if (base !== undefined) {
      if (!sha.test(base) || this.git('show', `${base}:${file}`) !== before) throw Error('Fixture baseline mismatch');
      return base;
    }
    mkdirSync(this.repo, { mode: 0o700 }); // Refuse ambiguous partial preparation.
    this.git('init', '--template=', '-b', 'main');
    writeFileSync(join(this.repo, file), before, { flag: 'wx' });
    this.git('add', '--', file);
    this.git('commit', '-qm', 'Fixture baseline');
    const revision = this.git('rev-parse', 'HEAD').trim();
    save(path, revision);
    return revision;
  }
  private async previous(phase: Phase) {
    const id = load<string>(join(this.dir, `${phase}-process.json`));
    if (id === undefined) return undefined;
    if (!/^[\da-f-]{36}$/.test(id)) throw Error('Invalid process record');
    const attempt = join(this.dir, `${phase}-${id}`);
    if (await reconcile(attempt) === 'stopped') console.log(`m2: stopped stale ${phase} group`);
    return attempt;
  }
  private attempt(phase: Phase) {
    const id = randomUUID();
    const path = join(this.dir, `${phase}-${id}`);
    mkdirSync(path, { mode: 0o700 });
    save(join(this.dir, `${phase}-process.json`), id);
    return path;
  }
  private checkCommit(revision: string, base: string) {
    return sha.test(revision) && revision !== base && this.git('rev-parse', `${revision}^`).trim() === base &&
      this.git('show', '-s', '--format=%B', revision).trim().endsWith(`\n${this.trailer}`) &&
      this.git('diff', '--name-only', base, revision).trim() === file && this.git('show', `${revision}:${file}`) === after;
  }
  async fix() {
    const old = await this.previous('fix');
    const base = outcome(this.dir, 'prepare');
    if (!base || !sha.test(base)) throw Error('Missing fixture baseline');
    const head = this.git('rev-parse', 'HEAD').trim();
    if (head !== base) {
      const saved = load<string>(join(this.dir, 'approved-diff.json'));
      if (!this.checkCommit(head, base) || !saved || this.git('diff', '--no-ext-diff', base, head, '--', file) !== saved || this.git('status', '--porcelain')) throw Error('Unexpected existing commit');
      return head;
    }
    const report = old && load<{ fixture: boolean; outcome: { status: string } }>(join(old, 'result.json'));
    if (!(report && report.fixture === true && report.outcome?.status === 'completed' && load(join(old, 'duration.json')))) {
      if (this.git('status', '--porcelain') !== '') throw Error('Unconfirmed edit in disposable fixture; preserved for review');
      const attempt = this.attempt('fix');
      await runFixtureProcess('fix', attempt, this.repo, `Only update the one allowed call; make no other edits.\n${JSON.stringify(issue)}`, this.drill);
    }
    const edited = join(this.repo, file);
    const status = this.git('status', '--porcelain=v1', '--untracked-files=all', '--ignored');
    if (![ ` M ${file}\n`, `M  ${file}\n` ].includes(status) ||
      !lstatSync(edited).isFile() || readFileSync(edited, 'utf8') !== after ||
      this.git('diff', '--summary', 'HEAD') !== '') throw Error('Unapproved fixture changes');
    const diff = this.git('diff', '--no-ext-diff', 'HEAD', '--', file);
    save(join(this.dir, 'approved-diff.json'), diff);
    this.git('add', '--', file);
    this.git('commit', '-qm', 'Repair approved fixture', '-m', this.trailer);
    const revision = this.git('rev-parse', 'HEAD').trim();
    if (!this.checkCommit(revision, base)) throw Error('Fixture commit check failed');
    return revision;
  }
  async test(revision: string) {
    const old = await this.previous('test');
    const base = outcome(this.dir, 'prepare');
    if (!base || !this.checkCommit(revision, base)) throw Error('Candidate identity mismatch');
    if (old && load(join(old, 'duration.json')) && load(join(old, 'revision.json')) === revision) {
      const report = load<{ fixture: boolean; outcome?: { status: string } }>(join(old, 'result.json'));
      if (report?.fixture === true && report.outcome?.status === 'completed') return `passed:${revision}`;
    }
    const attempt = this.attempt('test');
    save(join(attempt, 'revision.json'), revision);
    const isolated = join(attempt, 'candidate');
    mkdirSync(isolated, { mode: 0o700 });
    writeFileSync(join(isolated, file), this.git('show', `${revision}:${file}`), { flag: 'wx' });
    await runFixtureProcess('test', attempt, isolated, `Verify the exact fixture revision ${revision}.`, this.drill);
    return `passed:${revision}`;
  }
  async gate(revision: string) {
    const { pr, sonar, checks } = fixtures(revision);
    return gate(revision, pr, sonar, checks) === 'pass' ? 'fixture-gate-pass' : 'fixture-gate-block';
  }
}
