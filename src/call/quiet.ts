import { formatClock, formatDuration, MS_PER_MINUTE, parseTimestamp } from '../report/format.js';
import type { Answer } from './answer.js';
import type { RunEvidence } from './evidence.js';
import { drillPrefix, missingEventLog, quantity } from './facts.js';

type TimedPoint = { id: string; at: Date };
export type QuietStretch = { from: TimedPoint; to: TimedPoint; ms: number };

const patterns = [
  /\bquiet\b/, /\bidle\b/, /\bunattended\b/, /\bpauses?\b/, /\bgaps?\b/, /\bruhig/, /\bleerlauf\b/, /\bwartezeit/,
];

export function isQuietQuestion(question: string): boolean {
  const text = question.trim().toLowerCase();
  return patterns.some((pattern) => pattern.test(text));
}

export function quietStretches({ summary, events }: RunEvidence): QuietStretch[] {
  const stretches: QuietStretch[] = [];
  let from: TimedPoint | undefined;

  function record(id: string, timestamp: unknown): void {
    const at = parseTimestamp(timestamp);
    if (!at) return;
    const to = { id, at };
    if (from && at >= from.at) {
      stretches.push({ from, to, ms: at.getTime() - from.at.getTime() });
    }
    // Even a backwards timestamp starts the next pair in log order.
    from = to;
  }

  record('summary.started_at', summary?.started_at);
  for (const event of events) record(event.event_id, event.timestamp);
  record('summary.ended_at', summary?.ended_at);
  return stretches;
}

function span(ms: number): string {
  if (ms < 60 * MS_PER_MINUTE) return `${Math.floor(ms / MS_PER_MINUTE)} min`;
  return formatDuration(ms);
}

function describe({ from, to, ms }: QuietStretch): string {
  return `${span(ms)} from ${formatClock(from.at)} (${from.id}) to ${formatClock(to.at)} (${to.id})`;
}

function longStretchReport(long: QuietStretch[]): Pick<Answer, 'text' | 'sources'> {
  const shown = [...long].sort((a, b) => b.ms - a.ms).slice(0, 3);
  const total = long.reduce((sum, stretch) => sum + stretch.ms, 0);
  const count = quantity(long.length, 'quiet stretch', 'quiet stretches');
  const lead = long.length > shown.length ? '. The three longest: ' : ': ';
  const details = shown.map(describe).join('; ');
  const text = `${count} of 30 minutes or more, ${span(total)} in all${lead}${details}. ` +
    'Quiet means nothing was recorded; the log cannot show what happened in between.';
  const ids = shown.flatMap(({ from, to }) => [from.id, to.id]);
  return { text, sources: [...new Set(ids)] };
}

export function quietAnswer(evidence: RunEvidence): Answer {
  const prefix = drillPrefix(evidence);
  if (missingEventLog(evidence.notices)) {
    const text = prefix + 'The event log is missing, so quiet stretches cannot be measured.';
    return { topic: null, known: false, text, sources: [] };
  }
  const stretches = quietStretches(evidence);
  if (!stretches.length) {
    const text = prefix + 'There are too few timed records to measure quiet stretches.';
    return { topic: null, known: false, text, sources: [] };
  }
  const long = stretches.filter(({ ms }) => ms >= 30 * MS_PER_MINUTE);
  if (!long.length) {
    const longest = stretches.reduce((best, next) => next.ms > best.ms ? next : best, stretches[0]);
    const text = `${prefix}No quiet stretch of 30 minutes or more. The longest gap between two records is ${describe(longest)}.`;
    return { topic: null, known: true, text, sources: [longest.from.id, longest.to.id] };
  }
  const { text, sources } = longStretchReport(long);
  return { topic: null, known: true, text: prefix + text, sources };
}
