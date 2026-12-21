import { describe, expect, it } from 'vitest';
import { answerQuestion, isWakeQuestion, routeQuestion, wakeAnswer } from '../src/call/index.js';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

describe('wake decision boundaries', () => {
  it('matches whole words and routes urgency before topics but after quiet stretches', () => {
    const evidence = night();
    expect(isWakeQuestion('  WHO WOKE ME?  ')).toBe(true);
    expect(isWakeQuestion('I stayed awake')).toBe(false);
    const question = 'Was the gate failure urgent?';
    expect(answerQuestion(evidence, question)).toEqual(wakeAnswer(evidence));
    expect(routeQuestion(evidence, question).name).toBe('wake_check');
    expect(routeQuestion(evidence, 'Would you wake me when it was quiet?').name).toBe('quiet_stretches');
  });

  it('does not count a restart as a step needing a person or cite unrelated evidence', () => {
    const events = [
      makeEvent('E1', { process_change: true, outcome: 'needs_human' }),
      makeEvent('E2', { outcome: 'needs_human' }),
    ];
    expect(wakeAnswer(night({ events }))).toMatchObject({
      text: 'Yes, you should have been woken: 1 step needed a person (E2).', sources: ['E2'],
    });
  });

  it('compares unrounded amounts and ignores open reservations', () => {
    const summary = makeSummary({ cost_usd: { spent: 1.999, budget: 2, reserved_open: 1 } });
    expect(wakeAnswer(night({ summary })).text).toMatch(/^No, you could sleep\./);
  });

  it.each([[null, 2], [1, null], [-1, 0], [1, -1]])('does not cite invalid costs (%s of %s)', (spent, budget) => {
    const summary = makeSummary({ cost_usd: { spent, budget, reserved_open: 0 }, failures: [] });
    const answer = wakeAnswer(night({ summary, events: [] }));
    expect(answer.text).toContain('the cost was not recorded');
    expect(answer.sources).toEqual([]);
  });

  it('cites a failed gate once even when it also ends an unfinished task', () => {
    const events = [makeEvent('E1'), makeEvent('E2', { step: 6, step_name: 'gate', outcome: 'failed' })];
    const answer = wakeAnswer(night({ events, summary: null }));
    expect(answer.text).toContain('1 failure recorded (E2); 1 task did not finish (E2); 1 of 1 quality gate did not pass (E2).');
    expect(answer.sources).toEqual(['E2']);
  });
});
