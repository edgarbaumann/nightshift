import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { LocalSandbox, SubagentSupervisor, createShellSubagentProfile } from '@future-agi/omega-core';
import { chronoAzureMaxRequests } from './azure-local.js';
import { load, save } from './state.js';

export const timeoutMs = 1_020_000;
const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'scripts');
export const cleanEnv = { PATH: '/usr/bin:/bin', TZ: 'UTC', LC_ALL: 'C' };
export type Phase = 'fix' | 'test';
export type Drill = Phase | 'slow';
export type Identity = { pid: number; pgid: number; start: string };

export function identity(pid: number): Identity | undefined {
  let text: string;
  try {
    text = execFileSync('/usr/bin/python3', [join(source, 'process-identity.py'), String(pid)], { env: cleanEnv, encoding: 'utf8' });
  } catch (error) {
    if ((error as { status?: number }).status === 3) return undefined;
    throw error;
  }
  return JSON.parse(text) as Identity;
}

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ESRCH';
export function ownsGroup(record: Identity, current: Identity): boolean {
  return Number.isSafeInteger(record.pid) && record.pid > 1 && record.pgid === record.pid &&
    current.pid === record.pid && current.pgid === record.pid && typeof record.start === 'string' && record.start === current.start;
}

function groupExists(pgid: number): boolean {
  try { process.kill(-pgid, 0); return true; }
  catch (error) {
    if (missing(error)) return false;
    // EPERM is not evidence that the group is gone or that it belongs to us.
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw error;
  }
}

const groupWaitMs = 10_000;

async function waitForGroupExit(pgid: number, waitMs: number): Promise<boolean> {
  const intervalMs = 50;
  for (let elapsed = 0; elapsed < waitMs; elapsed += intervalMs) {
    if (!groupExists(pgid)) return true;
    await setTimeout(intervalMs);
  }
  return !groupExists(pgid);
}

export async function reconcile(attempt: string) {
  const record = load<Identity>(join(attempt, 'pid.json'));
  if (!record || !Number.isSafeInteger(record.pid) || record.pid <= 1 || record.pgid !== record.pid) throw Error('Ambiguous process ownership');
  const current = identity(record.pid);
  // The leader may exit before its children. Without it, only wait for the OS
  // to report ESRCH; the recorded group ID alone never authorizes a signal.
  if (!current && await waitForGroupExit(record.pgid, groupWaitMs)) return 'gone';
  if (!current || !ownsGroup(record, current)) throw Error('Stale group ownership not proven');
  try { process.kill(-record.pgid, 'SIGTERM'); } catch (error) { if (!missing(error)) throw error; }
  if (await waitForGroupExit(record.pgid, groupWaitMs)) return 'stopped';
  const again = identity(record.pid);
  if (!again && await waitForGroupExit(record.pgid, groupWaitMs)) return 'stopped';
  if (!again || !ownsGroup(record, again)) throw Error('Group ownership lost during cleanup');
  try { process.kill(-record.pgid, 'SIGKILL'); } catch (error) { if (!missing(error)) throw error; }
  if (await waitForGroupExit(record.pgid, 2_000)) return 'stopped';
  throw Error('Stale group did not exit');
}

// Shared argument contract for the installed CLI and the offline substitute.
export function tirionArgs(workspace: string, result: string): string[] {
  return ['--cd', workspace, '--mode', 'build', '--access', 'workspace', '--prompt', '-',
    '--prompt-permission-mode', 'fail-on-ask', '--shell-sandbox', 'required',
    '--no-subagents', '--no-memory-auto-save', '--format', 'result-json', '--result-file', result,
    '--max-model-requests', '30', '--timeout', '900'];
}

async function supervise(phase: Phase, attempt: string, prompt: string, command: readonly string[], output?: (chunk: string) => void, extraEnv: Record<string, string> = {}) {
  const home = join(attempt, 'home');
  mkdirSync(home, { mode: 0o700 });
  const node = realpathSync(process.execPath);
  const args = [join(source, 'run-tirion.sh'), node, join(source, 'process-record.mjs'), attempt, ...command];
  const profile = createShellSubagentProfile({ id: `m2-${phase}`, command: '/bin/bash', args, cwd: attempt, timeoutMs,
    env: { ...cleanEnv, HOME: home, ...extraEnv } });
  const sandbox = new LocalSandbox({ mode: 'local', root: attempt, timeoutMs, inheritEnv: false, env: { ...cleanEnv, HOME: home, ...extraEnv } });
  const supervisor = new SubagentSupervisor({ supervisorId: 'nightshift-m2', maxDepth: 1, maxConcurrent: 1 });
  try {
    const session = await supervisor.start({ task: `Offline ${phase}`, stdin: prompt, profile, sandbox, previewChars: 0,
      traceValueFree: true, parent: { workflowNodeId: phase }, onStdoutChunk: output });
    const { result } = await supervisor.wait(session.id);
    if (!result || result.status !== 'succeeded' || result.exitCode !== 0 || result.timeoutMs !== timeoutMs) {
      save(join(attempt, 'fixture-diagnostic.json'), { status: result?.status, exitCode: result?.exitCode, timeoutMs: result?.timeoutMs, stderrBytes: result?.evidence.stderrBytes });
      throw Error('Offline subprocess failed');
    }
    return result;
  } finally { supervisor.dispose(); await sandbox.dispose(); }
}

