import { setTimeout } from 'node:timers/promises';
import { join } from 'node:path';
import { caseDir, claim, itemDir, load, save } from './state.js';
import { FixtureWorker } from './m2.js';
import type { Drill } from './m2-process.js';
import { runItem, StubWorker } from './workflow.js';

const tasks = ['task-one', 'task-two'];

export async function runCli(args: string[]) {
  const [command, flag, id, drill, ...rest] = args;
  const isM2Drill = command === 'run-one' && ['--drill-fix', '--drill-test', '--drill-slow'].includes(drill ?? '');
  if (!id || flag !== '--id' || rest.length || (drill !== undefined && !isM2Drill && (command !== 'start' || drill !== '--drill-pause'))) {
    throw Error('Usage: nightshift <run-one|start|status> --id <case>');
  }
  const dir = caseDir(id);
  const modePath = join(dir, 'mode.json');
  if (command === 'status') {
    for (const task of load(modePath) === 'm2-local' ? [id] : tasks) console.log(`${task}: ${load(join(itemDir(dir, task), 'done.json')) ? 'offline-complete' : 'open'}`);
    return;
  }
  if (command !== 'start' && command !== 'run-one') throw Error('Unknown command');
  const release = claim(dir);
  try {
    const mode = load(modePath);
    if (command === 'run-one' || mode === 'm2-local') {
      if (mode === 'm1') throw Error('Case already belongs to M1');
      if (mode === undefined) save(modePath, 'm2-local');
      const item = itemDir(dir, id);
      await runItem(item, id, new FixtureWorker(item, id, isM2Drill ? drill!.slice(8) as Drill : undefined));
      return;
    }
    if (mode === undefined) save(modePath, 'm1');
    for (const task of tasks) {
      console.log(task);
      await runItem(itemDir(dir, task), task, new StubWorker(), async (step) => {
        if (drill && task === 'task-two' && step === 'fix') {
          console.log('drill: fix intent persisted');
          await setTimeout(30_000);
          throw Error('Drill expired before interruption');
        }
      });
    }
  } finally { release(); }
}

if (import.meta.main) {
  await runCli(process.argv.slice(2)).catch(() => {
    console.error('Nightshift stopped; no live action was taken. Check the command and private case state.');
    process.exitCode = 1;
  });
}
