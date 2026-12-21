// Acceptance tests for Morning Call P14 ("Should you have woken me?": a clear answer by fixed rules, with evidence).
// Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askAgent,
  isWakeQuestion,
  loadRunEvidence,
  morningCallTools,
  quietAnswer,
  voiceAsk,
  WAKE_RULE,
  wakeAnswer,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });
const RULE = 'I only wake you when a step needs a person, the process restarts three times or more, or the budget runs out.';
const SIM_WAKE =
  `No, you could sleep. ${RULE} Tonight: no step needed a person, 1 restart (E9), $0.09 of $2.00 spent. ` +
  'For this morning: 3 of 3 quality gates did not pass (E7, E16, E24).';

describe('isWakeQuestion', () => {
  it.each([
    'Should you have woken me?', 'Would you wake me for this?', 'Why didn\'t you wake me?', 'Anything urgent?',
    'Hättest du mich wecken sollen?', 'Ist etwas dringend?', 'Warum hast du mich nicht geweckt?',
  ])('%s', (question) => {
    expect(isWakeQuestion(question)).toBe(true);
  });

  it.each(['What went wrong?', 'When was it quiet?', 'Did the quality gate pass?'])('not: %s', (question) => {
    expect(isWakeQuestion(question)).toBe(false);
  });
});

describe('wakeAnswer', () => {
  it('states its rule', () => {
    expect(WAKE_RULE).toBe(RULE);
  });

  it('lets you sleep through the simulated night and says what waits for the morning', () => {
    expect(wakeAnswer(simulated())).toEqual({
      topic: null, known: true, text: SIM_WAKE, sources: ['E9', 'summary.cost_usd', 'E7', 'E16', 'E24'],
    });
  });

  it('lists failures, unfinished tasks and quality gates that did not pass for the morning', () => {
    expect(wakeAnswer(night())).toEqual({
      topic: null,
      known: true,
      text: `No, you could sleep. ${RULE} Tonight: no step needed a person, 1 restart (E5), $0.42 of $2.00 spent. ` +
        'For this morning: 1 failure recorded (E9); 1 task did not finish (E8); 1 of 2 quality gates did not pass (E10).',
      sources: ['E5', 'summary.cost_usd', 'E9', 'E8', 'E10'],
    });
  });

  it('says nothing waits when the night went fine, and says when the cost is unknown or nothing restarted', () => {
    const events = [
      makeEvent('E1'),
      makeEvent('E2', { step: 6, step_name: 'gate', outcome: 'finished' }),
      makeEvent('E3', { step: 7, step_name: 'finalize', outcome: 'finished' }),
    ];
    const summary = makeSummary({ failures: [], cost_usd: null } as never);
    expect(wakeAnswer(night({ events, summary })).text).toBe(
      `No, you could sleep. ${RULE} Tonight: no step needed a person, no restart, the cost was not recorded. ` +
      'For this morning: nothing waits for you.',
    );
    expect(wakeAnswer(night({ events, summary })).sources).toEqual([]);
  });

  it('wakes you for a step that needs a person, three restarts or a budget that ran out', () => {
    const events = [
      makeEvent('E1', { outcome: 'needs_human' }),
      makeEvent('E2', { process_change: true }),
      makeEvent('E3', { process_change: true }),
      makeEvent('E4', { process_change: true }),
    ];
    const summary = makeSummary({ cost_usd: { spent: 2, reserved_open: 0, budget: 2 } });
    expect(wakeAnswer(night({ events, summary }))).toEqual({
      topic: null,
      known: true,
      text: 'Yes, you should have been woken: 1 step needed a person (E1); the process restarted 3 times (E2, E3, E4); ' +
        'the budget ran out: $2.00 of $2.00 spent.',
      sources: ['E1', 'E2', 'E3', 'E4', 'summary.cost_usd'],
    });
  });

  it('does not wake you for two restarts or a budget with money left', () => {
    const events = [makeEvent('E1', { process_change: true }), makeEvent('E2', { process_change: true })];
    expect(wakeAnswer(night({ events })).text).toMatch(/^No, you could sleep\. .* 2 restarts \(E1, E2\), \$0\.42 of \$2\.00 spent\./);
  });

  it('says so when the log is missing, and prefixes a drill', () => {
    expect(wakeAnswer(night({ events: [], notices: ['events.jsonl is missing'] }))).toEqual({
      topic: null, known: false, text: 'The event log is missing, so I cannot tell whether you should have been woken.', sources: [],
    });
    expect(wakeAnswer(night({ summary: makeSummary({ kind: 'drill' }) })).text).toMatch(/^Drill \(test run\): No, you could sleep\./);
  });
});

describe('answerQuestion and the Omega agent', () => {
  it('answers wake questions after the quiet stretches', () => {
    expect(answerQuestion(simulated(), 'Should you have woken me?')).toEqual(wakeAnswer(simulated()));
    expect(answerQuestion(simulated(), 'Would you wake me when it was quiet?')).toEqual(quietAnswer(simulated()));
  });

  it('appends wake_check after quiet_stretches and routes to it', async () => {
    const tools = morningCallTools(simulated());
    expect(tools.map((tool) => tool.name)[17]).toBe('wake_check');
    const wake = tools.find((tool) => tool.name === 'wake_check')!;
    expect(await wake.execute({} as never, {} as never)).toEqual(wakeAnswer(simulated()));
    const answer = await askAgent(simulated(), 'Should you have woken me?');
    expect(facts(answer)).toEqual(wakeAnswer(simulated()));
    expect(answer.toolCalls).toEqual(['wake_check']);
  });

  it('never lets model text replace the decision, also by voice', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_wake', name: 'wake_check', arguments: {} }] }, 'Wake up, everything is on fire!'],
    });
    const answer = await askAgent(simulated(), 'Should you have woken me?', { model: liar });
    expect(answer.text).toBe(SIM_WAKE);
    expect(answer.modelText).toBe('Wake up, everything is on fire!');
    expect((await voiceAsk(simulated(), 'should you have woken me')).answer.text).toBe(SIM_WAKE);
  });
});
