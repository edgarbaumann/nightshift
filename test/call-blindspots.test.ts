// Acceptance tests for Morning Call P9 ("What don't you know?": the answer lists what the evidence does not record).
// Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  answerTopic,
  askAgent,
  blindSpotAnswer,
  blindSpots,
  buildBriefing,
  checkPremise,
  explainEvent,
  isBlindSpotQuestion,
  loadRunEvidence,
  morningCallTools,
  renderCallPage,
  voiceAsk,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { empty, makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });
const TAIL = ' Everything else I say names its source.';
const NIGHT_GAPS =
  '2 things the evidence does not tell me: when Tirion first acted (summary.first_tirion_action); ' +
  `when Tirion last acted (summary.last_tirion_action).${TAIL}`;

describe('isBlindSpotQuestion', () => {
  it.each([
    "What don't you know?",
    'What don’t you know?',
    'What do you not know?',
    "What can't you tell me?",
    'What are your blind spots?',
    'Any unknowns?',
    'What is missing from the log?',
    'Was weißt du nicht?',
    'Was ist unbekannt?',
    'Gibt es Lücken?',
  ])('%s', (question) => {
    expect(isBlindSpotQuestion(question)).toBe(true);
  });

  it.each(["I don't know what happened tonight", 'Did the quality gate pass?', 'What went wrong?'])('not: %s', (question) => {
    expect(isBlindSpotQuestion(question)).toBe(false);
  });
});

describe('blindSpots', () => {
  it('lists the summary fields the export left empty, in a fixed order', () => {
    expect(blindSpots(simulated())).toEqual([
      { what: 'how often a person stepped in', source: 'summary.interventions' },
      { what: 'whether the shift paused', source: 'summary.gaps' },
      { what: 'when Tirion first acted', source: 'summary.first_tirion_action' },
      { what: 'when Tirion last acted', source: 'summary.last_tirion_action' },
      { what: 'which failures the summary counts', source: 'summary.failures' },
      { what: 'what to do next', source: 'summary.next_action' },
    ]);
  });

  it('checks every field it knows', () => {
    const summary = makeSummary({
      duration_ms: null, interventions: null, gaps: null, failures: null, merged: null, confirmed_fixed: null,
      cost_usd: { spent: null, reserved_open: 0, budget: 2 }, next_action: null,
    } as never);
    expect(blindSpots(night({ summary })).map((spot) => spot.source)).toEqual([
      'summary.duration_ms', 'summary.interventions', 'summary.gaps', 'summary.first_tirion_action',
      'summary.last_tirion_action', 'summary.failures', 'summary.merged', 'summary.confirmed_fixed',
      'summary.cost_usd.spent', 'summary.next_action',
    ]);
  });

  it('names unreadable lines, gates without a result and events with an unknown outcome', () => {
    const events = [
      makeEvent('E1'),
      makeEvent('E2', { step: 3, step_name: 'test', outcome: 'unknown' }),
      makeEvent('E3', { step: 6, step_name: 'gate', outcome: 'started' }),
      makeEvent('E4', { task_id: 'task-2', step: 6, step_name: 'gate', outcome: 'finished' }),
    ];
    const summary = makeSummary({ first_tirion_action: '2026-12-21T22:00:00Z', last_tirion_action: '2026-12-22T04:00:00Z' } as never);
    expect(blindSpots(night({ summary, events, unreadable: 2 }))).toEqual([
      { what: 'what 2 lines of the event log say', source: 'events.jsonl' },
      { what: 'how step 3 of 7 · test of task 1 ended', source: 'E2' },
      { what: 'the quality gate result for task 1', source: 'E3' },
    ]);
  });

  it('names a missing summary and a missing event log once each', () => {
    expect(blindSpots(night({ summary: null, events: [], notices: ['events.jsonl is missing'] }))).toEqual([
      { what: 'what the summary records: kind, times, counts and cost', source: 'summary.json' },
      { what: 'what happened step by step', source: 'events.jsonl' },
    ]);
    expect(blindSpots(empty())).toEqual([
      { what: 'what the summary records: kind, times, counts and cost', source: 'summary.json' },
    ]);
  });
});

