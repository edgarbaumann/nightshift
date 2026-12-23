import { formatDuration, isCount, parseTimestamp } from '../report/format.js';
import type { ReportEvent } from '../report/types.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, isPatch, missingEventLog, quantity } from './facts.js';
import { withNextStepClaims } from './nextstep.js';

export type CheckResult = {
  check: string;
  status: 'match' | 'mismatch' | 'unchecked';
  text: string;
  sources: string[];
};

const keywords = [
  'match the log', 'matches the log', 'fact-check', 'fact check', 'factcheck',
  'consistent', 'cross-check', 'cross check', 'stimmt der bericht', 'stimmt das',
];

export function isCrossCheckQuestion(question: string): boolean {
  const text = question.trim().toLowerCase();
  return keywords.some((keyword) => text.includes(keyword));
}

function unchecked(check: string, text: string): CheckResult {
  return { check, status: 'unchecked', text, sources: [] };
}

type Summary = RunEvidence['summary'];

function checkCount(
  summary: Summary, events: ReportEvent[] | null, check: 'restarts' | 'proposed' | 'attempts',
  label: string, noun: string, include: (event: ReportEvent) => boolean,
): CheckResult {
  const expected = summary?.[check];
  const field = `summary.${check}`;
  if (!isCount(expected)) return unchecked(check, `${label}: ${field} is unknown.`);
  if (!events) return unchecked(check, `${label}: the event log is incomplete.`);
  const ids = events.filter(include).map((event) => event.event_id);
  const sources = [field, ...ids];
  const claim = `${label}: ${field} is ${expected}`;
  if (expected === ids.length) {
    return { check, status: 'match', text: `${claim} and the event log shows ${ids.length}.`, sources };
  }
  const actual = quantity(ids.length, noun, check === 'proposed' ? 'finished patches' : undefined);
  return { check, status: 'mismatch', text: `${claim}, but the event log shows ${actual}.`, sources };
}

const funnelPairs = [
  ['proposed', 'verified'], ['verified', 'merged'], ['merged', 'confirmed_fixed'],
] as const;

function checkFunnel(summary: Summary): CheckResult {
  const sources = new Set<string>();
  for (const [a, b] of funnelPairs) {
    const before = summary?.[a];
    const after = summary?.[b];
    if (!isCount(before) || !isCount(after)) continue;
    if (after > before) {
      return {
        check: 'funnel', status: 'mismatch', sources: [`summary.${a}`, `summary.${b}`],
        text: `Funnel: summary.${b} (${after}) is more than summary.${a} (${before}).`,
      };
    }
    sources.add(`summary.${a}`).add(`summary.${b}`);
  }
  if (!sources.size) return unchecked('funnel', 'Funnel: the counts are unknown.');
  return {
    check: 'funnel', status: 'match', sources: [...sources],
    text: 'Funnel: proposed ≥ verified ≥ merged ≥ confirmed fixed holds.',
  };
}

function checkDuration(summary: Summary): CheckResult {
  const start = parseTimestamp(summary?.started_at);
  const end = parseTimestamp(summary?.ended_at);
  const duration = summary?.duration_ms;
  if (!start || !end || !isCount(duration)) {
    return unchecked('duration', 'Duration: start, end or duration is unknown.');
  }
  const elapsed = end.getTime() - start.getTime();
  const matches = Math.abs(duration - elapsed) <= 1000;
  const text = matches
    ? `Duration: ${formatDuration(duration)} matches the start and end times.`
    : `Duration: summary.duration_ms is ${formatDuration(duration)}, but start to end is ${formatDuration(elapsed)}.`;
  return {
    check: 'duration', status: matches ? 'match' : 'mismatch', text,
    sources: ['summary.duration_ms', 'summary.started_at', 'summary.ended_at'],
  };
}

