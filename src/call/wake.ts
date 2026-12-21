import { formatUsd, UNKNOWN } from '../report/format.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import {
  drillPrefix, failingItems, gateResult, latestGates, missingEventLog, quantity, restartIds,
} from './facts.js';
import { unfinishedTasks } from './unfinished.js';

export const WAKE_RULE = 'I only wake you when a step needs a person, the process restarts three times or more, or the budget runs out.';

const patterns = [
  /\bwake\b/, /\bwoken\b/, /\bwoke\b/, /\bwecken\b/, /\bgeweckt\b/, /\burgent\b/, /\bdringend\b/,
];

export function isWakeQuestion(question: string): boolean {
  const text = question.trim().toLowerCase();
  return patterns.some((pattern) => pattern.test(text));
}

type Detail = Pick<Answer, 'text' | 'sources'>;
type Cost = Detail & { exhausted: boolean };

function costDetail({ summary }: RunEvidence): Cost {
  const spent = summary?.cost_usd?.spent;
  const budget = summary?.cost_usd?.budget;
  const spentText = formatUsd(spent);
  const budgetText = formatUsd(budget);
  if (typeof spent !== 'number' || typeof budget !== 'number' || spentText === UNKNOWN || budgetText === UNKNOWN) {
    return { text: 'the cost was not recorded', sources: [], exhausted: false };
  }
  return {
    text: `${spentText} of ${budgetText} spent`, sources: ['summary.cost_usd'], exhausted: spent >= budget,
  };
}

function wakeReasons({ events }: RunEvidence, restarts: string[], cost: Cost): Detail {
  const steps = events.filter((event) => event.process_change !== true && event.outcome === 'needs_human')
    .map((event) => event.event_id);
  const reasons: string[] = [];
  const sources: string[] = [];
  if (steps.length) {
    reasons.push(`${quantity(steps.length, 'step')} needed a person (${steps.join(', ')})`);
    sources.push(...steps);
  }
  if (restarts.length >= 3) {
    reasons.push(`the process restarted ${restarts.length} times (${restarts.join(', ')})`);
    sources.push(...restarts);
  }
  if (cost.exhausted) {
    reasons.push(`the budget ran out: ${cost.text}`);
    sources.push(...cost.sources);
  }
  return { text: reasons.join('; '), sources };
}

function morningItems(evidence: RunEvidence): Detail {
  const failures = failingItems(evidence).map((item) => item.event_id);
  const unfinished = unfinishedTasks(evidence).map(({ last }) => last.event_id);
  const gates = latestGates(evidence.events);
  const notPassed = gates.filter((gate) => gateResult(gate.outcome) !== 'passed').map((gate) => gate.event_id);
  const items: string[] = [];
  if (failures.length) items.push(`${quantity(failures.length, 'failure')} recorded (${failures.join(', ')})`);
  if (unfinished.length) items.push(`${quantity(unfinished.length, 'task')} did not finish (${unfinished.join(', ')})`);
  if (notPassed.length) {
    const total = quantity(gates.length, 'quality gate');
    items.push(`${notPassed.length} of ${total} did not pass (${notPassed.join(', ')})`);
  }
  return { text: items.join('; ') || 'nothing waits for you', sources: [...failures, ...unfinished, ...notPassed] };
}

export function wakeAnswer(evidence: RunEvidence): Answer {
  const prefix = drillPrefix(evidence);
  if (missingEventLog(evidence.notices)) {
    const text = prefix + 'The event log is missing, so I cannot tell whether you should have been woken.';
    return { topic: null, known: false, text, sources: [] };
  }
  const restarts = restartIds(evidence.events);
  const cost = costDetail(evidence);
  const reasons = wakeReasons(evidence, restarts, cost);
  if (reasons.text) {
    const text = `${prefix}Yes, you should have been woken: ${reasons.text}.`;
    return { topic: null, known: true, text, sources: reasons.sources };
  }
  const restartText = restarts.length ? `${quantity(restarts.length, 'restart')} (${restarts.join(', ')})` : 'no restart';
  const morning = morningItems(evidence);
  const text = `${prefix}No, you could sleep. ${WAKE_RULE} Tonight: no step needed a person, ${restartText}, ${cost.text}. ` +
    `For this morning: ${morning.text}.`;
  const sources = [...new Set([...restarts, ...cost.sources, ...morning.sources])];
  return { topic: null, known: true, text, sources };
}
