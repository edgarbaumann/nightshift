import { formatDuration, formatTimestamp, isCount, parseTimestamp, UNKNOWN } from '../report/format.js';
import type { EventOutcome, ReportEvent } from '../report/types.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, gateResult, isPatch, missingEventLog } from './facts.js';

const storyPattern = /\bwalk (me )?through\b|\btimeline\b|\bstory\b|\bstep by step\b|\bchronolog|\bhour by hour\b|\bder reihe nach\b|\bablauf\b|\berzähl/;

export function isStoryQuestion(question: string): boolean {
  return storyPattern.test(question.trim().toLowerCase());
}

export function taskNumbers(events: ReportEvent[]): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const event of events) {
    if (event.process_change === true || !event.task_id || numbers.has(event.task_id)) continue;
    numbers.set(event.task_id, numbers.size + 1);
  }
  return numbers;
}

const verbs = new Map<EventOutcome, string>([
  ['reused', 'reused, not repeated'], ['accept', 'accepted'], ['blocked', 'blocked'],
  ['failed', 'failed'], ['reject', 'was rejected'], ['needs_human', 'needs a human'],
]);

function turnName({ step_name, step }: ReportEvent): string {
  if (typeof step_name === 'string' && step_name) return step_name;
  return step === null ? 'task' : 'step';
}

function turn(event: ReportEvent): string | null {
  if (event.process_change === true) return 'process restarted';
  if (event.step_name === 'gate') {
    const result = gateResult(event.outcome);
    if (result === UNKNOWN) return null;
    return result === 'blocked' ? 'quality gate not run, blocked' : `quality gate ${result}`;
  }
  if (event.step === null && event.outcome === 'started') return 'started';
  if (isPatch(event)) return `patch ${event.revision.slice(0, 7)}`;
  const verb = verbs.get(event.outcome);
  return verb ? `${turnName(event)} ${verb}` : null;
}

// A restart can join an existing task, but cannot open one on behalf of a later event.
function groupEvents(events: ReportEvent[]): ReportEvent[][] {
  const groups: ReportEvent[][] = [];
  const tasks = new Map<string, ReportEvent[]>();
  for (const event of events) {
    const task = tasks.get(event.task_id);
    if (task) task.push(event);
    else if (event.process_change === true) groups.push([event]);
    else if (event.task_id) {
      const group = [event];
      tasks.set(event.task_id, group);
      groups.push(group);
    }
  }
  return groups;
}

type StoryLine = Pick<Answer, 'text' | 'sources'>;

function eventLine(group: ReportEvent[], numbers: Map<string, number>): StoryLine {
  const first = group[0];
  const clock = parseTimestamp(first.timestamp)?.toISOString().slice(11, 16) ?? '--:--';
  if (first.process_change === true) {
    return { text: `${clock} Process restarted (${first.event_id}).`, sources: [first.event_id] };
  }
  const label = `${clock} Task ${numbers.get(first.task_id)} (${first.task_id})`;
  const turns: string[] = [];
  const sources: string[] = [];
  for (const event of group) {
    const text = turn(event);
    if (!text) continue;
    turns.push(`${text} (${event.event_id})`);
    sources.push(event.event_id);
  }
  if (!turns.length) {
    return { text: `${label}: no turning point recorded (${first.event_id}).`, sources: [first.event_id] };
  }
  return { text: `${label}: ${turns.join('; ')}.`, sources };
}

export function storyLines({ events }: RunEvidence): (StoryLine & { task: string })[] {
  const numbers = taskNumbers(events);
  return groupEvents(events).map((group) => ({
    task: group[0].task_id ?? '',
    ...eventLine(group, numbers),
  }));
}

export function storyFromLines(evidence: RunEvidence, lines: StoryLine[]): Answer {
  return {
    topic: null, known: true,
    text: drillPrefix(evidence) + lines.map((line) => line.text).join(' '),
    sources: lines.flatMap((line) => line.sources),
  };
}

export function storyAnswer(evidence: RunEvidence): Answer {
  const missing = missingEventLog(evidence.notices);
  if (missing || !evidence.events.length) {
    const reason = missing ? 'is missing' : 'has no events';
    const text = `${drillPrefix(evidence)}The event log ${reason}, so there is no story to tell.`;
    return { topic: null, known: false, text, sources: [] };
  }
  const { summary } = evidence;
  const lines: StoryLine[] = storyLines(evidence);
  const start = formatTimestamp(summary?.started_at);
  if (start !== UNKNOWN) lines.unshift({ text: `Shift started at ${start}.`, sources: ['summary.started_at'] });
  const end = formatTimestamp(summary?.ended_at);
  if (end !== UNKNOWN) {
    const sources = ['summary.ended_at'];
    let text = `Shift ended at ${end}`;
    if (isCount(summary?.duration_ms)) {
      text += ` after ${formatDuration(summary.duration_ms)}`;
      sources.push('summary.duration_ms');
    }
    lines.push({ text: `${text}.`, sources });
  }
  return storyFromLines(evidence, lines);
}
