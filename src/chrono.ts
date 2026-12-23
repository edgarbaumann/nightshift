import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanEnv, reconcile, runChronoProcess } from './m2-process.js';
import { chronoRepairDirectory, recoverChronoFix } from './chrono-recovery.js';
import { LocalAzureAdapter, startAzureReplacement } from './azure-local.js';
import { startChronoForwarder } from './chrono-forwarder.js';
import { hostTool } from './host-tools.js';
import { askAgent, reviewAgent, reviewInput, skepticAgent, triageAgent, triageInput } from './omega-agents.js';
import { lookupSonarFinding, SonarFindingCheckFailed } from './sonar-live.js';
import { load, save } from './state.js';
import type { Worker } from './workflow.js';

export const chronoIssue = 'AaKQY8sqKEsU7_AKKv5O';
export const chronoBase = '59d0b2b3004a26340ef75a27ac73c6c7b9bd8d87';
export type ChronoFinding = { id: string; base: string; file: string; line: number; column: number; parser: 'parseInt' | 'parseFloat' };
export const singleChronoFinding: ChronoFinding = {
  id: chronoIssue, base: chronoBase, file: 'src/locales/ko/constants.ts', line: 34, column: 36, parser: 'parseInt',
};
const file = singleChronoFinding.file;
export const chronoDockerImage = 'node@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e';
export const chronoDockerVolume = 'nightshift-chrono-deps-cnrirp';

export function approveChrono(original: string, candidate: string, status: string) {
  const call = 'return parseInt(text);';
  if (status !== ` M ${file}\n` || original.split(call).length !== 2 ||
      candidate !== original.replace(call, 'return Number.parseInt(text);')) throw Error('Chrono diff is outside the allowlist');
}

export function chronoEdit(original: string, finding: ChronoFinding) {
  const lines = original.split('\n');
  const search = lines[finding.line - 1];
  const at = finding.column - 1;
  if (!search || !Number.isSafeInteger(at) || at < 0 || !search.slice(at).startsWith(`${finding.parser}(`) ||
      (at > 0 && /[\w$.]/.test(search[at - 1]))) throw Error('Chrono finding does not match the pinned global call');
  const replace = `${search.slice(0, at)}Number.${search.slice(at)}`;
  lines[finding.line - 1] = replace;
  return { search, replace, candidate: lines.join('\n') };
}

export function requireCappedTransport(dir?: string): string {
  const executable = process.env.NIGHTSHIFT_TIRION;
  let approved = false;
  try { approved = JSON.parse(readFileSync(join(dir ?? '', 'chrono-transport-approved.json'), 'utf8')).requests === 1; }
  catch { /* approval is intentionally absent until the local replacement test passes */ }
  if (!approved || !executable || resolve(executable).split('/').pop() !== 'tirion') {
    throw Error('Headless blocked: no verified provider-enforced spending cap');
  }
  return executable;
}

