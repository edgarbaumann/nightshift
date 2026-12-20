import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chronoModel, LocalAzureAdapter, startAzureReplacement } from '../src/azure-local.js';
import { startChronoForwarder } from '../src/chrono-forwarder.js';

function runTirion(args: string[], cwd: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(tirion!, args, { cwd, env: {
      PATH: process.env.PATH, HOME: dir, TIRION_HOME: join(dir, 'tirion-home'), TIRION_OFFLINE: '1',
      NIGHTSHIFT_PROXY_TOKEN: forwarder.token,
    } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk; });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(`Use model ${chronoModel}. Reply with exactly: local test passed.\n`);
  });
}
const tirion = process.env.NIGHTSHIFT_TIRION;
if (!tirion || tirion.split('/').pop() !== 'tirion') throw Error('NIGHTSHIFT_TIRION must point to the real tirion binary');
const dir = mkdtempSync(join(tmpdir(), 'nightshift-real-tirion-'));
const adapter = new LocalAzureAdapter(join(dir, 'azure-budget.json'));
const replacement = await startAzureReplacement(undefined);
const forwarder = await startChronoForwarder(adapter, replacement.url, 'local-replacement-key');
mkdirSync(join(dir, 'tirion-home', 'config'), { recursive: true, mode: 0o700 });
writeFileSync(join(dir, 'tirion-home', 'config', 'user-settings.toml'), `[provider_profiles.nightshift-local]\nservice = "openai_compatible"\nbase_url = "${forwarder.url}/openai/v1"\nwire_api = "chat"\ndefault_build_base_model = "${chronoModel}"\n[provider_profiles.nightshift-local.authentication.primary]\nsource = "environment"\nname = "NIGHTSHIFT_PROXY_TOKEN"\n`);
try {
  const result = await runTirion([
    '--cd', dir, '--mode', 'build', '--access', 'workspace', '--prompt', '-',
    '--prompt-permission-mode', 'fail-on-ask', '--shell-sandbox', 'required', '--no-subagents',
    '--no-memory-auto-save', '--format', 'result-json', '--result-file', join(dir, 'result.json'),
    '--max-model-requests', '1', '--timeout', '30', '--build-provider-profile', 'nightshift-local',
  ], process.cwd());
  if (replacement.requests() !== 1 || replacement.log().length !== 1 || !replacement.log()[0].includes(`model=${chronoModel}`)) {
    throw Error(`Tirion did not reach the local Azure replacement; code=${result.code} log=${JSON.stringify(replacement.log())} forwarder=${JSON.stringify(forwarder.log())} stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`);
  }
  let outcome: { status?: string } | undefined;
  try { outcome = (JSON.parse(result.stdout) as { outcome?: { status?: string } }).outcome; }
  catch { /* Invalid or missing result JSON cannot be a completed run. */ }
  if (result.code !== 0 || outcome?.status !== 'completed') {
    throw Error(`Tirion did not complete the local test; code=${result.code} log=${JSON.stringify(replacement.log())} forwarder=${JSON.stringify(forwarder.log())} stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`);
  }
  console.log(JSON.stringify({ test: 'passed', tirion: 'real-binary', tirionExitCode: result.code, outcome,
    serverLog: replacement.log(), requests: replacement.requests(), budget: adapter.snapshot() }));
} finally {
  await forwarder.close();
  await replacement.close();
  rmSync(dir, { recursive: true, force: true });
}
