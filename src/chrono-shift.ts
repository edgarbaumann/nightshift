import { accessSync, constants } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { chronoBase, ChronoWorker, singleChronoFinding, type ChronoFinding } from './chrono.js';
import { startLiveChronoAzure } from './chrono-forwarder.js';
import { caseDir } from './state.js';
import { runShift, type Clock, type ShiftPlan } from './shift.js';
import { runItem } from './workflow.js';

// SonarQube Cloud: edgarbaumann_nightshift-chrono, master, pinned analysed commit.
export const chronoShiftFindings: ChronoFinding[] = [
  { ...singleChronoFinding },
  { id: 'AaKQY8soKEsU7_AKKv5K', base: chronoBase, file: 'src/locales/ko/parsers/KOTimeExpressionParser.ts', line: 33, column: 71, parser: 'parseInt' },
  { id: 'AaKQY8zRKEsU7_AKKv7u', base: chronoBase, file: 'src/common/parsers/ISOFormatParser.ts', line: 60, column: 50, parser: 'parseInt' },
];

export async function runChronoShift(id: string, {
  mode, executable, clock, minutes,
}: { mode: ShiftPlan['mode']; executable?: string; clock?: Clock; minutes?: number }) {
  if (!executable || !isAbsolute(executable) || basename(executable) !== 'tirion') {
    throw Error('Chrono shift requires an absolute path to tirion');
  }
  accessSync(executable, constants.X_OK);
  // Every worker opens this same persisted ledger, including after a shift restart.
  const budgetPath = join(caseDir(id), 'azure-budget.json');
  const findings = chronoShiftFindings;
  await runShift(id, {
    clock, minutes, plan: { mode, tasks: findings },
    work: (dir, task) => runItem(dir, task, new ChronoWorker(dir, executable,
      mode === 'chrono-local' ? undefined : startLiveChronoAzure,
      findings.find(finding => finding.id === task)!, budgetPath, mode === 'chrono-local')),
  });
}