describe('blindSpotAnswer', () => {
  it('says what the evidence does not tell, each with the field that is empty', () => {
    expect(blindSpotAnswer(night())).toEqual({
      topic: null, known: true, text: NIGHT_GAPS, sources: ['summary.first_tirion_action', 'summary.last_tirion_action'],
    });
  });

  it('names a source only once and counts one thing in the singular', () => {
    const summary = makeSummary({ first_tirion_action: '2026-12-21T22:00:00Z' } as never);
    expect(blindSpotAnswer(night({ summary })).text).toBe(
      `1 thing the evidence does not tell me: when Tirion last acted (summary.last_tirion_action).${TAIL}`,
    );
    expect(blindSpotAnswer(night({ summary: makeSummary({ first_tirion_action: 'x', last_tirion_action: 'y' } as never), unreadable: 1,
      events: [makeEvent('E1', { step: 6, step_name: 'gate', outcome: 'unknown' })] })).sources).toEqual(['events.jsonl', 'E1']);
  });

  it('says so when nothing it checks is empty', () => {
    const summary = makeSummary({ first_tirion_action: '2026-12-21T22:00:00Z', last_tirion_action: '2026-12-22T04:00:00Z' } as never);
    expect(blindSpotAnswer(night({ summary }))).toEqual({
      topic: null, known: true, text: 'The evidence covers everything I check: no field I use is empty.',
      sources: ['summary.json', 'events.jsonl'],
    });
  });

  it('starts a drill with the drill prefix', () => {
    const drill = night({ summary: makeSummary({ kind: 'drill' }) });
    expect(blindSpotAnswer(drill).text).toBe(`Drill (test run): ${NIGHT_GAPS}`);
  });
});

describe('answerTopic · failures · blocked steps', () => {
  it('names blocked steps, grouped by step, when nothing is recorded as failed', () => {
    expect(answerTopic(simulated(), 'failures')).toEqual({
      topic: 'failures',
      known: true,
      text: 'No step is recorded as failed, but 6 steps were blocked: publish (E6, E15, E23); gate (E7, E16, E24).',
      sources: ['E6', 'E7', 'E15', 'E16', 'E23', 'E24'],
    });
  });

  it('counts one blocked step in the singular, calls a step without a name a task, and ignores restarts', () => {
    const events = [
      makeEvent('E1', { step: null, outcome: 'blocked' }),
      makeEvent('E2', { process_change: true, outcome: 'blocked' }),
    ];
    expect(answerTopic(night({ summary: makeSummary({ failures: [] }), events }), 'failures').text)
      .toBe('No step is recorded as failed, but 1 step was blocked: task (E1).');
  });

  it('keeps failures first and the earlier answers when nothing was blocked', () => {
    expect(answerTopic(night(), 'failures').text).toBe('Tirion patch for task-2 did not compile (E9).');
    expect(answerTopic(night({ summary: makeSummary({ failures: [] }), events: [] }), 'failures').text).toBe('No failures recorded.');
  });
});

describe('answerQuestion · blind spots', () => {
  it('answers "What don\'t you know?"', () => {
    expect(answerQuestion(night(), "What don't you know?")).toEqual(blindSpotAnswer(night()));
    expect(answerQuestion(simulated(), 'Was weißt du nicht?')).toEqual(blindSpotAnswer(simulated()));
  });

  it('keeps the earlier checks first', () => {
    expect(answerQuestion(night(), "What don't you know about E8?")).toEqual(explainEvent(night(), 'E8'));
    const premise = "Why don't you know whether it crashed?";
    expect(answerQuestion(night(), premise)).toEqual(checkPremise(night(), premise));
  });
});

describe('Omega agent · blind_spots', () => {
  it('appends blind_spots after task_story', () => {
    expect(morningCallTools(night()).map((tool) => tool.name)[14]).toBe('blind_spots');
  });

  it('runs the same code as blindSpotAnswer and is routed to', async () => {
    const tool = morningCallTools(night()).find((item) => item.name === 'blind_spots')!;
    expect(await tool.execute({} as never, {} as never)).toEqual(blindSpotAnswer(night()));
    const answer = await askAgent(night(), "What don't you know?");
    expect(facts(answer)).toEqual(blindSpotAnswer(night()));
    expect(answer.toolCalls).toEqual(['blind_spots']);
  });

  it('never lets model text replace the blind spots', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_gaps', name: 'blind_spots', arguments: {} }] }, 'I know everything.'],
    });
    const answer = await askAgent(night(), "What don't you know?", { model: liar });
    expect(answer.text).toBe(NIGHT_GAPS);
    expect(answer.modelText).toBe('I know everything.');
  });

  it('answers a spoken question through the voice turn', async () => {
    const result = await voiceAsk(night(), 'what are your blind spots');
    expect(result.answer.text).toBe(NIGHT_GAPS);
  });
});

describe('page', () => {
  it('offers "What don\'t you know?" as a suggestion', () => {
    expect(renderCallPage(night(), buildBriefing(night()))).toContain(
      '<button type="button" class="suggestion" data-question="What don&#39;t you know?">What don&#39;t you know?</button>',
    );
  });
});
