import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanEnv, reconcile } from '../src/m2-process.js';
import { caseDir, itemDir, load, outcome } from '../src/state.js';

function child(id: string, command: 'start' | 'run-one', drill?: 'fix' | 'test'): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', command, '--id', id, ...(drill ? [`--drill-${drill}`] : [])], {
      env: cleanEnv, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    let killed = false;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; proc.kill('SIGKILL'); }, 30_000);
    proc.stdout.on('data', (data) => {
      output += String(data);
      if (drill && !killed && output.includes(`m2: ${drill} in flight\n`)) killed = proc.kill('SIGKILL');
    });
    proc.once('error', (error) => { clearTimeout(timeout); reject(error); });
    proc.once('exit', (code, signal) => {
      // Orphaned subprocesses may still have pipes open: wait for exit, not pipe closure.
      clearTimeout(timeout);
      proc.stdout.destroy();
      process.stdout.write(output);
      if (!timedOut && (drill ? killed && signal === 'SIGKILL' : code === 0)) resolve(output);
      else reject(Error(`Child failed: code=${code} signal=${signal} timeout=${timedOut}`));
    });
  });
}

for (const phase of ['fix', 'test'] as const) {
  const id = `m2-drill-${phase}-${randomUUID()}`;
  const item = itemDir(caseDir(id), id);
  try {
    const initial = await child(id, 'run-one', phase);
    console.log(`chaos: planned SIGKILL during ${phase}`);
    const previous = load<string>(join(item, `${phase}-process.json`));
    assert.ok(previous);
    assert.equal(outcome(item, phase), undefined);
    const checkpoint = load<{checkpoint: {nextNodeIds: string[]}}>(join(item, 'checkpoint.json'));
    assert.deepEqual(checkpoint?.checkpoint.nextNodeIds, [phase]);
    const initialRevision = outcome(item, 'fix');
    const resumed = await child(id, 'start');
    assert.match(resumed, new RegExp(`m2: stopped stale ${phase} group`));
    assert.equal((`${initial}${resumed}`.match(/prepare · started/g) ?? []).length, 1);
    const count = (step: string) => (`${initial}${resumed}`.match(new RegExp(`${step} · started`, 'g')) ?? []).length;
    assert.equal(count('fix'), phase === 'fix' ? 2 : 1);
    assert.equal(count('test'), phase === 'test' ? 2 : 1);
    const revision = outcome(item, 'fix');
    assert.match(revision ?? '', /^[a-f0-9]{40}$/);
    if (phase === 'test') assert.equal(revision, initialRevision);
    assert.equal(outcome(item, 'test'), `passed:${revision}`);
    assert.equal(outcome(item, 'publish'), 'blocked-offline');
    assert.equal(outcome(item, 'gate'), 'fixture-gate-pass');
    const log = execFileSync('/usr/bin/git', ['-C', join(item, 'repo'), 'log', '--format=%B'], { env: { ...cleanEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
    assert.equal(log.split(`Nightshift-Item: ${id}/a1`).length - 1, 1);
    assert.doesNotMatch(await child(id, 'start'), /step \d of 7/);
    console.log(`PASS ${phase}: prepare=1, fix starts=${count('fix')}, test starts=${count('test')}, repair commits=1`);
  } finally {
    // Do not leak a fixture process if a drill assertion fails. Only proven groups qualify.
    for (const step of ['fix', 'test']) {
      for (const name of existsSync(item) ? readdirSync(item) : []) {
        if (name.startsWith(`${step}-`) && !name.endsWith('.json') && load(join(item, name, 'pid.json'))) {
          await reconcile(join(item, name));
        }
      }
    }
  }
}
