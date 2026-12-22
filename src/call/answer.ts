import {
  formatCount, formatDuration, formatStep, formatTimestamp, formatUsd, isCount, UNKNOWN,
} from '../report/format.js';
import { NO_FAILURES, NO_RESTARTS } from '../report/prepare.js';
import type { ReportEvent } from '../report/types.js';
import { blindSpotAnswer, isBlindSpotQuestion } from './blindspots.js';
import { crossCheckAnswer, isCrossCheckQuestion } from './crosscheck.js';
import type { RunEvidence } from './evidence.js';
import { eventIdIn, explainEvent, taskAnswer, taskIdIn } from './explain.js';
import {
  describeFailures, drillPrefix, failureLines, gateLine, gateResult, isPatch, latestGates, missingEventLog, quantity, reusedIds,
} from './facts.js';
import { checkPremise } from './premise.js';
import { isQuietQuestion, quietAnswer } from './quiet.js';
import { isRepeatQuestion, repeatAnswer } from './repeats.js';
import { isRolesQuestion, rolesAnswer } from './roles.js';
import { isStoryQuestion, storyAnswer } from './story.js';
import { unfinishedLine, unfinishedTasks } from './unfinished.js';
import { isWakeQuestion, wakeAnswer } from './wake.js';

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
  ['changes', ['change', 'patch', 'fix', 'diff', 'commit', 'geändert', 'änderung', 'tirion']],
  ['overview', [
    'summar', 'overview', 'how did', 'how was', 'night', 'what happened', 'status', 'nacht', 'überblick',
    'how long', 'duration', 'wie lange', 'dauer',
  ]],
];

export function classifyQuestion(question: string): Topic | null {
  const text = question.trim().toLowerCase();
  for (const [topic, keywords] of rules) {
    if (keywords.some((keyword) => text.includes(keyword))) return topic;
  }
  return null;
}

type Reply = Pick<Answer, 'text' | 'sources'>;

