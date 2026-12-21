import { formatStep, formatUsd, isCount, UNKNOWN } from '../report/format.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, gateResult, latestGates, missingEventLog, quantity } from './facts.js';
import { taskNumbers } from './story.js';

export type BlindSpot = { what: string; source: string };

const patterns = [
  /\b(don't|do not|can't|cannot) you (know|tell|see)\b/,
  /\byou (don't|do not|can't|cannot|not) (know|tell|see)\b/,
  /\bblind spots?\b/,
  /\bunknowns?\b/,
  /\bmissing\b/,
  /\bweißt du nicht\b/,
  /\bunbekannt\b/,
  /\blücke/,
];

export function isBlindSpotQuestion(question: string): boolean {
  const text = question.trim().toLowerCase().replaceAll('’', "'");
  return patterns.some((pattern) => pattern.test(text));
}

function summarySpots(summary: RunEvidence['summary']): BlindSpot[] {
  if (!summary) {
    return [{ what: 'what the summary records: kind, times, counts and cost', source: 'summary.json' }];
  }
  const spots: BlindSpot[] = [];
  function add(field: string, what: string) {
    spots.push({ what, source: `summary.${field}` });
  }
  if (!isCount(summary.duration_ms)) add('duration_ms', 'how long the shift ran');
  if (!isCount(summary.interventions)) add('interventions', 'how often a person stepped in');
  if (!Array.isArray(summary.gaps)) add('gaps', 'whether the shift paused');
  if (summary.first_tirion_action == null) add('first_tirion_action', 'when Tirion first acted');
  if (summary.last_tirion_action == null) add('last_tirion_action', 'when Tirion last acted');
  if (!Array.isArray(summary.failures)) add('failures', 'which failures the summary counts');
  if (!isCount(summary.merged)) add('merged', 'how many fixes were merged');
  if (!isCount(summary.confirmed_fixed)) add('confirmed_fixed', 'how many fixes were confirmed');
  if (formatUsd(summary.cost_usd?.spent) === UNKNOWN) add('cost_usd.spent', 'what the night cost');
  if (summary.next_action == null) add('next_action', 'what to do next');
  return spots;
}

function taskLabel(number: number | undefined): string {
  return number === undefined ? 'an unknown task' : `task ${number}`;
}

function eventSpots({ events, notices, unreadable }: RunEvidence): BlindSpot[] {
  if (missingEventLog(notices)) return [{ what: 'what happened step by step', source: 'events.jsonl' }];
  const spots: BlindSpot[] = [];
  if (unreadable > 0) {
    spots.push({ what: `what ${quantity(unreadable, 'line')} of the event log say`, source: 'events.jsonl' });
  }
  const numbers = taskNumbers(events);
  for (const event of events) {
    if (event.outcome !== 'unknown' || event.step_name === 'gate') continue;
    const step = formatStep(event.step, event.step_name) ?? 'the task';
    const task = taskLabel(numbers.get(event.task_id));
    spots.push({ what: `how ${step} of ${task} ended`, source: event.event_id });
  }
  for (const gate of latestGates(events)) {
    if (gateResult(gate.outcome) !== UNKNOWN) continue;
    const task = taskLabel(numbers.get(gate.task_id));
    spots.push({ what: `the quality gate result for ${task}`, source: gate.event_id });
  }
  return spots;
}

export function blindSpots(evidence: RunEvidence): BlindSpot[] {
  return [...summarySpots(evidence.summary), ...eventSpots(evidence)];
}

export function blindSpotAnswer(evidence: RunEvidence): Answer {
  const spots = blindSpots(evidence);
  const prefix = drillPrefix(evidence);
  if (!spots.length) {
    return {
      topic: null, known: true, sources: ['summary.json', 'events.jsonl'],
      text: prefix + 'The evidence covers everything I check: no field I use is empty.',
    };
  }
  const details = spots.map(({ what, source }) => `${what} (${source})`).join('; ');
  const count = quantity(spots.length, 'thing');
  return {
    topic: null, known: true, sources: [...new Set(spots.map((spot) => spot.source))],
    text: `${prefix}${count} the evidence does not tell me: ${details}. Everything else I say names its source.`,
  };
}