export async function runFixtureProcess(phase: Phase, attempt: string, workspace: string, prompt: string, drill?: Drill) {
  const resultPath = join(attempt, 'result.json');
  const cli = phase === 'fix' ? tirionArgs(workspace, resultPath) : [workspace, resultPath];
  const mode = drill === phase ? 'pause' : drill === 'slow' && phase === 'fix' ? 'slow' : 'normal';
  let preview = '';
  const result = await supervise(phase, attempt, prompt, [realpathSync(process.execPath), join(source, 'fixture-process.mjs'), phase, mode, ...cli], (chunk) => {
    if (preview.length < 128) {
      preview += chunk;
      if (preview === `fixture ${phase} in flight\n`) console.log(`m2: ${phase} in flight`);
    }
  });
  const report = load<{ outcome?: { status?: string }; fixture?: boolean }>(resultPath);
  if (report?.fixture !== true || report.outcome?.status !== 'completed') throw Error('Missing fixture subprocess result');
  save(join(attempt, 'duration.json'), { durationMs: result.durationMs, timeoutMs: result.timeoutMs });
}

export async function runChronoProcess(attempt: string, workspace: string, prompt: string, executable?: string, azureEndpoint?: string, proxyToken?: string,
  transport: 'local' | 'azure' = 'local') {
  const resultPath = join(attempt, 'result.json');
  const args = tirionArgs(workspace, resultPath);
  let localEnv: Record<string, string> = {};
  if (executable) {
    const endpoint = new URL(azureEndpoint ?? '');
    if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || !endpoint.port || endpoint.pathname !== '/' || !proxyToken) throw Error('Chrono requires an authenticated loopback replacement');
    const tirionHome = join(attempt, 'tirion-home');
    mkdirSync(join(tirionHome, 'config'), { recursive: true, mode: 0o700 });
    writeFileSync(join(tirionHome, 'config', 'user-settings.toml'), `[provider_profiles.nightshift-local]\nservice = "openai_compatible"\nbase_url = "${endpoint.origin}/openai/v1"\nwire_api = "chat"\ndefault_build_base_model = "gpt-5.6-luna"\n[provider_profiles.nightshift-local.authentication.primary]\nsource = "environment"\nname = "NIGHTSHIFT_PROXY_TOKEN"\n`);
    args[args.indexOf('--max-model-requests') + 1] = transport === 'azure' ? String(chronoAzureMaxRequests) : '3';
    args.push('--build-provider-profile', 'nightshift-local');
    localEnv = { TIRION_HOME: tirionHome, TIRION_OFFLINE: '1', NIGHTSHIFT_PROXY_TOKEN: proxyToken };
  }
  const command = executable
    ? [executable, ...args]
    : [realpathSync(process.execPath), join(source, 'fixture-process.mjs'), 'fix', 'chrono', ...args];
  await supervise('fix', attempt, prompt, command, undefined, localEnv);
  const report = load<{ outcome?: { status?: string }; fixture?: boolean }>(resultPath);
  if (report?.outcome?.status !== 'completed' || (!executable && report.fixture !== true)) throw Error('Invalid Chrono repair result');
}

// Probe the installed CLI without starting a model session.
export async function probeTirion(executable: string, attempt: string) {
  if (!isAbsolute(executable) || basename(executable) !== 'tirion') throw Error('Expected absolute path to the installed Tirion executable');
  const home = resolve(attempt);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const { stdout } = await supervise('fix', home, '', [executable, '--help']);
  for (const flag of tirionArgs('workspace', 'result').filter((part) => part.startsWith('--'))) {
    if (!stdout.includes(flag)) throw Error('Installed Tirion is missing a required option');
  }
  if (!stdout.includes('fail-on-ask') || !stdout.includes('result-json')) throw Error('Installed Tirion is missing required modes');
}
