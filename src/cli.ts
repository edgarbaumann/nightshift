import { setTimeout } from 'node:timers/promises';
import { accessSync, constants } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { startLiveChronoAzure } from './chrono-forwarder.js';
import { caseDir, claim, itemDir, load, save } from './state.js';
import { FixtureWorker } from './m2.js';
import { ChronoWorker, chronoIssue, requireCappedTransport } from './chrono.js';
import { runChronoAzureTest } from './azure-local.js';
import type { Drill } from './m2-process.js';
import { runItem, StubWorker } from './workflow.js';
import { runShift } from './shift.js';
import { preflightChronoShift, runChronoShift } from './chrono-shift.js';
import { morningReport } from './shift-report.js';
import { exportShift } from './shift-export.js';

const tasks = ['task-one', 'task-two'];

export async function runCli(args: string[]) {
  const [command, flag, id, drill, ...rest] = args;
  if (command === 'preflight') {
    if (flag !== '--id' || !id || drill !== undefined) throw Error('Usage: nightshift preflight --id <shift>');
    const { plan, pending, worstCents, spentCents, limitCents, retryHeadroomCents } = preflightChronoShift(id, process.env.NIGHTSHIFT_TIRION);
    console.log(JSON.stringify({ queued: plan.tasks.length, reservedForHourSix: plan.tasks.length - plan.lateFrom!, pending, worstCents, spentCents, limitCents, retryHeadroomCents }));
    return;
  }
  if (command === 'export') {
    if (flag !== '--id' || !id || drill !== undefined) throw Error('Usage: nightshift export --id <shift>');
    console.log(exportShift(id));
    return;
  }
  if (command === 'shift' || command === 'report') {
    const chronoMode = command === 'shift' && (drill === '--chrono-local' || drill === '--chrono-azure' || drill === '--chrono-azure-probe')
      ? drill === '--chrono-local' ? 'chrono-local' : drill === '--chrono-azure' ? 'chrono-azure' : 'chrono-azure-probe'
      : undefined;
    if (flag !== '--id' || !id || rest.length || (drill !== undefined && !chronoMode)) throw Error('Usage: nightshift <shift|report> --id <shift> [--chrono-local|--chrono-azure|--chrono-azure-probe]');
    if (chronoMode) await runChronoShift(id, { mode: chronoMode, executable: process.env.NIGHTSHIFT_TIRION });
    else if (command === 'shift') await runShift(id);
    else console.log(morningReport(id));
    return;
  }
  const chrono = command === 'run-one' && ['--chrono-fixture', '--chrono-headless', '--chrono-test', '--chrono-azure'].includes(drill ?? '');
  if (chrono && (rest.length !== 2 || rest[0] !== '--issue' || rest[1] !== chronoIssue)) throw Error('Chrono issue is not allowlisted');
  const liveAzure = chrono && drill === '--chrono-azure';
  const isM2Drill = command === 'run-one' && ['--drill-fix', '--drill-test', '--drill-slow'].includes(drill ?? '');
  if (!id || flag !== '--id' || (!chrono && rest.length) || (drill !== undefined && !chrono && !isM2Drill && (command !== 'start' || drill !== '--drill-pause'))) {
    throw Error('Usage: nightshift <run-one|start|status> --id <case>');
  }
  const dir = caseDir(id);
  let executable = chrono && drill === '--chrono-headless' ? requireCappedTransport(join(dir, 'items', id, 'a1')) : undefined;
  if (liveAzure) {
    executable = process.env.NIGHTSHIFT_TIRION;
    if (!executable || !isAbsolute(executable) || basename(executable) !== 'tirion') throw Error('Azure start blocked: NIGHTSHIFT_TIRION must be an absolute path to tirion');
    accessSync(executable, constants.X_OK);
  }
  const modePath = join(dir, 'mode.json');
  if (command === 'status') {
    for (const task of ['m2-local', 'chrono-fixture', 'chrono-headless', 'chrono-test', 'chrono-azure'].includes(load<string>(modePath) ?? '') ? [id] : tasks) console.log(`${task}: ${load(join(itemDir(dir, task), 'done.json')) ? 'offline-complete' : 'open'}`);
    return;
  }
  if (command !== 'start' && command !== 'run-one') throw Error('Unknown command');
  const release = claim(dir);
  try {
    if (load(join(dir, 'shift.json')) !== undefined) throw Error('Case already belongs to a shift');
    const mode = load(modePath);
    if (mode === 'chrono-azure') throw Error('Azure case already started; replay is disabled');
    if (chrono || mode === 'chrono-fixture' || mode === 'chrono-headless' || mode === 'chrono-test') {
      const selected = chrono ? drill!.slice(2) : mode;
      const approvedTransition = mode === 'chrono-test' && selected === 'chrono-headless' && Boolean(executable);
      if (mode && mode !== selected && !approvedTransition) throw Error('Case already belongs to another mode');
      if (selected === 'chrono-headless' && !executable) requireCappedTransport();
      if (!mode) save(modePath, selected);
      const item = itemDir(dir, id);
      if (selected === 'chrono-test') {
        await runChronoAzureTest(item);
        return;
      }
      await runItem(item, id, new ChronoWorker(item, executable, liveAzure ? startLiveChronoAzure : undefined));
      return;
    }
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
    console.error('Nightshift stopped. Check the command and private case state before retrying.');
    process.exitCode = 1;
  });
}