function checkReferences(summary: Summary, ids: Set<string>, complete: boolean): CheckResult {
  const failures = Array.isArray(summary?.failures) ? summary.failures : [];
  const named = [...failures, summary?.next_action].map((item) => item?.event_id);
  const sources = [...new Set(named.filter((id): id is string => typeof id === 'string' && id !== ''))];
  if (!sources.length) return unchecked('references', 'References: the summary names no events.');
  const missing = sources.filter((id) => !ids.has(id));
  if (!missing.length) {
    const text = sources.length === 1
      ? 'References: the event named in the summary exists.'
      : `References: all ${sources.length} events named in the summary exist.`;
    return { check: 'references', status: 'match', sources, text };
  }
  if (!complete) return unchecked('references', 'References: the event log is incomplete.');
  const noun = missing.length === 1 ? 'event' : 'events';
  return {
    check: 'references', status: 'mismatch', sources: missing,
    text: `References: the summary names ${missing.join(', ')}, but the event log has no such ${noun}.`,
  };
}

function checkEventIds(ids: Set<string>, duplicates: Set<string>, complete: boolean): CheckResult {
  if (duplicates.size) {
    const sources = [...duplicates];
    const verb = sources.length === 1 ? 'appears' : 'appear';
    return {
      check: 'event_ids', status: 'mismatch', sources,
      text: `Event IDs: ${sources.join(', ')} ${verb} more than once.`,
    };
  }
  if (!complete) return unchecked('event_ids', 'Event IDs: the event log is incomplete.');
  if (!ids.size) return unchecked('event_ids', 'Event IDs: the event log is empty.');
  return {
    check: 'event_ids', status: 'match', sources: [...ids],
    text: ids.size === 1 ? 'Event IDs: the only ID is unique.' : `Event IDs: all ${ids.size} are unique.`,
  };
}

export function crossCheck({ summary, events, unreadable, notices }: RunEvidence): CheckResult[] {
  const complete = unreadable === 0 && !missingEventLog(notices);
  const countable = complete ? events : null;
  const ids = new Set<string>();
  const duplicates = new Set<string>();
  for (const { event_id } of events) {
    if (ids.has(event_id)) duplicates.add(event_id);
    ids.add(event_id);
  }
  return [
    checkCount(summary, countable, 'restarts', 'Restarts', 'process change', (event) => event.process_change === true),
    checkCount(summary, countable, 'proposed', 'Patches', 'finished patch', isPatch),
    checkCount(summary, countable, 'attempts', 'Attempts', 'task start',
      (event) => event.step === null && event.outcome === 'started' && !event.process_change),
    checkFunnel(summary),
    checkDuration(summary),
    checkReferences(summary, ids, complete),
    checkEventIds(ids, duplicates, complete),
  ];
}

function describeChecks(mismatches: CheckResult[], passed: CheckResult[]): string {
  if (mismatches.length) {
    const count = quantity(mismatches.length, 'mismatch', 'mismatches');
    const details = mismatches.map((result) => result.text).join(' ');
    return `${count} between the summary and the event log. ${details} ${quantity(passed.length, 'other check')} passed.`;
  }
  const total = `${quantity(passed.length, 'check')} passed.`;
  const compared = passed.some(({ check }) => check !== 'funnel' && check !== 'duration' && check !== 'event_ids');
  return compared ? `The summary matches the event log: ${total}` : total;
}

export function crossCheckAnswer(evidence: RunEvidence): Answer {
  if (!evidence.summary) {
    return {
      topic: null, known: false, sources: [],
      text: 'summary.json is missing or unreadable, so there is nothing to check.',
    };
  }
  const results = crossCheck(evidence);
  const mismatches = results.filter((result) => result.status === 'mismatch');
  const passed = results.filter((result) => result.status === 'match');
  const skipped = results.length - mismatches.length - passed.length;
  let text = drillPrefix(evidence) + describeChecks(mismatches, passed);
  if (skipped) text += ` ${skipped} not checked because values are unknown.`;
  const sources = [...new Set([...mismatches, ...passed].flatMap((result) => result.sources))];
  const reply = withNextStepClaims(evidence, { text, sources }, 'But the next step text');
  return { topic: null, known: true, ...reply };
}
