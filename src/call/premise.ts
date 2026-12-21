import type { Answer, Topic } from './answer.js';
import type { RunEvidence } from './evidence.js';
import {
  drillPrefix, failingItems, failureLines, gateLine, gateResult, latestGates, quantity, restartDetail, restartIds,
} from './facts.js';

export const PREMISE_PREFIX = 'That premise does not match the evidence: ';

function correction(evidence: RunEvidence, topic: Topic, text: string, sources: string[]): Answer {
  return { topic, known: true, text: drillPrefix(evidence) + PREMISE_PREFIX + text, sources };
}

function checkGate(evidence: RunEvidence): Answer | null {
  const gates = latestGates(evidence.events);
  const notPassed = gates.filter((event) => gateResult(event.outcome) !== 'passed');
  if (!notPassed.length) return null;
  const passed = gates.length - notPassed.length;
  const text = `${passed} of ${quantity(gates.length, 'quality gate')} passed. ${notPassed.map(gateLine).join(' ')}`;
  return correction(evidence, 'gate', text, gates.map((event) => event.event_id));
}

function checkMerge(evidence: RunEvidence): Answer | null {
  if (evidence.summary?.merged !== 0) return null;
  return correction(evidence, 'changes', 'nothing was merged (summary.merged is 0).', ['summary.merged']);
}

function checkFailures(evidence: RunEvidence): Answer | null {
  const items = failingItems(evidence);
  if (!items.length) return null;
  const text = `${quantity(items.length, 'thing')} went wrong. ${failureLines(items)}`;
  return correction(evidence, 'failures', text, items.map((item) => item.event_id));
}

function checkRestart(evidence: RunEvidence): Answer | null {
  const ids = restartIds(evidence.events);
  if (!ids.length) return null;
  return correction(evidence, 'recovery', `the ${restartDetail(ids)}`, ids);
}

export function checkPremise(evidence: RunEvidence, question: string): Answer | null {
  const text = question.trim().toLowerCase().replaceAll('’', "'");
  if (!/^(why|how come|warum|wieso|weshalb)\b/.test(text)) return null;
  const negated = /n't|\bnot\b|\bnever\b|\bnicht\b|\bkein/.test(text);
  const denied = negated || /\bno\b|\bwithout\b/.test(text);

  if (!negated && /gate|sonar|quality/.test(text) && /pass|green|succeed|bestanden|grün/.test(text)) {
    return checkGate(evidence);
  }
  if (!negated && text.includes('merge')) return checkMerge(evidence);
  const everything = !negated && /everything|all tasks|all fixes|alles/.test(text);
  if (everything || /nothing (went wrong|failed)|no (errors?|problems?)|nichts (ging )?schief/.test(text)) {
    return checkFailures(evidence);
  }
  if (denied && /crash|restart|neustart|abstürz|absturz/.test(text)) return checkRestart(evidence);
  return null;
}
