import { formatUsd, UNKNOWN } from '../report/format.js';
import type { ReportCost } from '../report/types.js';
import type { CheckResult } from './crosscheck.js';
import type { RunEvidence } from './evidence.js';
import { describeFailures, failureLines, quantity, recordedFailures } from './facts.js';

const missingReasonPatterns = [
  /\bno reasons? (?:was |were |is |are )?(?:given|stated|recorded|known)\b/,
  /\breasons? (?:was |were |is |are )?(?:not given|not stated|not recorded|unknown|missing)\b/,
  /\bunknown reasons?\b/,
  /\bwithout (?:a |any )?reasons?\b/,
  /\bkein(?:e|en)? gr[uü]nde?\b/,
  /\bgr[uü]nde? (?:ist|sind|wird|werden|wurde|wurden) nicht (?:angegeben|genannt|bekannt|erfasst)/,
  /\bohne (?:angabe (?:eines|von) )?gr[uü]nd/,
];

function isMoney(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start).trimEnd().slice(-'usd'.length).toLowerCase();
  if (before.endsWith('$') || before.endsWith('usd')) return true;
  const after = text.slice(end).trimStart().slice(0, 'us-dollar'.length).toLowerCase();
  return after.startsWith('usd') || after.startsWith('us-dollar') || after.startsWith('dollar');
}

function unrecordedAmounts(text: string, cost: ReportCost | null): string[] {
  if (!cost || formatUsd(cost.spent) === UNKNOWN) return [];
  const known = [cost.spent, cost.reserved_open, cost.budget]
    .filter((amount): amount is number => formatUsd(amount) !== UNKNOWN);
  const amounts = new Set<string>();
  for (const match of text.matchAll(/\d+(?:[.,]\d+)?/g)) {
    if (!isMoney(text, match.index, match.index + match[0].length)) continue;
    const amount = Number(match[0].replace(',', '.'));
    if (!known.some((value) => Math.abs(value - amount) < 0.005)) amounts.add(formatUsd(amount));
  }
  return [...amounts];
}

export function nextStepClaims(evidence: RunEvidence): CheckResult[] {
  const { summary } = evidence;
  if (!summary) return [];
  const action = summary.next_action;
  if (typeof action?.text !== 'string' || !action.text.trim()) return [];
  const sources = ['summary.next_action'];
  if (typeof action.event_id === 'string' && action.event_id) sources.push(action.event_id);

  const claims: CheckResult[] = [];
  const recorded = recordedFailures(summary).filter((failure) => failure.summary.trim() !== '');
  const lower = action.text.toLowerCase();
  if (recorded.length && missingReasonPatterns.some((pattern) => pattern.test(lower))) {
    const count = quantity(recorded.length, 'reason');
    const eventIds = recorded.map((failure) => failure.event_id);
    const recordedIds = new Set(eventIds);
    const reasons = describeFailures(evidence).filter((item) => recordedIds.has(item.event_id));
    claims.push({
      check: 'next_step_reason', status: 'mismatch',
      text: `Next step: summary.next_action says no reason was given, but summary.failures records ${count}: ${failureLines(reasons)}`,
      sources: [...sources, 'summary.failures', ...eventIds],
    });
  }

  const amounts = unrecordedAmounts(action.text, summary.cost_usd);
  if (amounts.length) {
    const spent = formatUsd(summary.cost_usd?.spent);
    claims.push({
      check: 'next_step_cost', status: 'mismatch',
      text: `Next step: summary.next_action says ${amounts.join(' and ')}, but summary.cost_usd records ${spent} spent.`,
      sources: [...sources, 'summary.cost_usd'],
    });
  }
  return claims;
}

type Reply = Pick<CheckResult, 'text' | 'sources'>;

export function withNextStepClaims(evidence: RunEvidence, reply: Reply, lead: string): Reply {
  const claims = nextStepClaims(evidence);
  if (!claims.length) return reply;
  const details = claims.map((claim) => claim.text).join(' ');
  const sources = [...reply.sources, ...claims.flatMap((claim) => claim.sources)];
  return {
    text: `${reply.text} ${lead} disagrees with the summary in ${quantity(claims.length, 'place')}. ${details}`,
    sources: [...new Set(sources)],
  };
}
