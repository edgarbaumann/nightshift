import {
  formatCount, formatDuration, formatStep, formatTimestamp, formatUsd, isCount, UNKNOWN,
} from '../report/format.js';
import { NO_FAILURES, NO_RESTARTS } from '../report/prepare.js';
import type { EventOutcome, ReportEvent } from '../report/types.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, failingItems, isPatch, latestGates } from './facts.js';

export const TOPICS = ['overview', 'changes', 'failures', 'recovery', 'gate', 'cost', 'next_action'] as const;
export type Topic = typeof TOPICS[number];
export type Answer = { topic: Topic | null; known: boolean; text: string; sources: string[] };

// Matching priority differs from the display order in TOPICS.
const rules: [Topic, string[]][] = [
  ['gate', ['gate', 'sonar', 'quality']],
  ['cost', ['cost', 'spend', 'spent', 'budget', 'money', 'price', 'usd', '$', 'kosten', 'gekostet']],
  ['recovery', ['restart', 'recover', 'crash', 'resume', 'plug', 'kill', 'neustart', 'absturz']],
  ['failures', ['fail', 'error', 'wrong', 'broke', 'problem', 'reject', 'fehler', 'schief']],
  ['next_action', ['next', 'decide', 'decision', 'human', 'todo', 'to do', 'should i', 'entscheid', 'nächst']],
  ['changes', ['change', 'patch', 'fix', 'diff', 'commit', 'geändert', 'änderung']],
  ['overview', ['summar', 'overview', 'how did', 'how was', 'night', 'what happened', 'status', 'nacht', 'überblick']],
];

export function classifyQuestion(question: string): Topic | null {
  const text = question.trim().toLowerCase();
  for (const [topic, keywords] of rules) {
    if (keywords.some((keyword) => text.includes(keyword))) return topic;
  }
  return null;
}

type Reply = Pick<Answer, 'text' | 'sources'>;

