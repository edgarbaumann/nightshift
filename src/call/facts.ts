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

export function isUnfinishedFix(event: ReportEvent): boolean {
  return event.step_name === 'fix' && failureVerbs.has(event.outcome);
}

const completed = new Set<EventOutcome>(['finished', 'accept', 'reject', 'blocked']);

export function isFinishedStep(event: ReportEvent): boolean {
  return event.process_change !== true && typeof event.step === 'number' && completed.has(event.outcome);
}

export function evidenceLink(url: string | null): string {
  return typeof url === 'string' && /^https?:\/\//i.test(url) && URL.canParse(url) ? ` · ${url}` : '';
}

export function recordedFailures(summary: RunEvidence['summary']): ReportFailure[] {
  if (!Array.isArray(summary?.failures)) return [];
  return summary.failures.filter((item) => typeof item?.event_id === 'string' && typeof item.summary === 'string');
}

function describeFailure(event: ReportEvent, verb: string): string {
  const step = formatStep(event.step, event.step_name) ?? 'task';
  return `Task ${event.task_id || UNKNOWN}: ${step} ${verb}`;
}

/** Prefer the summary's description when it and the log cite the same event. */
export function failingItems({ summary, events }: RunEvidence, describe = describeFailure): ReportFailure[] {
  const items = new Map<string, ReportFailure>();
  for (const item of recordedFailures(summary)) items.set(item.event_id, item);
  for (const event of events) {
    const verb = failureVerbs.get(event.outcome);
    if (!verb || items.has(event.event_id)) continue;
    items.set(event.event_id, { event_id: event.event_id, summary: describe(event, verb) });
  }
  return [...items.values()];
}

export function describeFailures(evidence: RunEvidence): ReportFailure[] {
  const numbers = taskNumbers(evidence.events);
  const events = new Map(evidence.events.map(event => [event.event_id, event]));
  return failingItems(evidence).map(item => {
    const task = events.get(item.event_id)?.task_id;
    const number = task && numbers.get(task);
    const prefix = `Task ${task}:`;
    if (!number || !item.summary.startsWith(prefix)) return item;
    return { ...item, summary: `Task ${number}:${item.summary.slice(prefix.length)}` };
  });
}

export function taskNumbers(events: ReportEvent[]): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const event of events) {
    if (event.process_change === true || !event.task_id || numbers.has(event.task_id)) continue;
    numbers.set(event.task_id, numbers.size + 1);
  }
  return numbers;
}

export function failureLines(items: ReportFailure[]): string {
  return items.map((item) => `${item.summary} (${item.event_id}).`).join(' ');
}

export function restartIds(events: ReportEvent[]): string[] {
  return events.filter((event) => event.process_change === true).map((event) => event.event_id);
}

export function restartDetail(ids: string[]): string {
  const frequency = ids.length === 1 ? 'once' : `${ids.length} times`;
  return `process restarted ${frequency} (${ids.join(', ')}).`;
}

export function reusedIds(events: ReportEvent[]): string[] {
  return events.filter((event) => event.outcome === 'reused').map((event) => event.event_id);
}

export function quantity(count: number, noun: string, plural = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : plural}`;
}

export function missingEventLog(notices: string[]): boolean {
  return notices.some((notice) => notice.startsWith('events.jsonl '));
}

export function gateResult(outcome: EventOutcome) {
  if (outcome === 'finished') return 'passed';
  if (outcome === 'failed' || outcome === 'reject') return 'failed';
  if (outcome === 'blocked') return 'blocked';
  return UNKNOWN;
}

export function gateLine(event: ReportEvent): string {
  const status = gateResult(event.outcome);
  const result = status === 'blocked' ? 'not run, blocked' : status;
  const link = evidenceLink(event.evidence);
  return `Task ${event.task_id || UNKNOWN}: quality gate ${result} (${event.event_id})${link}.`;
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
