import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { chronoBase, chronoDockerImage, chronoDockerVolume, ChronoWorker, singleChronoFinding, type ChronoFinding } from './chrono.js';
import { readChronoAzureSettings, startLiveChronoAzure } from './chrono-forwarder.js';
import { chronoAzureMaxRequests, LocalAzureAdapter } from './azure-local.js';
import { assertRetryBudget, chronoRepairDirectory } from './chrono-recovery.js';
import { checkChronoQueue, chronoLimitCents, chronoMaxTaskCents, chronoRequestCents, planChronoQueue } from './chrono-queue.js';
import { askAgent, reporterAgent } from './omega-agents.js';
import { chronoReporterInput } from './shift-export.js';
import { hostTool } from './host-tools.js';
import { caseDir, itemDir, load, outcome, save } from './state.js';
import { readShift, runShift, type Clock, type ShiftPlan } from './shift.js';
import { runItem } from './workflow.js';

// SonarQube Cloud: edgarbaumann_nightshift-chrono, master, pinned analysed commit.
export const chronoShiftFindings: ChronoFinding[] = [
  { ...singleChronoFinding },
  { id: 'AaKQY8soKEsU7_AKKv5K', base: chronoBase, file: 'src/locales/ko/parsers/KOTimeExpressionParser.ts', line: 33, column: 71, parser: 'parseInt' },
  { id: 'AaKQY8zRKEsU7_AKKv7u', base: chronoBase, file: 'src/common/parsers/ISOFormatParser.ts', line: 60, column: 50, parser: 'parseInt' },
];

export function chronoOutstandingReserve(dir: string, pending: readonly ChronoFinding[]) {
  let reserve = existsSync(join(dir, 'morning-summary.json')) ? 0 : chronoRequestCents;
  for (const task of pending) {
    const item = itemDir(dir, task.id);
    if (outcome(item, 'verify') !== undefined) continue;
    if (outcome(item, 'fix') !== undefined || existsSync(join(item, chronoRepairDirectory))) {
      reserve += 2 * chronoRequestCents; // Remaining independent review; a2 is charged to retry headroom.
    } else {
      reserve += chronoMaxTaskCents - (outcome(item, 'prepare') !== undefined ? chronoRequestCents : 0);
    }
  }
  return reserve;
}

const terminalTasks = (id: string) => new Set(readShift(id)?.events
  .filter(event => event.kind === 'task-completed' || event.kind === 'task-failed').map(event => event.task));

function requireTirion(executable?: string): asserts executable is string {
  if (!executable || !isAbsolute(executable) || basename(executable) !== 'tirion') {
    throw Error('Chrono shift requires an absolute path to tirion');
  }
  accessSync(executable, constants.X_OK);
}

export function preflightChronoShift(id: string, executable?: string) {
  requireTirion(executable);
  readChronoAzureSettings(); // Validate configuration only; never retrieve a key here.
  hostTool('az');
  const docker = hostTool('docker');
  const dir = caseDir(id);
  if (load(join(dir, 'mode.json')) !== undefined) throw Error('Case already belongs to run-one');
  const prior = readShift(id);
  const path = process.env.NIGHTSHIFT_CHRONO_QUEUE;
  if (!prior && (!path || !isAbsolute(path))) throw Error('Set NIGHTSHIFT_CHRONO_QUEUE to the absolute path of a reviewed Sonar queue');
  const plan = prior?.plan ?? planChronoQueue(load(path!));
  if (plan.mode !== 'chrono-azure' || plan.lateFrom === undefined) throw Error('Use a new shift ID for the scoring queue');
  checkChronoQueue(plan);
  const done = terminalTasks(id);
  const pending = plan.tasks.filter(task => !done.has(task.id));
  const budgetPath = join(dir, 'azure-budget.json');
  const budget = existsSync(budgetPath) ? new LocalAzureAdapter(budgetPath).snapshot() : null;
  const worstCents = chronoOutstandingReserve(dir, pending);
  const retryHeadroomCents = (budget?.limitCents ?? chronoLimitCents) - (budget?.spentCents ?? 0) - (budget?.reservedCents ?? 0) - worstCents;
  if (retryHeadroomCents < 0) throw Error('Remaining first attempts and reporter do not fit the shared Azure budget');
  for (const [kind, name] of [['image', chronoDockerImage], ['volume', chronoDockerVolume]]) {
    execFileSync(docker, [kind, 'inspect', name], { stdio: 'ignore', timeout: 15_000 });
  }
  return { plan, pending: pending.length, worstCents, spentCents: budget?.spentCents ?? 0,
    limitCents: budget?.limitCents ?? chronoLimitCents, retryHeadroomCents };
}

export async function runChronoShift(id: string, {
  mode, executable, clock, minutes, beforeLocalReply,
}: { mode: ShiftPlan['mode']; executable?: string; clock?: Clock; minutes?: number;
  beforeLocalReply?: (request: number) => Promise<void> }) {
  requireTirion(executable);
  if (beforeLocalReply && mode !== 'chrono-local') throw Error('Reply hook is only available in chrono-local');
  const budgetPath = join(caseDir(id), 'azure-budget.json');
  const plan = mode === 'chrono-azure' ? preflightChronoShift(id, executable).plan : { mode, tasks: chronoShiftFindings };
  if (mode === 'chrono-azure' && !existsSync(budgetPath)) save(budgetPath, { limitCents: chronoLimitCents, reservedCents: 0, spentCents: 0, requests: 0 });
  const adapter = new LocalAzureAdapter(budgetPath);
  const budget = mode === 'chrono-azure' ? adapter : undefined;
  await runShift(id, {
    clock, minutes, plan, budget: budget && (() => budget.snapshot()),
    beforeWork: async () => {
      if (mode === 'chrono-azure-probe') return;
      const settled = await adapter.settleAbandoned();
      if (settled) console.error(`settled ${settled} cents of interrupted reservations as spent`);
    },
    work: async (dir, task, recordRetry) => {
      const worker = new ChronoWorker(dir, executable, mode === 'chrono-local' ? undefined : startLiveChronoAzure,
        plan.tasks.find(finding => finding.id === task)!, budgetPath, mode === 'chrono-local', beforeLocalReply);
      if (mode !== 'chrono-azure-probe') {
        await worker.recoverFix(() => {
          if (budget) {
            const done = terminalTasks(id);
            const remaining = plan.tasks.filter(finding => !done.has(finding.id));
            assertRetryBudget(budget.snapshot(), chronoOutstandingReserve(caseDir(id), remaining), chronoAzureMaxRequests * chronoRequestCents);
          } else {
            assertRetryBudget(adapter.snapshot(), 0, 3 * chronoRequestCents);
          }
        }, recordRetry);
      }
      await runItem(dir, task, worker);
    },
  });
  const summary = join(caseDir(id), 'morning-summary.json');
  if (budget && !existsSync(summary) && readShift(id)?.events.at(-1)?.kind === 'closed') {
    const forwarder = await startLiveChronoAzure(budget);
    try {
      const text = await askAgent({ url: `${forwarder.url}/openai/v1`, token: forwarder.token }, reporterAgent, chronoReporterInput(id), []);
      save(summary, { agent: reporterAgent.id, text });
    } catch (error) {
      console.error(`morning reporter failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally { await forwarder.close(); }
  }
}
