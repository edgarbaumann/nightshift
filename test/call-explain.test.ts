// Acceptance tests for Morning Call P7 (open the evidence: explain one event, tell one task, clickable event IDs).
// Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  answerTopic,
  askAgent,
  CALL_PAGE_SCRIPT,
  CALL_PAGE_STYLE,
  eventIdIn,
  explainEvent,
  loadRunEvidence,
  morningCallTools,
  repeatAnswer,
  storyAnswer,
  storyLines,
  taskAnswer,
  taskIdIn,
  voiceAsk,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const T2 = 'AaKQY8soKEsU7_AKKv5K';
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });

const AT = 'at 2026-12-21 22:00 UTC';
const TASK_1_LINE =
  '22:00 Task 1 (task-1): started (E1); patch ccccccc (E3); process restarted (E5); fix reused, not repeated (E6); ' +
  'quality gate passed (E8).';

describe('eventIdIn', () => {
  it.each([
    ['What is E9?', 'E9'],
    ['show me e12', 'E12'],
    ['what is e 9', 'E9'],
    ['Explain E009, please', 'E9'],
    ['Was ist E5?', 'E5'],
  ])('%s -> %s', (question, id) => {
    expect(eventIdIn(question)).toBe(id);
  });

  it.each(['Did the gate pass?', 'How did the e2e test go?', 'What happened to task 2?', 'case 9'])('none in: %s', (question) => {
    expect(eventIdIn(question)).toBeNull();
  });
});

describe('explainEvent', () => {
  it('explains a gate event with its web link', () => {
    expect(explainEvent(night(), 'E8')).toEqual({
      topic: null,
      known: true,
      text: `E8 ${AT}: step 6 of 7 · gate finished. Task 1 (task-1). Attempt a1. Omega run omega-2. ` +
        'Evidence: https://sonarcloud.io/project/overview?id=test-only.',
      sources: ['E8'],
    });
  });

  it('never shows evidence that is not a web link', () => {
    expect(explainEvent(night(), 'E10').text).toBe(
      `E10 ${AT}: step 6 of 7 · gate blocked. Task 2 (task-2). Attempt a1. Omega run omega-1. ` +
      'Evidence: not a web link, not shown.',
    );
  });

  it('explains a restart with both Omega runs, a patch with its revision and a task start', () => {
    expect(explainEvent(night(), 'E5').text).toBe(
      `E5 ${AT}: process restart at step 3 of 7 · test. Task 1 (task-1). Attempt a1. Omega run omega-1 continued as omega-2.`,
    );
    expect(explainEvent(night(), 'E3').text).toBe(
      `E3 ${AT}: step 2 of 7 · fix finished. Task 1 (task-1). Attempt a1. Omega run omega-1. Revision ccccccc.`,
    );
    expect(explainEvent(night(), 'E1').text).toBe(`E1 ${AT}: task started. Task 1 (task-1). Attempt a1. Omega run omega-1.`);
  });

  it('words the outcomes for people', () => {
    const events = [
      makeEvent('E1', { step: 4, step_name: 'verify', outcome: 'accept' }),
      makeEvent('E2', { step: 4, step_name: 'verify', outcome: 'reject' }),
      makeEvent('E3', { step: 7, step_name: 'finalize', outcome: 'needs_human' }),
      makeEvent('E4', { step: 3, step_name: 'test', outcome: 'unknown' }),
      makeEvent('E5', { step: 2, step_name: 'fix', outcome: 'reused' }),
    ];
    const evidence = night({ events });
    expect(['E1', 'E2', 'E3', 'E4', 'E5'].map((id) => explainEvent(evidence, id).text.split('. ')[0])).toEqual([
      `E1 ${AT}: step 4 of 7 · verify accepted`,
      `E2 ${AT}: step 4 of 7 · verify rejected`,
      `E3 ${AT}: step 7 of 7 · finalize needs a human`,
      `E4 ${AT}: step 3 of 7 · test with an unknown outcome`,
      `E5 ${AT}: step 2 of 7 · fix reused`,
    ]);
  });

  it('leaves out what the event does not record and says when the time is unknown', () => {
    const events = [
      makeEvent('E1', {
        timestamp: 'late', task_id: '', attempt: '' as never, omega_run_id: '', process_change: true, previous_omega_run_id: null,
      }),
      makeEvent('E2', { omega_run_id: '', previous_omega_run_id: 'omega-0', process_change: true }),
    ];
    expect(explainEvent(night({ events }), 'E1').text).toBe('E1 (time unknown): process restart.');
    expect(explainEvent(night({ events }), 'E2').text).toBe(
      `E2 ${AT}: process restart. Task task-1. Attempt a1. Omega run omega-0 continued as unknown.`,
    );
  });

  it('uses the first event when an ID appears twice', () => {
    const events = [makeEvent('E1', { outcome: 'started' }), makeEvent('E1', { outcome: 'failed' })];
    expect(explainEvent(night({ events }), 'E1').text).toMatch(/: task started\./);
  });

  it('says so when the event or the log does not exist', () => {
    expect(explainEvent(night(), 'E99')).toEqual({
      topic: null, known: false, text: 'There is no event E99 in events.jsonl.', sources: [],
    });
    expect(explainEvent(night({ events: [], notices: ['events.jsonl is missing'] }), 'E9')).toEqual({
      topic: null, known: false, text: 'The event log is missing, so E9 cannot be shown.', sources: [],
    });
  });

  it('starts a drill with the drill prefix', () => {
    const drill = night({ summary: makeSummary({ kind: 'drill' }) });
    expect(explainEvent(drill, 'E1').text).toMatch(/^Drill \(test run\): E1 at /);
    expect(explainEvent(drill, 'E99').text).toBe('Drill (test run): There is no event E99 in events.jsonl.');
  });
});

