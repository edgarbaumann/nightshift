// Acceptance tests for Morning Call P15 (the report's own next-step text is checked against the summary).
// Written before the implementation as the specification for Tirion.
// test/fixtures/call-chrono-scoring/ is a copy of the qualifying night export runs/chrono-scoring/ (main at 6ee5f10),
// kept as a fixture so a later re-export cannot change these tests.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askAgent,
  crossCheckAnswer,
  loadRunEvidence,
  nextStepClaims,
} from '../src/call/index.js';
import { makeSummary, night } from './call-fixtures.js';

const real = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-chrono-scoring'));
// Spec change in P17: failures are named by task number, like "What went wrong?" on main (2684f11).
const REAL_REASON =
  'Next step: summary.next_action says no reason was given, but summary.failures records 2 reasons: ' +
  'Task 6: Offline subprocess failed (E42). Task 43: Chrono diff is outside the allowlist (E332).';
const REAL_COST = 'Next step: summary.next_action says $3.40, but summary.cost_usd records $3.41 spent.';
const withNext = (text: string, overrides: Parameters<typeof makeSummary>[0] = {}) =>
  night({ summary: makeSummary({ next_action: { text, event_id: 'E8' }, ...overrides }) });
const checks = (evidence: ReturnType<typeof night>) => nextStepClaims(evidence).map((claim) => claim.check);

describe('nextStepClaims on the qualifying night', () => {
  it('finds the two claims in the next step that the summary contradicts', () => {
    expect(nextStepClaims(real())).toEqual([
      {
        check: 'next_step_reason', status: 'mismatch', text: REAL_REASON,
        sources: ['summary.next_action', 'E372', 'summary.failures', 'E42', 'E332'],
      },
      {
        check: 'next_step_cost', status: 'mismatch', text: REAL_COST,
        sources: ['summary.next_action', 'E372', 'summary.cost_usd'],
      },
    ]);
  });

  it('"Does the report match the log?" still passes the log checks and then names both claims', () => {
    const answer = crossCheckAnswer(real());
    expect(answer.known).toBe(true);
    expect(answer.text).toBe(
      'The summary matches the event log: 7 checks passed. ' +
      `But the next step text disagrees with the summary in 2 places. ${REAL_REASON} ${REAL_COST}`,
    );
    expect(answer.text).not.toContain('AaKQ');
    expect(answer.sources).toEqual(expect.arrayContaining(['summary.next_action', 'E372', 'E42', 'E332', 'summary.cost_usd']));
    expect(new Set(answer.sources).size).toBe(answer.sources.length);
  });

  // Spec change after merging main (2684f11): the next-action answer is the verbatim quote Edgar designed, with a
  // pointer to summary.failures. The contradictions are reported by the cross-check only.
  it('"What should I do next?" keeps the verbatim quote and does not repeat the claims', () => {
    const reply = answerQuestion(real(), 'What should I do next?');
    expect(reply.text).toContain(`“${real().summary?.next_action?.text}”`);
    expect(reply.text).not.toContain('disagrees with the summary');
  });

  it('gives the same answers through the Omega agent', async () => {
    for (const question of ['Does the report match the log?', 'What should I do next?']) {
      const direct = answerQuestion(real(), question);
      const agent = await askAgent(real(), question);
      expect(agent.text).toBe(direct.text);
      expect(agent.sources).toEqual(direct.sources);
    }
  });
});

describe('nextStepClaims: missing reasons', () => {
  it.each([
    'No reason was given for the failure.',
    'The reason is unknown.',
    'Both tasks failed for an unknown reason.',
    'Failed without a reason.',
    'Ein Grund ist nicht angegeben.',
    'Keine Gründe bekannt.',
    'Beide schlugen ohne Angabe eines Grundes fehl.',
  ])('flags: %s', (text) => {
    expect(nextStepClaims(withNext(text))).toEqual([{
      check: 'next_step_reason', status: 'mismatch',
      text: 'Next step: summary.next_action says no reason was given, but summary.failures records 1 reason: ' +
        'Tirion patch for task-2 did not compile (E9).',
      sources: ['summary.next_action', 'E8', 'summary.failures', 'E9'],
    }]);
  });

  it.each([
    'There is no reason to worry.',
    'Review the patch for task-1',
    'Die Gründe stehen bei den Fehlern.',
    'Reasons are listed under failures.',
  ])('does not flag: %s', (text) => {
    expect(nextStepClaims(withNext(text))).toEqual([]);
  });

  it('names a failure by its task number when the summary starts with the task id (P17)', () => {
    const failures = [{ event_id: 'E9', summary: 'Task task-2: fix did not compile' }];
    expect(nextStepClaims(withNext('No reason was given.', { failures }))[0].text).toBe(
      'Next step: summary.next_action says no reason was given, but summary.failures records 1 reason: ' +
      'Task 2: fix did not compile (E9).',
    );
  });

  it('says nothing when the summary records no reason either', () => {
    expect(nextStepClaims(withNext('No reason was given.', { failures: [] }))).toEqual([]);
    expect(nextStepClaims(withNext('No reason was given.', { failures: null }))).toEqual([]);
    expect(nextStepClaims(withNext('No reason was given.', { failures: [{ event_id: 'E9', summary: '  ' }] }))).toEqual([]);
  });
});

