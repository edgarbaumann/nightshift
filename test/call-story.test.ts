// Acceptance tests for Morning Call P6 (the night as a short story: one line per task, every turn with its event).
// Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askAgent,
  checkPremise,
  isStoryQuestion,
  loadRunEvidence,
  morningCallTools,
  renderCallPage,
  buildBriefing,
  storyAnswer,
  taskNumbers,
  voiceAsk,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const T1 = 'AaKQY8sqKEsU7_AKKv5O';
const T2 = 'AaKQY8soKEsU7_AKKv5K';
const T3 = 'AaKQY8zRKEsU7_AKKv7u';
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });

const NIGHT_STORY =
  'Shift started at 2026-12-21 21:30 UTC. ' +
  '22:00 Task 1 (task-1): started (E1); patch ccccccc (E3); process restarted (E5); fix reused, not repeated (E6); ' +
  'quality gate passed (E8). ' +
  '22:00 Task 2 (task-2): fix failed (E9); quality gate not run, blocked (E10). ' +
  'Shift ended at 2026-12-22 05:00 UTC after 7 h 30 min.';

describe('isStoryQuestion', () => {
  it.each([
    'Walk me through the night',
    'Can you walk me through it?',
    'Show me the timeline',
    'Tell me the story of the night',
    'What happened, step by step?',
    'In chronological order, please',
    'Chronological view?',
    'Hour by hour, what happened?',
    'Erzähl mir die Nacht der Reihe nach',
    'Wie war der Ablauf?',
  ])('%s', (question) => {
    expect(isStoryQuestion(question)).toBe(true);
  });

  it.each([
    'What happened at the restart?', 'Did the quality gate pass?', 'What happened tonight?', 'Was any work repeated?',
    'Is everything in order?', 'What is the history of task-1?',
  ])(
    'not: %s', (question) => {
      expect(isStoryQuestion(question)).toBe(false);
    },
  );
});

describe('taskNumbers', () => {
  it('numbers tasks from 1 in the order of their first event and skips empty ids and restarts', () => {
    const events = [
      makeEvent('E1', { task_id: '' }),
      makeEvent('E2', { task_id: 'b', process_change: true }),
      makeEvent('E3', { task_id: 'a' }),
      makeEvent('E4', { task_id: 'b' }),
      makeEvent('E5', { task_id: 'a' }),
    ];
    expect([...taskNumbers(events)]).toEqual([['a', 1], ['b', 2]]);
  });
});

describe('storyAnswer', () => {
  it('tells the night as one line per task with every turn and its event', () => {
    expect(storyAnswer(night())).toEqual({
      topic: null,
      known: true,
      text: NIGHT_STORY,
      sources: ['summary.started_at', 'E1', 'E3', 'E5', 'E6', 'E8', 'E9', 'E10', 'summary.ended_at', 'summary.duration_ms'],
    });
  });

  it('gives a restart its own line when its task has not started yet', () => {
    const events = [
      makeEvent('E1', { task_id: 'task-1', timestamp: '2026-12-21T22:00:00Z' }),
      makeEvent('E2', { task_id: 'task-2', process_change: true, timestamp: '2026-12-22T01:15:00Z' }),
      makeEvent('E3', { task_id: 'task-2', timestamp: '2026-12-22T03:30:00Z' }),
    ];
    expect(storyAnswer(night({ events, summary: null })).text).toBe(
      '22:00 Task 1 (task-1): started (E1). 01:15 Process restarted (E2). 03:30 Task 2 (task-2): started (E3).',
    );
  });

  it('gives a restart without a task its own line', () => {
    const events = [makeEvent('E1', { task_id: '', process_change: true })];
    expect(storyAnswer(night({ events, summary: null })).text).toBe('22:00 Process restarted (E1).');
  });

  it('names accepted, blocked, rejected and human steps, and a reuse without a step name', () => {
    const events = [
      makeEvent('E1', { step: 4, step_name: 'verify', outcome: 'accept' }),
      makeEvent('E2', { step: 5, step_name: 'publish', outcome: 'blocked' }),
      makeEvent('E3', { step: 4, step_name: 'verify', outcome: 'reject' }),
      makeEvent('E4', { step: 7, step_name: 'finalize', outcome: 'needs_human' }),
      makeEvent('E5', { step: 2, step_name: null, outcome: 'reused' }),
      makeEvent('E6', { step: null, outcome: 'failed' }),
    ];
    expect(storyAnswer(night({ events, summary: null })).text).toBe(
      '22:00 Task 1 (task-1): verify accepted (E1); publish blocked (E2); verify was rejected (E3); ' +
      'finalize needs a human (E4); step reused, not repeated (E5); task failed (E6).',
    );
  });

  it('reports a failed quality gate and skips a gate whose result is unknown', () => {
    const events = [
      makeEvent('E1', { step: 6, step_name: 'gate', outcome: 'started' }),
      makeEvent('E2', { step: 6, step_name: 'gate', outcome: 'failed' }),
      makeEvent('E3', { step: 6, step_name: 'gate', outcome: 'reject' }),
      makeEvent('E4', { step: 6, step_name: 'gate', outcome: 'unknown' }),
    ];
    expect(storyAnswer(night({ events, summary: null })).text).toBe(
      '22:00 Task 1 (task-1): quality gate failed (E2); quality gate failed (E3).',
    );
  });

  it('keeps a task line without turning points honest', () => {
    const events = [makeEvent('E1', { step: 1, step_name: 'prepare', outcome: 'finished' })];
    expect(storyAnswer(night({ events, summary: null }))).toEqual({
      topic: null, known: true, text: '22:00 Task 1 (task-1): no turning point recorded (E1).', sources: ['E1'],
    });
  });

  it('writes --:-- for an event time it cannot read', () => {
    const events = [makeEvent('E1', { timestamp: '22:00' })];
    expect(storyAnswer(night({ events, summary: null })).text).toBe('--:-- Task 1 (task-1): started (E1).');
  });

  it('leaves out the shift start and end it cannot read, and an unknown duration', () => {
    const summary = makeSummary({ started_at: 'yesterday', ended_at: '2026-12-22T05:00:00Z', duration_ms: null });
    const answer = storyAnswer(night({ summary, events: [makeEvent('E1')] }));
    expect(answer.text).toBe('22:00 Task 1 (task-1): started (E1). Shift ended at 2026-12-22 05:00 UTC.');
    expect(answer.sources).toEqual(['E1', 'summary.ended_at']);
  });

  it('starts a drill with the drill prefix', () => {
    const summary = makeSummary({ kind: 'drill' });
    expect(storyAnswer(night({ summary })).text).toBe(`Drill (test run): ${NIGHT_STORY}`);
  });

  it('says so when the event log is missing or empty', () => {
    expect(storyAnswer(night({ events: [], notices: ['events.jsonl is missing'] }))).toEqual({
      topic: null, known: false, text: 'The event log is missing, so there is no story to tell.', sources: [],
    });
    expect(storyAnswer(night({ events: [] }))).toEqual({
      topic: null, known: false, text: 'The event log has no events, so there is no story to tell.', sources: [],
    });
  });
});

