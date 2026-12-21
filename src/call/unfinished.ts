import { formatStep } from '../report/format.js';
import type { ReportEvent } from '../report/types.js';
import type { RunEvidence } from './evidence.js';
import { missingEventLog } from './facts.js';
import { taskNumbers } from './story.js';

export type UnfinishedTask = { task: string; number: number; last: ReportEvent };

export function unfinishedTasks({ events, notices }: RunEvidence): UnfinishedTask[] {
  if (missingEventLog(notices)) return [];
  const lastByTask = new Map<string, ReportEvent>();
  const finalized = new Set<string>();
  for (const event of events) {
    if (event.process_change === true) continue;
    const task = event.task_id;
    const startsTask = event.step === null && event.outcome === 'started';
    if (startsTask || lastByTask.has(task)) lastByTask.set(task, event);
    if (event.step_name === 'finalize' && event.outcome === 'finished') finalized.add(task);
  }

  const unfinished: UnfinishedTask[] = [];
  for (const [task, number] of taskNumbers(events)) {
    const last = lastByTask.get(task);
    if (last && !finalized.has(task)) unfinished.push({ task, number, last });
  }
  return unfinished;
}

export function unfinishedLine({ task, number, last }: UnfinishedTask): string {
  const step = formatStep(last.step, last.step_name);
  const when = last.outcome === 'started' && step !== null ? 'during' : 'after';
  return `Task ${number} (${task}) stopped ${when} ${step ?? 'its start'} (${last.event_id})`;
}