function timelineCounts({ events, notices }: RunEvidence): string {
  if (missingEventLog(notices)) return 'unknown tasks, unknown events';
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

function blockedSteps(events: ReportEvent[]): Reply | null {
  const groups = new Map<string, string[]>();
  const sources: string[] = [];
  for (const event of events) {
    if (event.outcome !== 'blocked' || event.process_change === true) continue;
    const name = typeof event.step_name === 'string' && event.step_name ? event.step_name : 'task';
    const ids = groups.get(name) ?? [];
    ids.push(event.event_id);
    groups.set(name, ids);
    sources.push(event.event_id);
  }
  if (!sources.length) return null;
  const details = [...groups].map(([name, ids]) => `${name} (${ids.join(', ')})`).join('; ');
  const verb = sources.length === 1 ? 'was' : 'were';
  return {
    text: `${quantity(sources.length, 'step')} ${verb} blocked: ${details}`,
    sources,
  };
}

function noRecordedFailures(evidence: RunEvidence): Reply {
  const unfinished = unfinishedTasks(evidence);
  const clauses: string[] = [];
  const sources = unfinished.map(({ last }) => last.event_id);
  if (unfinished.length) {
    const details = unfinished.map(unfinishedLine).join('; ');
    clauses.push(`${quantity(unfinished.length, 'task')} did not finish: ${details}`);
  }
  const blocked = blockedSteps(evidence.events);
  if (blocked) {
    clauses.push(blocked.text);
    sources.push(...blocked.sources);
  }
  if (clauses.length) return { text: `No step is recorded as failed, but ${clauses.join(', and ')}.`, sources };
  const recorded = evidence.summary?.failures;
  if (Array.isArray(recorded) && !recorded.length) return { text: NO_FAILURES, sources: ['summary.failures'] };
  return { text: 'The evidence does not say whether anything failed.', sources: [] };
}

function failures(evidence: RunEvidence): Reply {
  const recorded = evidence.summary?.failures;
  const items = describeFailures(evidence);
  if (!items.length) return noRecordedFailures(evidence);
  const sources = items.map((item) => item.event_id);
  if (Array.isArray(recorded) && recorded.length) sources.unshift('summary.failures');
  return { text: failureLines(items), sources };
}

function laterTaskStart(restart: ReportEvent, events: ReportEvent[]): ReportEvent | undefined {
  if (restart.step !== null || !restart.task_id) return undefined;
  let afterRestart = false;
  for (const event of events) {
    if (event === restart) afterRestart = true;
    if (event.process_change === true || event.task_id !== restart.task_id) continue;
    if (!afterRestart) return undefined;
    if (event.step === null && event.outcome === 'started') return event;
  }
  return undefined;
}

function runIds(event: ReportEvent): string {
  const previous = event.previous_omega_run_id;
  const current = event.omega_run_id;
  if (!previous && !current) return '';
  return `: Omega run ${previous || UNKNOWN} continued as ${current || UNKNOWN}`;
}

function describe(event: ReportEvent, events: ReportEvent[]): Reply {
  const start = laterTaskStart(event, events);
  const citation = `(${event.event_id})${runIds(event)}`;
  if (start) {
    const time = formatTimestamp(start.timestamp);
    const when = time === UNKNOWN ? 'later' : `at ${time}`;
    return {
      text: `Process restart before ${event.task_id} had started ${citation}; it started ${when} (${start.event_id}).`,
      sources: [event.event_id, start.event_id],
    };
  }
  const step = formatStep(event.step, event.step_name);
  const when = step === null ? 'during' : `at ${step} of`;
  return {
    text: `Process restart ${when} ${event.task_id || UNKNOWN} ${citation}.`,
    sources: [event.event_id],
  };
}

function recovery({ events, summary }: RunEvidence): Reply {
  const restarts = events.filter((event) => event.process_change === true).map((event) => describe(event, events));
  const reused = reusedIds(events);
  const lines = restarts.map((restart) => restart.text);
  const sources = restarts.flatMap((restart) => restart.sources);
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

function gate({ events }: RunEvidence): Reply {
  const gates = latestGates(events);
  const groups = new Map<string, ReportEvent[]>();
  for (const event of gates) {
    const key = gateResult(event.outcome);
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  const details = [...groups.values()].map(group => {
    if (group.length === 1) return gateLine(group[0]);
    const result = gateResult(group[0].outcome);
    return `${group.length} tasks: quality gate ${result === 'blocked' ? 'not run, blocked' : result}.`;
  });
  return { text: details.join(' ') || 'No quality gate result in the evidence.', sources: gates.map(event => event.event_id) };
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
  const sources = ['summary.next_action'];
  if (action.event_id) sources.push(action.event_id);
  const recorded = Array.isArray(summary?.failures) && summary.failures.length > 0;
  if (recorded) sources.push('summary.failures');
  const reason = recorded ? ' The recorded failure reasons are in summary.failures.' : '';
  return { text: `Recorded next action (verbatim): “${action.text}”${reason}`, sources };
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
  if (isCrossCheckQuestion(question)) return crossCheckAnswer(evidence);
  const correction = checkPremise(evidence, question);
  if (correction) return correction;
  if (isRepeatQuestion(question)) return repeatAnswer(evidence);
  const id = eventIdIn(question);
  if (id) return explainEvent(evidence, id);
  const task = taskIdIn(evidence, question);
  if (task) return taskAnswer(evidence, task);
  if (isStoryQuestion(question)) return storyAnswer(evidence);
  if (isBlindSpotQuestion(question)) return blindSpotAnswer(evidence);
  if (isRolesQuestion(question)) return rolesAnswer(evidence);
  if (isQuietQuestion(question)) return quietAnswer(evidence);
  if (isWakeQuestion(question)) return wakeAnswer(evidence);
  const topic = classifyQuestion(question);
  return topic ? answerTopic(evidence, topic) : refusal(evidence);
}

export function refusal(evidence: RunEvidence): Answer {
  return {
    topic: null, known: false, sources: [],
    text: drillPrefix(evidence) + "I can only answer from this run's evidence. Ask about: overview, changes, failures, restart, quality gate, cost or next action.",
  };
}

export function formatAnswer({ text, sources }: Answer): string {
  return `${text}\nSources: ${sources.join(', ') || 'none'}`;
}
