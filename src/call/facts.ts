import { formatStep, UNKNOWN } from '../report/format.js';
import { isRevision } from '../report/prepare.js';
import type { EventOutcome, ReportEvent, ReportFailure } from '../report/types.js';
import type { RunEvidence } from './evidence.js';

export function isPatch(event: ReportEvent): event is ReportEvent & { revision: string } {
  return event.step_name === 'fix' && event.outcome === 'finished' && isRevision(event.revision);
}

const failureVerbs = new Map<EventOutcome, string>([
  ['failed', 'failed'], ['reject', 'was rejected'], ['needs_human', 'needs a human'],
]);

/** Prefer the summary's description when it and the log cite the same event. */
export function failingItems({ summary, events }: RunEvidence): ReportFailure[] {
  const items = new Map<string, ReportFailure>();
  if (Array.isArray(summary?.failures)) {
    for (const item of summary.failures) {
      if (typeof item?.event_id === 'string' && typeof item.summary === 'string') {
        items.set(item.event_id, item);
      }
    }
  }
  for (const event of events) {
    const verb = failureVerbs.get(event.outcome);
    if (!verb || items.has(event.event_id)) continue;
    const step = formatStep(event.step, event.step_name) ?? 'task';
    items.set(event.event_id, {
      event_id: event.event_id,
      summary: `Task ${event.task_id || UNKNOWN}: ${step} ${verb}`,
    });
  }
  return [...items.values()];
}

export function latestGates(events: ReportEvent[]): ReportEvent[] {
  const gates = new Map<string, ReportEvent>();
  for (const event of events) {
    if (event.step_name === 'gate') gates.set(event.task_id, event);
  }
  return [...gates.values()];
}

export function drillPrefix({ summary }: RunEvidence): string {
  return summary?.kind === 'drill' ? 'Drill (test run): ' : '';
}
