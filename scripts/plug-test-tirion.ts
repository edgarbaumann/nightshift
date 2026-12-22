import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chronoBase } from '../src/chrono.js';
import { chronoRepairDirectory, chronoRetryDirectory } from '../src/chrono-recovery.js';
import { chronoShiftFindings, runChronoShift } from '../src/chrono-shift.js';
import { reconcile } from '../src/m2-process.js';
import { readShift } from '../src/shift.js';
import { caseDir, itemDir, outcome } from '../src/state.js';

const marker = 'Tirion is in fix; the local model has received its final request.';
const git = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', ['-C', cwd, ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5_000,
}).trim();

function runChild(id: string, executable: string, interrupt: boolean, deadline: number) {
  return new Promise<string>((resolveRun, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url),
      '--child', id, executable, ...(interrupt ? ['--interrupt'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    let killed = false;
    let timeout = false;
    const timer = setTimeout(() => { timeout = true; child.kill('SIGKILL'); }, Math.max(1, deadline - Date.now()));
    child.stdout.on('data', (data) => {
      output += String(data);
      if (interrupt && !killed && output.includes(marker)) killed = child.kill('SIGKILL');
    });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      process.stdout.write(output);
      if (!timeout && (interrupt ? killed && signal === 'SIGKILL' : code === 0)) resolveRun(output);
      else reject(Error(`Tirion drill child failed (code ${code}, signal ${signal}, deadline exceeded: ${timeout})`));
    });
  });
}

export async function runDrill() {
  const deadline = Date.now() + 52_000;
  let executable: string;
  try {
    executable = resolve(process.env.NIGHTSHIFT_TIRION || execFileSync('/bin/sh', ['-c', 'command -v tirion'], { encoding: 'utf8' }).trim());
    if (!executable.endsWith('/tirion')) throw Error();
    accessSync(executable, constants.X_OK);
  } catch { throw Error('Tirion is missing. Install it or set NIGHTSHIFT_TIRION to its absolute executable path.'); }
  try { git('../chrono', 'cat-file', '-e', `${chronoBase}^{commit}`); }
  catch { throw Error('../chrono is missing or does not contain the pinned Chrono revision. See docs/chrono-scoring.md.'); }

  const id = `tirion-plug-${randomUUID()}`;
  const task = chronoShiftFindings[0].id;
  const item = itemDir(caseDir(id), task);
  console.log('Offline drill: real Tirion, loopback model, no Azure or Docker.');
  try {
    const first = await runChild(id, executable, true, deadline);
    console.log('SIGKILL during fix. Restarting the same shift and task from the saved checkpoint.');
    assert.equal(outcome(item, 'fix'), undefined);
    assert.equal(outcome(item, 'prepare'), chronoBase);
    const resumed = await runChild(id, executable, false, deadline);
    const journal = readShift(id)!;
    const revision = outcome(item, 'fix');
    assert.match(revision ?? '', /^[a-f0-9]{40}$/);
    assert.equal(outcome(item, 'test'), `passed:${revision}`);
    assert.equal(outcome(item, 'verify'), 'accept');
    assert.equal(git(join(item, 'chrono'), 'rev-list', '--count', `${chronoBase}..HEAD`), '1');
    assert.equal(git(join(item, chronoRepairDirectory, 'interrupted-chrono'), 'rev-parse', 'HEAD'), chronoBase);
    assert.equal((`${first}${resumed}`.match(/prepare · started/g) ?? []).length, chronoShiftFindings.length);
    assert.equal(journal.events.filter(e => e.task === task && e.kind === 'task-started').length, 1);
    assert.equal(journal.events.filter(e => e.task === task && e.kind === 'task-retried' && e.attempt === 'a2').length, 1);
    assert.equal(journal.events.filter(e => e.task === task && e.kind === 'task-completed').length, 1);
    assert.equal(journal.events.filter(e => e.kind === 'resumed').length, 1);
    console.log('PASS: same task, one restart, a2 completed, prepare once, exactly one repair commit.');
  } finally {
    // Preserve the private drill evidence. Never signal without the saved identity.
    for (const finding of chronoShiftFindings) {
      for (const name of [chronoRepairDirectory, chronoRetryDirectory]) {
        const attempt = join(itemDir(caseDir(id), finding.id), name);
        if (existsSync(join(attempt, 'pid.json'))) await reconcile(attempt);
      }
    }
  }
}

if (import.meta.main) {
  try {
    const [mode, id, executable, interrupt] = process.argv.slice(2);
    if (mode === '--child') {
      await runChronoShift(id, { mode: 'chrono-local', executable,
        beforeLocalReply: interrupt === '--interrupt' ? async request => {
          if (request === 3) { console.log(marker); await delay(55_000); }
        } : undefined,
      });
    } else await runDrill();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