describe('storyLines', () => {
  it('returns the lines of the story with their task, without the shift start and end', () => {
    expect(storyLines(simulated()).map((line) => [line.task, line.sources[0]])).toEqual([
      ['AaKQY8sqKEsU7_AKKv5O', 'E1'], [T2, 'E9'], [T2, 'E10'], ['AaKQY8zRKEsU7_AKKv7u', 'E18'],
    ]);
    const lines = storyLines(night());
    expect(lines[0]).toEqual({ task: 'task-1', text: TASK_1_LINE, sources: ['E1', 'E3', 'E5', 'E6', 'E8'] });
    expect(storyAnswer(night()).text).toContain(lines.map((line) => line.text).join(' '));
  });

  it('gives a restart without a task the empty task', () => {
    const events = [makeEvent('E1', { task_id: '', process_change: true })];
    expect(storyLines(night({ events }))).toEqual([{ task: '', text: '22:00 Process restarted (E1).', sources: ['E1'] }]);
  });
});

describe('taskIdIn and taskAnswer', () => {
  it.each([
    ['What happened to task 2?', 'task-2'],
    ['What happened with task-1?', 'task-1'],
    ['What about task #1?', 'task-1'],
    ['Was war mit Aufgabe 2?', 'task-2'],
    ['Wie lief task 1?', 'task-1'],
  ])('%s -> %s', (question, task) => {
    expect(taskIdIn(night(), question)).toBe(task);
  });

  it.each(['What happened to task 7?', 'Tell me about task-2', 'Why did task-2 not compile?', 'What happened at the restart?'])(
    'no task in: %s', (question) => {
      expect(taskIdIn(night(), question)).toBeNull();
    },
  );

  it('matches a full task ID, the longest one first', () => {
    const events = [makeEvent('E1', { task_id: 'task-1' }), makeEvent('E2', { task_id: 'task-10' })];
    expect(taskIdIn(night({ events }), 'What happened to TASK-10?')).toBe('task-10');
    expect(taskIdIn(simulated(), `What happened to ${T2.toLowerCase()}?`)).toBe(T2);
  });

  it('tells one task with its lines from the story', () => {
    expect(taskAnswer(night(), 'task-1')).toEqual({
      topic: null, known: true, text: TASK_1_LINE, sources: ['E1', 'E3', 'E5', 'E6', 'E8'],
    });
  });

  it('includes a restart that happened before the task started', () => {
    expect(taskAnswer(simulated(), T2)).toEqual({
      topic: null,
      known: true,
      text: '14:25 Process restarted (E9). ' +
        `17:20 Task 2 (${T2}): started (E10); patch ef3937f (E12); verify accepted (E14); publish blocked (E15); ` +
        'quality gate not run, blocked (E16).',
      sources: ['E9', 'E10', 'E12', 'E14', 'E15', 'E16'],
    });
  });

  it('says so for a task that is not in the log, and prefixes a drill', () => {
    expect(taskAnswer(night(), 'nope')).toEqual({
      topic: null, known: false, text: 'There is no task nope in events.jsonl.', sources: [],
    });
    expect(taskAnswer(night({ summary: makeSummary({ kind: 'drill' }) }), 'task-1').text).toBe(`Drill (test run): ${TASK_1_LINE}`);
  });
});

