import { formatCount, isCount, MS_PER_MINUTE, UNKNOWN } from '../report/format.js';
import type { ReportEvent, ReportSummary } from '../report/types.js';
import type { RunEvidence } from './evidence.js';
import { describeFailures, failingItems, gateResult, latestGates, quantity } from './facts.js';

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
  const detail = words.length > 7 ? words.slice(0, 7).join(' ') + '…' : endSentence(text);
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

const maxWords = 60; // 30 seconds at the briefing's 120-word-per-minute target.
const wordCount = (text: string) => text.split(/\s+/).length;

function finish(sentences: string[], sources: Set<string>): Briefing {
  const bounded: string[] = [];
  let words = 0;
  for (const sentence of sentences) {
    const size = wordCount(sentence);
    if (words + size > maxWords) break;
    bounded.push(sentence);
    words += size;
  }
  return { text: bounded.join(' '), sentences: bounded, sources: [...sources], words };
}

function completedOfflineRun(evidence: RunEvidence, sources: Set<string>): string[] | undefined {
  const { summary, events } = evidence;
  if (summary?.kind !== 'night' || evidence.unreadable > 0 || !isCount(summary.attempts) || !summary.attempts) return;
  const ids = (step: string | null, outcome: string) => new Set(events.filter(event => !event.process_change &&
    event.task_id && event.step_name === step && event.outcome === outcome).map(event => event.task_id));
  const starts = ids(null, 'started');
  const tested = ids('test', 'finished');
  const accepted = ids('verify', 'accept');
  const failed = ids(null, 'failed');
  const blockedPublish = ids('publish', 'blocked');
  const gates = latestGates(events);
  const blockedGate = new Set(gates.filter(event => event.outcome === 'blocked').map(event => event.task_id));
  if (starts.size !== summary.attempts || accepted.size !== summary.verified || summary.merged !== 0 ||
      accepted.size === 0 || [...starts].some(task => Number(accepted.has(task)) + Number(failed.has(task)) !== 1) ||
      accepted.size + failed.size !== starts.size || [...accepted].some(task => !tested.has(task) || !blockedPublish.has(task) || !blockedGate.has(task)) ||
      events.some(event => event.step_name === 'publish' && event.outcome === 'finished') || gates.some(event => event.outcome !== 'blocked')) return;
  sources.add('summary.attempts').add('summary.verified').add('summary.merged');
  if (failed.size) sources.add('summary.failures');
  const reasons = describeFailures(evidence).filter(item => events.some(event => event.event_id === item.event_id && event.step === null && event.outcome === 'failed'));
  for (const reason of reasons) sources.add(reason.event_id);
  for (const gate of gates) sources.add(gate.event_id);
  return [
    `${accepted.size} of ${starts.size} repairs tested and accepted, ${failed.size} failed.`,
    'No repairs were pushed, so the repair quality gate did not run.',
    ...reasons.map(reason => endSentence(reason.summary)),
  ];
}

export function buildBriefing(evidence: RunEvidence): Briefing {
  const { summary, events } = evidence;
  const sources = new Set<string>();
  const offline = completedOfflineRun(evidence, sources);
  if (offline) return finish(offline, sources);
  const sentences = [
    'Good morning, this is the night shift.',
    introduction(summary, sources),
    problems(evidence, sources),
  ];
  if (summary) sentences.push(fixes(summary, sources));
  sentences.push(qualityGate(events, sources));
  const restart = recovery(evidence, sources);
  if (restart) sentences.push(restart);
  sentences.push('Ask me anything about the night.');
  return finish(sentences, sources);
}
