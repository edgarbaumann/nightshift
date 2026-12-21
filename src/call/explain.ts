import { formatStep, formatTimestamp, UNKNOWN } from '../report/format.js';
import { isRevision } from '../report/prepare.js';
import type { EventOutcome, ReportEvent } from '../report/types.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, evidenceLink, missingEventLog } from './facts.js';
import { storyFromLines, storyLines, taskNumbers } from './story.js';

export function eventIdIn(question: string): string | null {
  const match = /\be ?(\d{1,6})\b/i.exec(question);
  return match ? `E${Number(match[1])}` : null;
}

const outcomeWords = new Map<EventOutcome, string>([
  ['accept', 'accepted'], ['reject', 'rejected'], ['needs_human', 'needs a human'], ['unknown', 'with an unknown outcome'],
]);

function recorded(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function whatHappened(event: ReportEvent): string {
  const step = formatStep(event.step, event.step_name);
  if (event.process_change === true) return step === null ? 'process restart' : `process restart at ${step}`;
  const outcome = recorded(event.outcome) ? event.outcome : 'unknown';
  return `${step ?? 'task'} ${outcomeWords.get(outcome) ?? outcome}`;
}

function runDetail(event: ReportEvent): string {
  const previous = event.previous_omega_run_id;
  const current = recorded(event.omega_run_id) ? event.omega_run_id : '';
  if (recorded(previous)) return `Omega run ${previous} continued as ${current || UNKNOWN}.`;
  return current ? `Omega run ${current}.` : '';
}

function eventText(event: ReportEvent, events: ReportEvent[]): string {
  const time = formatTimestamp(event.timestamp);
  const when = time === UNKNOWN ? '(time unknown)' : `at ${time}`;
  const sentences = [`${event.event_id} ${when}: ${whatHappened(event)}.`];
  if (recorded(event.task_id)) {
    const number = taskNumbers(events).get(event.task_id);
    sentences.push(number ? `Task ${number} (${event.task_id}).` : `Task ${event.task_id}.`);
  }
  if (recorded(event.attempt)) sentences.push(`Attempt ${event.attempt}.`);
  const run = runDetail(event);
  if (run) sentences.push(run);
  if (isRevision(event.revision)) sentences.push(`Revision ${event.revision.slice(0, 7)}.`);
  if (recorded(event.evidence)) {
    sentences.push(evidenceLink(event.evidence) ? `Evidence: ${event.evidence}.` : 'Evidence: not a web link, not shown.');
  }
  return sentences.join(' ');
}

function unavailable(evidence: RunEvidence, reason: string): Answer {
  return { topic: null, known: false, text: drillPrefix(evidence) + reason, sources: [] };
}

export function explainEvent(evidence: RunEvidence, id: string): Answer {
  if (missingEventLog(evidence.notices)) return unavailable(evidence, `The event log is missing, so ${id} cannot be shown.`);
  const event = evidence.events.find((item) => item.event_id === id);
  if (!event) return unavailable(evidence, `There is no event ${id} in events.jsonl.`);
  const text = drillPrefix(evidence) + eventText(event, evidence.events);
  return { topic: null, known: true, text, sources: [id] };
}

const taskPattern = /\bwhat happened (to|with)\b|\bwhat about\b|\bwas (ist|war) mit\b|\bwie lief\b/;

export function taskIdIn({ events }: RunEvidence, question: string): string | null {
  const text = question.toLowerCase();
  if (!taskPattern.test(text)) return null;
  let longest = '';
  for (const { task_id: id } of events) {
    if (recorded(id) && id.length > longest.length && text.includes(id.toLowerCase())) longest = id;
  }
  if (longest) return longest;
  const match = /\b(?:task|aufgabe)[\s#-]*(\d+)\b/.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  for (const [id, position] of taskNumbers(events)) {
    if (position === number) return id;
  }
  return null;
}

export function taskAnswer(evidence: RunEvidence, taskId: string): Answer {
  const lines = storyLines(evidence).filter((line) => line.task === taskId);
  if (!lines.length) return unavailable(evidence, `There is no task ${taskId} in events.jsonl.`);
  return storyFromLines(evidence, lines);
}