describe('answerQuestion · order of the checks', () => {
  it('answers event and task questions', () => {
    expect(answerQuestion(night(), 'What is E8?')).toEqual(explainEvent(night(), 'E8'));
    expect(answerQuestion(night(), 'What happened to task 1?')).toEqual(taskAnswer(night(), 'task-1'));
  });

  it('checks repeated work before an event, an event before a task, a task before the story', () => {
    expect(answerQuestion(night(), 'Was E3 repeated?')).toEqual(repeatAnswer(night()));
    expect(answerQuestion(night(), 'What happened to task 1 at E5?')).toEqual(explainEvent(night(), 'E5'));
    expect(answerQuestion(night(), 'What happened to task 1, step by step?')).toEqual(taskAnswer(night(), 'task-1'));
  });

  it('falls back to the topics for an unknown task', () => {
    expect(answerQuestion(night(), 'What happened to task 7?')).toEqual(answerTopic(night(), 'overview'));
  });
});

describe('Omega agent · explain_event and task_story', () => {
  it('appends explain_event and task_story after tell_story', () => {
    expect(morningCallTools(night()).map((tool) => tool.name).slice(11, 14)).toEqual(['tell_story', 'explain_event', 'task_story']);
  });

  it('runs the same code as explainEvent and taskAnswer', async () => {
    const tools = morningCallTools(night());
    const explain = tools.find((tool) => tool.name === 'explain_event')!;
    expect(await explain.execute({ id: 'E8' } as never, {} as never)).toEqual(explainEvent(night(), 'E8'));
    const task = tools.find((tool) => tool.name === 'task_story')!;
    expect(await task.execute({ task: 'task-2' } as never, {} as never)).toEqual(taskAnswer(night(), 'task-2'));
  });

  it('routes event and task questions to their tools', async () => {
    const event = await askAgent(night(), 'What is E8?');
    expect(facts(event)).toEqual(explainEvent(night(), 'E8'));
    expect(event.toolCalls).toEqual(['explain_event']);
    const task = await askAgent(simulated(), 'What happened to task 2?');
    expect(facts(task)).toEqual(taskAnswer(simulated(), T2));
    expect(task.toolCalls).toEqual(['task_story']);
  });

  it('never lets model text replace an explained event', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_event', name: 'explain_event', arguments: { id: 'E10' } }] }, 'The gate passed.'],
    });
    const answer = await askAgent(night(), 'What is E10?', { model: liar });
    expect(answer.text).toBe(explainEvent(night(), 'E10').text);
    expect(answer.modelText).toBe('The gate passed.');
  });

  it('answers a spoken event question through the voice turn', async () => {
    const result = await voiceAsk(night(), 'what is e 8');
    expect(result.answer.text).toBe(explainEvent(night(), 'E8').text);
    expect(result.answer.toolCalls).toEqual(['explain_event']);
  });
});

describe('page · event IDs you can click', () => {
  it('turns event ID sources into buttons that ask about the event', () => {
    for (const part of ["/^E\\d+$/.test(source)", "element('button', 'source', source)", "'What is ' + source + '?'"]) {
      expect(CALL_PAGE_SCRIPT).toContain(part);
    }
    expect(CALL_PAGE_SCRIPT).not.toContain('innerHTML');
    expect(CALL_PAGE_STYLE).toContain('.source');
  });
});
