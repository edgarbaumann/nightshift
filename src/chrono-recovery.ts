import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { outcome } from './state.js';

export const chronoRetryDirectory = 'repair-process-a2';
export const chronoRepairDirectory = 'repair-process';

export class ChronoRecoveryBlocked extends Error {}
export class ChronoRetryFailed extends Error {}

export async function recoverChronoFix(item: string, hooks: {
  stop: (attempt: string) => Promise<unknown>;
  reuse?: (attempt: string) => boolean;
  allow: () => void;
  reset: () => void;
  record: () => void;
}): Promise<string | undefined> {
  const first = join(item, chronoRepairDirectory);
  if (outcome(item, 'fix') !== undefined || !existsSync(first)) return;
  const second = join(item, chronoRetryDirectory);
  const exhausted = existsSync(second);
  const interrupted = exhausted ? second : first;
  try { await hooks.stop(interrupted); }
  catch { throw new ChronoRecoveryBlocked('Cannot resume Chrono fix: stale process group ownership or exit could not be proven'); }
  try { if (hooks.reuse?.(interrupted)) return; }
  catch { throw new ChronoRecoveryBlocked('Cannot resume Chrono fix: the existing repair commit could not be verified'); }
  if (exhausted) throw new ChronoRetryFailed('Chrono fix a2 was also interrupted; no third attempt');
  hooks.allow();
  try { hooks.reset(); }
  catch { throw new ChronoRecoveryBlocked('Cannot resume Chrono fix: the isolated clone could not be restored to its pinned base'); }
  hooks.record();
  return second;
}

export function assertRetryBudget(budget: { limitCents: number; spentCents: number; reservedCents: number },
  firstAttemptReserve: number, retryCents: number) {
  if (budget.spentCents + budget.reservedCents + firstAttemptReserve + retryCents > budget.limitCents) {
    throw new ChronoRetryFailed('Chrono fix retry budget exhausted; reserved capacity for remaining findings and reporter was not spent');
  }
}