function quantity(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function timelineCounts({ events, notices }: RunEvidence): string {
  if (notices.some((notice) => notice.startsWith('events.jsonl '))) return 'unknown tasks, unknown events';
  const tasks = new Set(events.map((event) => event.task_id || ''));
  const count = tasks.has('') ? 'unknown tasks' : quantity(tasks.size, 'task');
  return `${count}, ${quantity(events.length, 'event')}`;
}

function overview(evidence: RunEvidence): Reply {
  const { summary, unreadable } = evidence;
  if (!summary) return { text: 'summary.json is missing or unreadable, so there is no overview.', sources: [] };
  let kind = 'Unknown run';
  if (summary.kind === 'night') kind = 'Night run';
  if (summary.kind === 'drill') kind = 'Drill (test run, not a night run)';
  const span = `${formatTimestamp(summary.started_at)} to ${formatTimestamp(summary.ended_at)}`;
  const lines = [
    `${kind} from ${span} (${formatDuration(summary.duration_ms)}).`,
    `${timelineCounts(evidence)}. Confirmed fixed: ${formatCount(summary.confirmed_fixed)}.`,
  ];
  if (unreadable > 0) lines.push(`${quantity(unreadable, 'event line')} could not be read.`);
  return {
    text: lines.join(' '),
    sources: ['summary.kind', 'summary.started_at', 'summary.ended_at', 'summary.duration_ms', 'summary.confirmed_fixed'],
  };
}

function changes({ events, summary }: RunEvidence): Reply {
  const patches = events.filter(isPatch);
  const sources = patches.map((event) => event.event_id);
  const lines = patches.map((event) =>
    `Task ${event.task_id || UNKNOWN}: patch ${event.revision.slice(0, 7)} (${event.event_id}).`);
  if (!summary && !patches.length) return { text: 'The evidence does not show any patch.', sources };
  if (!patches.length) lines.push('No patch was recorded.');
  if (summary) {
    lines.push(`Proposed ${formatCount(summary.proposed)}, verified ${formatCount(summary.verified)}, ` +
      `merged ${formatCount(summary.merged)}, confirmed fixed ${formatCount(summary.confirmed_fixed)}.`);
    sources.push('summary.proposed', 'summary.verified', 'summary.merged', 'summary.confirmed_fixed');
  }
  return { text: lines.join(' '), sources };
}

function failures(evidence: RunEvidence): Reply {
  const recorded = evidence.summary?.failures;
  const items = failingItems(evidence);
  if (!items.length) {
    if (Array.isArray(recorded) && !recorded.length) return { text: NO_FAILURES, sources: ['summary.failures'] };
    return { text: 'The evidence does not say whether anything failed.', sources: [] };
  }
  const sources = items.map((item) => item.event_id);
  if (Array.isArray(recorded) && recorded.length) sources.unshift('summary.failures');
  const text = items.map((item) => `${item.summary} (${item.event_id}).`).join(' ');
  return { text, sources };
}

function restart(event: ReportEvent): string {
  const step = formatStep(event.step, event.step_name);
  const when = step === null ? 'during' : `at ${step} of`;
  const description = `Process restart ${when} ${event.task_id || UNKNOWN} (${event.event_id})`;
  const previous = event.previous_omega_run_id;
  const current = event.omega_run_id;
  if (!previous && !current) return `${description}.`;
  return `${description}: Omega run ${previous || UNKNOWN} continued as ${current || UNKNOWN}.`;
}

function recovery({ events, summary }: RunEvidence): Reply {
  const restarts = events.filter((event) => event.process_change === true);
  const reused = events.filter((event) => event.outcome === 'reused').map((event) => event.event_id);
  const lines = restarts.map(restart);
  const sources = restarts.map((event) => event.event_id);
  if (reused.length) {
    const verb = reused.length === 1 ? 'was' : 'were';
    lines.push(`${quantity(reused.length, 'completed step')} ${verb} reused, not repeated (${reused.join(', ')}).`);
    sources.push(...reused);
  }
  const count = summary?.restarts;
  if (isCount(count)) {
    lines.push(count === 0 && !lines.length ? NO_RESTARTS : `Restarts recorded: ${count}.`);
    sources.push('summary.restarts');
  }
  return { text: lines.join(' ') || 'The evidence does not record any restart.', sources };
}

const gateResults = new Map<EventOutcome, string>([
  ['finished', 'passed'], ['failed', 'failed'], ['reject', 'failed'], ['blocked', 'not run, blocked'],
]);

function gateLine(event: ReportEvent): string {
  const result = gateResults.get(event.outcome) ?? UNKNOWN;
  const url = event.evidence;
  const link = typeof url === 'string' && /^https?:\/\//i.test(url) && URL.canParse(url) ? ` · ${url}` : '';
  return `Task ${event.task_id || UNKNOWN}: quality gate ${result} (${event.event_id})${link}.`;
}

function gate({ events }: RunEvidence): Reply {
  const gates = latestGates(events);
  return {
    text: gates.map(gateLine).join(' ') || 'No quality gate result in the evidence.',
    sources: gates.map((event) => event.event_id),
  };
}

function cost({ summary }: RunEvidence): Reply {
  const amounts = summary?.cost_usd;
  if (!amounts) return { text: 'Cost was not recorded.', sources: [] };
  const { spent, budget, reserved_open } = amounts;
  return {
    text: `Spent ${formatUsd(spent)} of a ${formatUsd(budget)} budget; ${formatUsd(reserved_open)} still reserved.`,
    sources: ['summary.cost_usd'],
  };
}

function nextAction({ summary }: RunEvidence): Reply {
  const action = summary?.next_action;
  if (!action?.text) return { text: 'No next action was recorded.', sources: [] };
  const text = `Next action: ${action.text}`;
  const sources = ['summary.next_action'];
  if (!action.event_id) return { text, sources };
  return { text: `${text} (${action.event_id})`, sources: [...sources, action.event_id] };
}

const replies: Record<Topic, (evidence: RunEvidence) => Reply> = {
  overview, changes, failures, recovery, gate, cost, next_action: nextAction,
};

export function answerTopic(evidence: RunEvidence, topic: Topic): Answer {
  const { text, sources } = replies[topic](evidence);
  const prefix = topic === 'overview' ? '' : drillPrefix(evidence);
  return { topic, known: sources.length > 0, text: prefix + text, sources };
}

export function answerQuestion(evidence: RunEvidence, question: string): Answer {
  const topic = classifyQuestion(question);
  if (topic) return answerTopic(evidence, topic);
  return {
    topic: null, known: false, sources: [],
    text: drillPrefix(evidence) + "I can only answer from this run's evidence. Ask about: overview, changes, failures, restart, quality gate, cost or next action.",
  };
}

export function formatAnswer({ text, sources }: Answer): string {
  return `${text}\nSources: ${sources.join(', ') || 'none'}`;
}
