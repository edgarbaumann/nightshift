import { formatStep, UNKNOWN } from '../report/format.js';
import type { EventOutcome, ReportEvent } from '../report/types.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, missingEventLog, quantity, restartDetail, restartIds, reusedIds } from './facts.js';

const keywords = ['repeat', 'twice', 'redo', 'redone', 'duplicate', 'wiederholt', 'doppelt', 'zweimal'];
const completed = new Set<EventOutcome>(['finished', 'accept', 'reject', 'blocked']);

export function isRepeatQuestion(question: string): boolean {
  const text = question.trim().toLowerCase();
  return keywords.some((keyword) => text.includes(keyword));
}

type StepGroup = { first: ReportEvent; ids: string[] };

function completedSteps(events: ReportEvent[]): StepGroup[] {
  const groups = new Map<string, StepGroup>();
  for (const event of events) {
    if (event.process_change === true || typeof event.step !== 'number' || !completed.has(event.outcome)) continue;
    const key = JSON.stringify([event.task_id, event.attempt, event.step]);
    const group = groups.get(key);
    if (group) group.ids.push(event.event_id);
    else groups.set(key, { first: event, ids: [event.event_id] });
  }
  return [...groups.values()];
}

function repeatedItem({ first, ids }: StepGroup): string {
  const step = formatStep(first.step, first.step_name);
  return `${step} of ${first.task_id || UNKNOWN} completed ${ids.length} times in attempt ${first.attempt} (${ids.join(', ')})`;
}

function compareSteps({ events, notices }: RunEvidence): Pick<Answer, 'text' | 'sources'> {
  if (missingEventLog(notices)) {
    return { text: 'The event log is missing, so repeated work cannot be checked.', sources: [] };
  }
  const groups = completedSteps(events);
  if (!groups.length) {
    return { text: 'No completed step is recorded, so there is nothing to compare.', sources: [] };
  }
  const repeated = groups.filter((group) => group.ids.length > 1);
  if (repeated.length) {
    return {
      text: `Repeated work: ${repeated.map(repeatedItem).join('; ')}.`,
      sources: repeated.flatMap((group) => group.ids),
    };
  }
  const tasks = new Set(groups.map((group) => group.first.task_id));
  const checked = `${quantity(groups.length, 'finished step')} checked across ${quantity(tasks.size, 'task')}`;
  const lines = [`No finished step ran twice (${checked}).`];
  const restarts = restartIds(events);
  if (restarts.length) lines.push(`The ${restartDetail(restarts)}`);
  const reused = reusedIds(events);
  if (reused.length) {
    const verb = reused.length === 1 ? 'was' : 'were';
    lines.push(`${quantity(reused.length, 'completed step')} ${verb} reused instead (${reused.join(', ')}).`);
  }
  return { text: lines.join(' '), sources: ['events.jsonl', ...restarts, ...reused] };
}

export function repeatAnswer(evidence: RunEvidence): Answer {
  const { text, sources } = compareSteps(evidence);
  return { topic: null, known: sources.length > 0, text: drillPrefix(evidence) + text, sources };
}
