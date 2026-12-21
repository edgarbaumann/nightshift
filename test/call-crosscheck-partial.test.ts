import { describe, expect, it } from 'vitest';
import { answerQuestion, askAgent, crossCheck, crossCheckAnswer } from '../src/call/index.js';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

describe('Morning Call cross-checks with partial evidence', () => {
  it('routes consistency questions before the overview for both callers', async () => {
    const question = '  Is the SUMMARY consistent?  ';
    const evidence = night();
    const answer = crossCheckAnswer(evidence);
    expect(answerQuestion(evidence, question)).toEqual(answer);
    expect(await askAgent(evidence, question)).toMatchObject({ ...answer, toolCalls: ['cross_check'] });
  });

  it('does not infer zero counts or missing references from a missing log', () => {
    const evidence = night({ events: [], notices: ['events.jsonl not found.'] });
    expect(crossCheck(evidence).map((result) => result.status)).toEqual([
      'unchecked', 'unchecked', 'unchecked', 'match', 'match', 'unchecked', 'unchecked',
    ]);
    expect(crossCheckAnswer(evidence).text).toBe('2 checks passed. 5 not checked because values are unknown.');
  });

  it('retains provable duplicates and references even if another row is unreadable', () => {
    const summary = makeSummary({ next_action: { text: 'Review', event_id: 'E9' } });
    const events = [makeEvent('E9'), makeEvent('E9'), makeEvent('E9')];
    const results = crossCheck(night({ summary, events, unreadable: 1 }));
    expect(results).toContainEqual(expect.objectContaining({ check: 'references', status: 'match', sources: ['E9'] }));
    expect(results).toContainEqual(expect.objectContaining({ check: 'event_ids', status: 'mismatch', sources: ['E9'] }));
  });

  it('skips isolated counts and reports the first broken adjacent pair', () => {
    const summary = makeSummary({ proposed: null, verified: 0, merged: 1, confirmed_fixed: 2 });
    const results = crossCheck(night({ summary, events: [makeEvent('E1')] }));
    expect(results.find((result) => result.check === 'funnel')).toMatchObject({
      status: 'mismatch', sources: ['summary.verified', 'summary.merged'],
    });
  });

  it('does not announce a match when nothing can be checked', () => {
    const summary = makeSummary({
      restarts: null, attempts: null, proposed: null, merged: null, started_at: 'invalid',
      failures: [], next_action: { text: 'Review', event_id: '' },
    });
    expect(crossCheckAnswer(night({ summary, events: [] }))).toEqual({
      topic: null, known: true, sources: [], text: '0 checks passed. 7 not checked because values are unknown.',
    });
  });
});