describe('nextStepClaims: amounts of money', () => {
  it.each([
    'Spent $0.42 of $2.00, $0.00 reserved.',
    'Kosten: 0,42 USD.',
    'Review the patch for task-1',
  ])('accepts amounts the summary records: %s', (text) => {
    expect(checks(withNext(text))).toEqual([]);
  });

  it('flags an amount the summary does not record, in any of the usual spellings', () => {
    expect(nextStepClaims(withNext('Cost so far: USD 1.00.'))).toEqual([{
      check: 'next_step_cost', status: 'mismatch',
      text: 'Next step: summary.next_action says $1.00, but summary.cost_usd records $0.42 spent.',
      sources: ['summary.next_action', 'E8', 'summary.cost_usd'],
    }]);
    expect(nextStepClaims(withNext('Spent $1.00 (1.00 USD) and 5 dollars.'))[0].text)
      .toBe('Next step: summary.next_action says $1.00 and $5.00, but summary.cost_usd records $0.42 spent.');
    expect(nextStepClaims(withNext('Die Kosten betrugen 3,40 USD.'))[0].text)
      .toBe('Next step: summary.next_action says $3.40, but summary.cost_usd records $0.42 spent.');
  });

  it('does not check money when the spent amount is unknown', () => {
    expect(checks(withNext('Spent $1.00.', { cost_usd: null }))).toEqual([]);
    expect(checks(withNext('Spent $1.00.', { cost_usd: { spent: null, reserved_open: 0, budget: 2 } }))).toEqual([]);
  });
});

describe('nextStepClaims: both claims and the cross-check', () => {
  const both = () => withNext('Two tasks failed, no reason was given. Spent $0.50 of $2.00.');

  it('lists the reason claim first, then the money claim', () => {
    expect(checks(both())).toEqual(['next_step_reason', 'next_step_cost']);
  });

  it('adds one sentence and the claims to the cross-check, and nothing when there is no claim', () => {
    const [reason, cost] = nextStepClaims(both());
    // The test night already has one log mismatch (attempts); the next-step sentence comes after everything else.
    const plain = crossCheckAnswer(night());
    expect(plain.text).toBe(
      '1 mismatch between the summary and the event log. ' +
      'Attempts: summary.attempts is 2, but the event log shows 1 task start. 6 other checks passed.',
    );
    expect(crossCheckAnswer(both()).text).toBe(
      `${plain.text} But the next step text disagrees with the summary in 2 places. ${reason.text} ${cost.text}`,
    );
    expect(crossCheckAnswer(both()).sources).toEqual([...new Set([...plain.sources, ...reason.sources, ...cost.sources])]);
    expect(crossCheckAnswer(withNext('Kein Grund angegeben.')).text)
      .toContain('But the next step text disagrees with the summary in 1 place. Next step: summary.next_action says no reason');
  });

  it('leaves out a missing event id and ignores an empty next step', () => {
    const noId = night({ summary: makeSummary({ next_action: { text: 'Spent $9.99.', event_id: '' } }) });
    expect(nextStepClaims(noId)[0].sources).toEqual(['summary.next_action', 'summary.cost_usd']);
    expect(nextStepClaims(withNext(''))).toEqual([]);
    expect(nextStepClaims(night({ summary: makeSummary({ next_action: null }) }))).toEqual([]);
    expect(nextStepClaims(night({ summary: null }))).toEqual([]);
  });
});
