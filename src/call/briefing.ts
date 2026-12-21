import { formatCount, isCount, MS_PER_MINUTE, UNKNOWN } from '../report/format.js';
import type { ReportEvent, ReportSummary } from '../report/types.js';
import type { RunEvidence } from './evidence.js';
import { failingItems, gateResult, latestGates, quantity } from './facts.js';

export type Briefing = { text: string; sentences: string[]; sources: string[]; words: number };

function introduction(summary: ReportSummary | null, sources: Set<string>): string {
  if (!summary) return 'The run summary is missing.';
  sources.add('summary.kind').add('summary.duration_ms');
  let kind = 'It was a run of unknown kind';
  if (summary.kind === 'night') kind = 'It was a night run';
  if (summary.kind === 'drill') kind = 'This was a drill, not a night run,';
  if (!isCount(summary.duration_ms)) return `${kind} lasting an unknown amount of time.`;
  if (summary.duration_ms < MS_PER_MINUTE) return `${kind} lasting less than a minute.`;
  const minutes = Math.floor(summary.duration_ms / MS_PER_MINUTE);
  return `${kind} lasting ${quantity(Math.floor(minutes / 60), 'hour')} ${quantity(minutes % 60, 'minute')}.`;
}

function endSentence(text: string): string {
  return text.trim().replace(/\.$/, '') + '.';
}

function problems(evidence: RunEvidence, sources: Set<string>): string {
  const recorded = evidence.summary?.failures;
  const items = failingItems(evidence, (event, verb) =>
    `${event.task_id || UNKNOWN}, ${event.step_name || 'task'} ${verb}`);
  if (Array.isArray(recorded)) sources.add('summary.failures');
  if (!items.length) {
    return Array.isArray(recorded) && !recorded.length ? 'Nothing failed.' : 'Failures were not recorded.';
  }
  for (const item of items) sources.add(item.event_id);
  const lead = items.length === 1 ? 'One thing went wrong:' : `${items.length} things went wrong. First:`;
  const text = items[0].summary.trim();
  const words = text.split(/\s+/);
  const detail = words.length > 15 ? words.slice(0, 15).join(' ') + '…' : endSentence(text);
  return `${lead} ${detail}`;
}

function fixes(summary: ReportSummary, sources: Set<string>): string {
  sources.add('summary.confirmed_fixed').add('summary.proposed').add('summary.merged');
  return `Fixes: ${formatCount(summary.confirmed_fixed)} confirmed, ` +
    `${formatCount(summary.proposed)} proposed, ${formatCount(summary.merged)} merged.`;
}

function qualityGate(events: ReportEvent[], sources: Set<string>): string {
  const counts = { passed: 0, blocked: 0, failed: 0 };
  for (const gate of latestGates(events)) {
    const result = gateResult(gate.outcome);
    if (result === UNKNOWN) continue;
    counts[result]++;
    sources.add(gate.event_id);
  }
  const { passed, blocked, failed } = counts;
  if (!passed && !blocked && !failed) return 'No quality gate result.';
  return `Quality gate: ${passed} passed, ${blocked} blocked, ${failed} failed.`;
}

function recovery({ summary, events }: RunEvidence, sources: Set<string>): string | null {
  if (!summary) return null;
  let count = summary.restarts;
  if (isCount(count)) {
    sources.add('summary.restarts');
  } else {
    const changes = events.filter((event) => event.process_change === true);
    if (!changes.length) return null;
    for (const change of changes) sources.add(change.event_id);
    count = changes.length;
  }
  if (count === 0) return 'No restarts.';
  const frequency = count === 1 ? 'once' : `${count} times`;
  const lead = `The process restarted ${frequency}`;
  const reused = events.filter((event) => event.outcome === 'reused');
  if (!reused.length) return `${lead}; no finished step had to be reused.`;
  for (const event of reused) sources.add(event.event_id);
  const pronoun = reused.length === 1 ? 'it' : 'them';
  return `${lead} and reused ${quantity(reused.length, 'finished step')} instead of redoing ${pronoun}.`;
}

export function buildBriefing(evidence: RunEvidence): Briefing {
  const { summary, events } = evidence;
  const sources = new Set<string>();
  const sentences = [
    'Good morning, this is the night shift.',
    introduction(summary, sources),
    problems(evidence, sources),
  ];
  if (summary) sentences.push(fixes(summary, sources));
  sentences.push(qualityGate(events, sources));
  const restart = recovery(evidence, sources);
  if (restart) sentences.push(restart);
  const action = summary?.next_action;
  if (typeof action?.text === 'string' && action.text.trim()) {
    sentences.push(`Your next step: ${endSentence(action.text)}`);
    sources.add('summary.next_action');
    if (typeof action.event_id === 'string' && action.event_id) sources.add(action.event_id);
  }
  sentences.push('Ask me anything about the night.');
  const text = sentences.join(' ');
  return { text, sentences, sources: [...sources], words: text.split(/\s+/).length };
}