describe('answerQuestion · story', () => {
  it('answers story questions with the story', () => {
    expect(answerQuestion(night(), 'Walk me through the night')).toEqual(storyAnswer(night()));
  });

  it('keeps the earlier checks first', () => {
    expect(answerQuestion(night(), 'Does the report match the log? Walk me through it.'))
      .toEqual(answerQuestion(night(), 'Does the report match the log?'));
    const premise = 'Why did everything pass? Tell me the story.';
    expect(answerQuestion(night(), premise)).toEqual(checkPremise(night(), premise));
    expect(answerQuestion(night(), 'Was any work repeated, step by step?').text).toMatch(/^No finished step ran twice/);
  });
});

describe('Omega agent · tell_story', () => {
  it('appends tell_story after the P5 tools', () => {
    expect(morningCallTools(night()).map((tool) => tool.name)[11]).toBe('tell_story');
  });

  it('runs the same code as storyAnswer', async () => {
    const story = morningCallTools(night()).find((tool) => tool.name === 'tell_story')!;
    expect(await story.execute({} as never, {} as never)).toEqual(storyAnswer(night()));
  });

  it('routes story questions to tell_story', async () => {
    const answer = await askAgent(night(), 'Walk me through the night');
    expect(facts(answer)).toEqual(storyAnswer(night()));
    expect(answer.toolCalls).toEqual(['tell_story']);
  });

  it('never lets model text replace the story', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_story', name: 'tell_story', arguments: {} }] }, 'A quiet night.'],
    });
    const answer = await askAgent(night(), 'Walk me through the night', { model: liar });
    expect(answer.text).toBe(NIGHT_STORY);
    expect(answer.modelText).toBe('A quiet night.');
  });

  it('answers a spoken story question through the voice turn', async () => {
    const result = await voiceAsk(night(), 'Walk me through the night');
    expect(result.answer.text).toBe(NIGHT_STORY);
    expect(result.answer.toolCalls).toEqual(['tell_story']);
  });
});

describe('page', () => {
  it('offers "Walk me through the night" as a suggestion', () => {
    expect(renderCallPage(night(), buildBriefing(night()))).toContain(
      '<button type="button" class="suggestion" data-question="Walk me through the night">Walk me through the night</button>',
    );
  });
});

describe('simulated night with a restart while the shift waited', () => {
  it('tells the night with the restart on its own line between task 1 and task 2', () => {
    const answer = storyAnswer(simulated());
    expect(answer.text).toBe(
      'Shift started at 2026-12-21 11:20 UTC. ' +
      `11:20 Task 1 (${T1}): started (E1); patch 4652003 (E3); verify accepted (E5); publish blocked (E6); ` +
      'quality gate not run, blocked (E7). ' +
      '14:25 Process restarted (E9). ' +
      `17:20 Task 2 (${T2}): started (E10); patch ef3937f (E12); verify accepted (E14); publish blocked (E15); ` +
      'quality gate not run, blocked (E16). ' +
      `17:20 Task 3 (${T3}): started (E18); patch f912e1d (E20); verify accepted (E22); publish blocked (E23); ` +
      'quality gate not run, blocked (E24). ' +
      'Shift ended at 2026-12-21 18:50 UTC after 7 h 30 min.',
    );
    expect(answer.sources).toEqual([
      'summary.started_at', 'E1', 'E3', 'E5', 'E6', 'E7', 'E9', 'E10', 'E12', 'E14', 'E15', 'E16',
      'E18', 'E20', 'E22', 'E23', 'E24', 'summary.ended_at', 'summary.duration_ms',
    ]);
  });
});