export class ChronoWorker implements Worker {
  readonly version = 'm2-chrono-v1';
  private readonly repo: string;
  private readonly dir: string;
  private readonly source = resolve('../chrono');
  private retryPath?: string;
  private recoveredRevision?: string;
  constructor(dir: string, private readonly executable?: string,
    private readonly liveTransport?: (adapter: LocalAzureAdapter) => ReturnType<typeof startChronoForwarder>,
    private readonly finding: ChronoFinding = singleChronoFinding, private readonly budgetPath?: string,
    private readonly diffOnlyRehearsal = false, private readonly beforeLocalReply?: (request: number) => Promise<void>,
    private readonly lookupFinding = lookupSonarFinding) {
    if (diffOnlyRehearsal && liveTransport) throw Error('Live Chrono requires Docker tests');
    if (beforeLocalReply && !diffOnlyRehearsal) throw Error('Reply hook is only available to the offline Chrono rehearsal');
    this.dir = resolve(dir);
    this.repo = join(this.dir, 'chrono');
  }
  private git(cwd: string, ...args: string[]) {
    return execFileSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], {
      env: { ...cleanEnv, HOME: this.dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Nightshift Local', GIT_AUTHOR_EMAIL: 'local@invalid',
        GIT_COMMITTER_NAME: 'Nightshift Local', GIT_COMMITTER_EMAIL: 'local@invalid' }, encoding: 'utf8',
    });
  }
  private clonePinned() {
    if (!existsSync(join(this.repo, '.git'))) this.git(this.dir, 'clone', '--quiet', '--no-local', '--no-tags', '--revision', this.finding.base, '--', this.source, this.repo);
    if (this.git(this.repo, 'rev-parse', 'HEAD').trim() !== this.finding.base) throw Error('Wrong Chrono basis');
  }
  async recoverFix(allow: () => void, record: () => void) {
    this.retryPath = await recoverChronoFix(this.dir, {
      stop: reconcile, allow, record,
      reuse: (attempt) => {
        // A crash after git commit but before fix.outcome does not require another commit.
        if (load<{ outcome?: { status?: string } }>(join(attempt, 'result.json'))?.outcome?.status !== 'completed' ||
            !existsSync(join(this.repo, '.git'))) return false;
        const revision = this.git(this.repo, 'rev-parse', 'HEAD').trim();
        if (revision === this.finding.base) return false;
        this.validateCandidate(revision);
        if (this.git(this.repo, 'log', '-1', '--format=%s').trim() !== `Repair ${this.finding.id} locally`) return false;
        this.recoveredRevision = revision;
        return true;
      },
      reset: () => {
        const archived = join(this.dir, chronoRepairDirectory, 'interrupted-chrono');
        if (!existsSync(archived)) renameSync(this.repo, archived);
        this.clonePinned();
        if (this.git(this.repo, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored')) throw Error('Dirty Chrono basis');
      },
    });
  }
  async prepare() {
    this.clonePinned();
    if (this.liveTransport && this.finding !== singleChronoFinding) {
      const live = await this.lookupFinding(this.finding);
      if (!live) throw new SonarFindingCheckFailed('SonarQube finding not found');
      if (live.status !== 'OPEN' && live.status !== 'CONFIRMED') {
        throw new SonarFindingCheckFailed(`SonarQube finding is not open or confirmed (${live.status})`);
      }
      if (live.rule !== 'typescript:S7773') throw new SonarFindingCheckFailed('SonarQube finding rule differs from the queue');
      if (live.file !== this.finding.file || live.line !== this.finding.line || live.column !== this.finding.column) {
        throw new SonarFindingCheckFailed('SonarQube finding location (file, line or column) differs from the queue');
      }
      save(join(this.dir, 'sonar-finding.json'), live);
      const lines = this.git(this.repo, 'show', `${this.finding.base}:${this.finding.file}`).split('\n');
      const snippet = lines.slice(Math.max(0, this.finding.line - 8), this.finding.line + 4).join('\n');
      if (await this.consult(triageAgent, triageInput(this.finding, snippet, live), ['repair', 'skip']) !== 'repair') throw Error('Triage agent skipped the finding');
    }
    return this.finding.base;
  }
  get review() {
    return this.liveTransport ? async (revision: string) => {
      const input = reviewInput(this.finding, this.git(this.repo, 'show', '--format=', revision), `passed:${revision}`);
      for (const role of [reviewAgent, skepticAgent]) {
        if (await this.consult(role, input, ['accept', 'reject']) !== 'accept') return `reject:${role.id}`;
      }
      return 'accept';
    } : undefined;
  }
  private async consult(role: typeof triageAgent, input: string, allowed: readonly string[]) {
    const adapter = new LocalAzureAdapter(this.budgetPath ?? join(this.dir, 'azure-budget.json'));
    const forwarder = await this.liveTransport!(adapter);
    try { return await askAgent({ url: `${forwarder.url}/openai/v1`, token: forwarder.token }, role, input, allowed); }
    finally { await forwarder.close(); }
  }
  private approve(original: string, candidate: string, status: string) {
    if (this.finding === singleChronoFinding) return approveChrono(original, candidate, status);
    if (status !== ` M ${this.finding.file}\n` || candidate !== chronoEdit(original, this.finding).candidate) throw Error('Chrono diff is outside the allowlist');
  }
  async fix() {
    if (this.recoveredRevision) return this.recoveredRevision;
    const attempt = this.retryPath ?? join(this.dir, chronoRepairDirectory);
    mkdirSync(attempt, { mode: 0o700 }); // An attempt directory is never reused for another child.
    const { id, base, file, line, parser } = this.finding;
    const original = this.git(this.repo, 'show', `${base}:${file}`);
    const adapter = this.executable ? new LocalAzureAdapter(this.budgetPath ?? join(attempt, 'azure-budget.json')) : undefined;
    const edit = this.finding === singleChronoFinding ? undefined : { path: file, line, ...chronoEdit(original, this.finding) };
    const replacement = adapter && !this.liveTransport ? await startAzureReplacement(undefined, 'chrono-repair', edit, this.beforeLocalReply) : undefined;
    let forwarder: Awaited<ReturnType<typeof startChronoForwarder>> | undefined;
    try {
      if (adapter && this.liveTransport) forwarder = await this.liveTransport(adapter);
      else if (adapter && replacement) forwarder = await startChronoForwarder(adapter, replacement.url, 'local-replacement-key');
      const change = edit ? `Qualify the global ${parser} at column ${this.finding.column} as Number.${parser}.` : 'Replace parseInt(text) with Number.parseInt(text).';
      await runChronoProcess(attempt, this.repo,
        `Only repair Sonar finding ${id} (typescript:S7773) at ${file}:${line} on ${base}. Verify global name binding. ${change} Do not alter anything else; do not run tests, commit, or contact GitHub. Use only the file read, search and edit tools; never use the shell, not even for git status.`, this.executable, forwarder?.url, forwarder?.token,
        this.liveTransport ? 'azure' : 'local');
      if (replacement && (replacement.requests() !== 3 || forwarder?.requests() !== 3)) throw Error('Chrono repair did not make exactly three adapter requests');
      if (this.liveTransport && (!forwarder?.requests() || adapter?.snapshot().reservedCents !== 0)) throw Error('Chrono repair has no settled Azure usage');
    } finally {
      if (forwarder) await forwarder.close();
      if (forwarder && this.liveTransport) save(join(attempt, 'server-log.json'), forwarder.log());
      if (replacement) {
        save(join(attempt, 'server-log.json'), replacement.log());
        await replacement.close();
      }
    }
    const target = join(this.repo, file);
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || this.git(this.repo, 'diff', '--summary') ||
        this.git(this.repo, 'rev-parse', 'HEAD').trim() !== base) throw Error('Unexpected Chrono tree');
    this.approve(original, readFileSync(target, 'utf8'), this.git(this.repo, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored'));
    this.git(this.repo, 'add', '--', file);
    this.git(this.repo, 'commit', '-qm', `Repair ${id} locally`);
    return this.git(this.repo, 'rev-parse', 'HEAD').trim();
  }
  private validateCandidate(revision: string) {
    const { base, file } = this.finding;
    if (!/^[a-f0-9]{40}$/.test(revision) || this.git(this.repo, 'rev-parse', 'HEAD').trim() !== revision ||
        this.git(this.repo, 'rev-parse', 'HEAD^').trim() !== base ||
        this.git(this.repo, 'diff', '--name-only', base).trim() !== file ||
        this.git(this.repo, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored')) throw Error('Chrono candidate changed');
    this.approve(this.git(this.repo, 'show', `${base}:${file}`), this.git(this.repo, 'show', `${revision}:${file}`), ` M ${file}\n`);
  }
  async test(revision: string) {
    this.validateCandidate(revision);
    if (this.diffOnlyRehearsal) return `passed:${revision}`;
    const shell = 'set -o pipefail; tar --exclude=./.git -C /source -cf - . | tar -xf -; cmp /source/package-lock.json /deps/package-lock.json; cp -R /deps/node_modules /work/; npm run build; npm test -- --runInBand';
    execFileSync(hostTool('docker'), ['run', '--rm', '--pull=never', '--network=none', '--user=1000:1000', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--read-only', '--tmpfs', '/work:rw,exec,size=1024m,uid=1000,gid=1000,mode=0700',
      '--tmpfs', '/tmp:rw,noexec,size=512m', '--mount', `type=bind,src=${this.repo},dst=/source,readonly`,
      '--mount', `type=volume,src=${chronoDockerVolume},dst=/deps,readonly,volume-nocopy`, '--workdir', '/work', '--entrypoint', '/usr/bin/env', chronoDockerImage,
      '-i', 'PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/tmp', 'TZ=UTC', 'CI=1', '/bin/bash', '-ec', shell], { stdio: 'inherit', timeout: 180_000 });
    return `passed:${revision}`;
  }
}
