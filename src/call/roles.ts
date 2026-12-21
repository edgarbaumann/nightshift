import type { ReportEvent } from '../report/types.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import {
  drillPrefix, gateResult, isFinishedStep, isPatch, isUnfinishedFix, latestGates, missingEventLog, quantity,
  restartIds, reusedIds,
} from './facts.js';
import { storyFromLines, taskNumbers } from './story.js';

const patterns = [
  /\bwho did\b/, /\bwho was involved\b/, /\broles?\b/, /\bteamwork\b/, /\bwer hat was\b/, /\bwer war beteiligt\b/,
];

export function isRolesQuestion(question: string): boolean {
  const text = question.trim().toLowerCase();
  return patterns.some((pattern) => pattern.test(text));
}

type RoleLine = Pick<Answer, 'text' | 'sources'>;

function eventIds(events: ReportEvent[]): string[] {
  return events.map((event) => event.event_id);
}

function fixLine(events: ReportEvent[]): RoleLine {
  const patches = eventIds(events.filter(isPatch));
  const unfinished = eventIds(events.filter(isUnfinishedFix));
  const parts: string[] = [];
  if (patches.length) parts.push(`${quantity(patches.length, 'patch', 'patches')} (${patches.join(', ')})`);
  if (unfinished.length) {
    parts.push(`${quantity(unfinished.length, 'fix', 'fixes')} did not finish (${unfinished.join(', ')})`);
  }
  return {
    text: `Fix step (Tirion): ${parts.join(', ') || 'no fix recorded'}.`,
    sources: [...patches, ...unfinished],
  };
}

function verifyLine(events: ReportEvent[]): RoleLine | null {
  const decisions = events.filter((event) =>
    event.step_name === 'verify' && (event.outcome === 'accept' || event.outcome === 'reject'));
  if (!decisions.length) return null;
  const sources = eventIds(decisions);
  const accepted = decisions.filter((event) => event.outcome === 'accept').length;
  const rejected = decisions.length - accepted;
  const extra = rejected ? `, ${rejected} rejected` : '';
  return { text: `Verify step: ${accepted} accepted${extra} (${sources.join(', ')}).`, sources };
}

function workflowLine(events: ReportEvent[]): RoleLine {
  const steps = quantity(events.filter(isFinishedStep).length, 'finished step');
  const tasks = quantity(taskNumbers(events).size, 'task');
  const restarts = restartIds(events);
  const reused = reusedIds(events);
  const clauses: string[] = [];
  if (restarts.length) {
    const count = restarts.length === 1 ? 'a restart' : quantity(restarts.length, 'restart');
    clauses.push(`continued after ${count} (${restarts.join(', ')})`);
  }
  if (reused.length) {
    const count = quantity(reused.length, 'finished step');
    const pronoun = reused.length === 1 ? 'it' : 'them';
    clauses.push(`reused ${count} instead of repeating ${pronoun} (${reused.join(', ')})`);
  }
  const details = clauses.length ? `, ${clauses.join(' and ')}` : '';
  return { text: `Workflow (Omega): ${steps} across ${tasks}${details}.`, sources: [...restarts, ...reused] };
}

function qualityGateLine(events: ReportEvent[]): RoleLine {
  const gates = latestGates(events);
  if (!gates.length) return { text: 'Quality gate (SonarQube): no result recorded.', sources: [] };
  const counts = { passed: 0, failed: 0, blocked: 0, unknown: 0 };
  for (const gate of gates) counts[gateResult(gate.outcome)]++;
  const parts = [`${counts.passed} of ${gates.length} passed`];
  if (counts.failed) parts.push(`${counts.failed} failed`);
  if (counts.blocked) parts.push(`${counts.blocked} not run, blocked`);
  if (counts.unknown) parts.push(`${counts.unknown} without a result`);
  const sources = eventIds(gates);
  return { text: `Quality gate (SonarQube): ${parts.join(', ')} (${sources.join(', ')}).`, sources };
}

export function rolesAnswer(evidence: RunEvidence): Answer {
  const { events, notices } = evidence;
  const missing = missingEventLog(notices);
  if (missing || !events.length) {
    const reason = missing ? 'is missing' : 'has no events';
    const text = `${drillPrefix(evidence)}The event log ${reason}, so I cannot say who did what.`;
    return { topic: null, known: false, text, sources: [] };
  }
  const lines = [fixLine(events)];
  const verify = verifyLine(events);
  if (verify) lines.push(verify);
  lines.push(workflowLine(events), qualityGateLine(events));
  return storyFromLines(evidence, lines);
}
