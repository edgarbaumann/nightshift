import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { caseDir, itemDir, load } from '../src/state.js';

const id = `drill-${randomUUID()}`;
const dir = caseDir(id);
const first = itemDir(dir, 'task-one');
const second = itemDir(dir, 'task-two');

function child(pause = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const processChild = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'start', '--id', id, ...(pause ? ['--drill-pause'] : [])], {
      env: { TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let planned = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; processChild.kill('SIGKILL'); }, 30_000);
    processChild.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (pause && !planned && output.includes('drill: fix intent persisted\n')) {
        planned = processChild.kill('SIGKILL');
      }
    });
    processChild.stderr.on('data', (chunk) => process.stderr.write(chunk));
    processChild.once('error', (error) => { clearTimeout(timer); reject(error); });
    processChild.once('close', (code, signal) => {
      clearTimeout(timer);
      process.stdout.write(output);
      if (!timedOut && (pause ? planned && signal === 'SIGKILL' : code === 0)) resolve(output);
      else reject(Error(`Child failed: code=${code} signal=${signal} timeout=${timedOut}`));
    });
  });
}

const stopped = await child(true);
console.log('chaos: planned SIGKILL (crash-recovery test)');
assert.ok(load(join(first, 'done.json')));
assert.ok(load(join(second, 'fix.intent.json')));
assert.equal(load(join(second, 'fix.outcome.json')), undefined);
const firstBefore = load(join(first, 'checkpoint.json'));
const resumed = await child();
const secondOutput = (text: string) => text.split('task-two\n')[1] ?? '';
const both = secondOutput(stopped) + secondOutput(resumed);
assert.equal((both.match(/step 1 of 7 · prepare · started/g) ?? []).length, 1);
assert.equal((both.match(/step 2 of 7 · fix · started/g) ?? []).length, 2);
assert.equal((both.match(/step 2 of 7 · fix · finished/g) ?? []).length, 1);
assert.deepEqual(load(join(first, 'checkpoint.json')), firstBefore);
assert.ok(load(join(second, 'done.json')));
assert.deepEqual(readdirSync(second).filter((name) => name.startsWith('fix.') && name.endsWith('.outcome.json')), ['fix.outcome.json']);
assert.equal(load(join(second, 'fix.outcome.json')), 'fixture: normalized whitespace');
assert.doesNotMatch(await child(), /step \d of 7/);
console.log('PASS: task one unchanged; task two: prepare=1, fix starts=2, committed repairs=1; completed tasks did not replay.');
