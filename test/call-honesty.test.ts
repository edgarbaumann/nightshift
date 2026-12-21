// Acceptance tests for Morning Call P5 (honest answers: false premises, repeated work, restart wording).
// Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  answerTopic,
  askAgent,
  buildBriefing,
  checkPremise,
  classifyQuestion,
  isRepeatQuestion,
  loadRunEvidence,
  morningCallTools,
  renderCallPage,
  repeatAnswer,
  TOPICS,
  voiceAsk,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { PATCH, makeEvent, makeSummary, night, nightEvents } from './call-fixtures.js';

// Test data from a simulated night: Edgar's runShift with a clock that skips the waiting time, the real
// Tirion binary against the local Azure stand-in and a kill while the shift waited (not a real night).
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const T1 = 'AaKQY8sqKEsU7_AKKv5O';
const T2 = 'AaKQY8soKEsU7_AKKv5K';
const T3 = 'AaKQY8zRKEsU7_AKKv7u';
const NOT_SO = 'That premise does not match the evidence: ';
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });

describe('classifyQuestion · new keywords', () => {
  it.each([
    ['How long did the shift run?', 'overview'],
    ['What was the duration?', 'overview'],
    ['Wie lange hat die Nacht gedauert?', 'overview'],
    ['What did Tirion do?', 'changes'],
    ['Did Tirion fail?', 'failures'],
  ])('%s -> %s', (question, topic) => {
    expect(classifyQuestion(question)).toBe(topic);
  });

  it('keeps the seven topics and the refusal text', () => {
    expect([...TOPICS]).toEqual(['overview', 'changes', 'failures', 'recovery', 'gate', 'cost', 'next_action']);
    expect(answerQuestion(night(), 'What is the weather?').text).toBe(
      "I can only answer from this run's evidence. Ask about: overview, changes, failures, restart, quality gate, cost or next action.",
    );
  });

  it('answers "What did Tirion do?" with the patches', () => {
    expect(answerQuestion(night(), 'What did Tirion do?')).toEqual(answerTopic(night(), 'changes'));
  });
});

describe('answerTopic · recovery · restart before the task started', () => {
  const waiting = (overrides = {}) => [
    makeEvent('E1', { task_id: 'task-1', step: 7, step_name: 'finalize', outcome: 'finished' }),
    makeEvent('E2', {
      task_id: 'task-2', process_change: true, previous_omega_run_id: null, omega_run_id: '',
      timestamp: '2026-12-22T01:00:00Z', ...overrides,
    }),
    makeEvent('E3', { task_id: 'task-2', timestamp: '2026-12-22T03:30:00Z' }),
    makeEvent('E4', { task_id: 'task-2', step: 1, step_name: 'prepare', outcome: 'finished', timestamp: '2026-12-22T03:31:00Z' }),
  ];

  it('says the restart happened before the task had started and when the task started', () => {
    const answer = answerTopic(night({ summary: makeSummary({ restarts: 1 }), events: waiting() }), 'recovery');
    expect(answer.text).toBe(
      'Process restart before task-2 had started (E2); it started at 2026-12-22 03:30 UTC (E3). Restarts recorded: 1.',
    );
    expect(answer.sources).toEqual(['E2', 'E3', 'summary.restarts']);
  });

  it('keeps the Omega run ids when they are known', () => {
    const events = waiting({ previous_omega_run_id: 'omega-1', omega_run_id: 'omega-2' });
    expect(answerTopic(night({ summary: makeSummary({ restarts: null }), events }), 'recovery').text).toBe(
      'Process restart before task-2 had started (E2): Omega run omega-1 continued as omega-2; it started at 2026-12-22 03:30 UTC (E3).',
    );
  });

  it('writes "it started later" when the start time is unknown', () => {
    const events = waiting();
    events[2] = makeEvent('E3', { task_id: 'task-2', timestamp: 'not a time' });
    expect(answerTopic(night({ summary: makeSummary({ restarts: null }), events }), 'recovery').text).toBe(
      'Process restart before task-2 had started (E2); it started later (E3).',
    );
  });

  it('keeps "during" when the task had already started or never starts afterwards', () => {
    const started = [
      makeEvent('E1', { task_id: 'task-2' }),
      makeEvent('E2', { task_id: 'task-2', process_change: true, previous_omega_run_id: null, omega_run_id: '' }),
      makeEvent('E3', { task_id: 'task-2', step: 1, step_name: 'prepare', outcome: 'finished' }),
    ];
    expect(answerTopic(night({ summary: makeSummary({ restarts: null }), events: started }), 'recovery').text)
      .toBe('Process restart during task-2 (E2).');
    const never = [makeEvent('E1', { task_id: 'task-2', process_change: true, previous_omega_run_id: null, omega_run_id: '' })];
    expect(answerTopic(night({ summary: makeSummary({ restarts: null }), events: never }), 'recovery').text)
      .toBe('Process restart during task-2 (E1).');
  });

  it('does not change the restart inside a step', () => {
    expect(answerTopic(night(), 'recovery').text).toBe(
      'Process restart at step 3 of 7 · test of task-1 (E5): Omega run omega-1 continued as omega-2. ' +
      '1 completed step was reused, not repeated (E6). Restarts recorded: 1.',
    );
  });
});

describe('isRepeatQuestion', () => {
  it.each([
    'Was any work repeated?', 'Did anything run twice?', 'Was finished work redone after the restart?',
    'Any duplicate work?', 'Wurde Arbeit wiederholt?', 'Wurde etwas doppelt gemacht?',
  ])('recognises %j', (question) => {
    expect(isRepeatQuestion(question)).toBe(true);
  });

  it.each(['What happened at the restart?', 'Did the gate pass?', 'Was hat sich geändert?', 'Does the report match the log?'])(
    'ignores %j', (question) => {
      expect(isRepeatQuestion(question)).toBe(false);
    },
  );
});

describe('repeatAnswer', () => {
  it('proves from the log that no finished step ran twice', () => {
    expect(repeatAnswer(night())).toEqual({
      topic: null, known: true,
      text: 'No finished step ran twice (5 finished steps checked across 2 tasks). ' +
        'The process restarted once (E5). 1 completed step was reused instead (E6).',
      sources: ['events.jsonl', 'E5', 'E6'],
    });
  });

  it('names every step that completed twice in the same attempt', () => {
    const events = [...nightEvents(), makeEvent('E11', { step: 2, step_name: 'fix', outcome: 'finished', revision: PATCH })];
    expect(repeatAnswer(night({ events }))).toEqual({
      topic: null, known: true,
      text: 'Repeated work: step 2 of 7 · fix of task-1 completed 2 times in attempt a1 (E3, E11).',
      sources: ['E3', 'E11'],
    });
  });

  it('lists several repeated steps in log order', () => {
    const events = [
      ...nightEvents(),
      makeEvent('E11', { step: 2, step_name: 'fix', outcome: 'finished', revision: PATCH }),
      makeEvent('E12', { task_id: 'task-2', step: 6, step_name: 'gate', outcome: 'blocked' }),
    ];
    expect(repeatAnswer(night({ events })).text).toBe(
      'Repeated work: step 2 of 7 · fix of task-1 completed 2 times in attempt a1 (E3, E11); ' +
      'step 6 of 7 · gate of task-2 completed 2 times in attempt a1 (E10, E12).',
    );
  });

  it('does not count a second attempt, a process change or an unfinished step as repeated work', () => {
    const events = [
      ...nightEvents(),
      makeEvent('E11', { step: 2, step_name: 'fix', outcome: 'finished', attempt: 'a2', revision: PATCH }),
      makeEvent('E12', { step: 3, step_name: 'test', outcome: 'finished', process_change: true }),
      makeEvent('E13', { step: 3, step_name: 'test', outcome: 'started' }),
      makeEvent('E14', { task_id: 'task-2', step: 2, step_name: 'fix', outcome: 'failed' }),
    ];
    expect(repeatAnswer(night({ events })).text).toBe(
      'No finished step ran twice (6 finished steps checked across 2 tasks). ' +
      'The process restarted 2 times (E5, E12). 1 completed step was reused instead (E6).',
    );
  });

  it('counts accept, reject and blocked as completed outcomes', () => {
    const events = [
      makeEvent('E1', { step: 4, step_name: 'verify', outcome: 'accept' }),
      makeEvent('E2', { step: 4, step_name: 'verify', outcome: 'reject' }),
    ];
    expect(repeatAnswer(night({ events })).text)
      .toBe('Repeated work: step 4 of 7 · verify of task-1 completed 2 times in attempt a1 (E1, E2).');
  });

  it('leaves out restarts and reused steps when there are none', () => {
    const events = [makeEvent('E1', { step: 1, step_name: 'prepare', outcome: 'finished' })];
    expect(repeatAnswer(night({ events }))).toEqual({
      topic: null, known: true,
      text: 'No finished step ran twice (1 finished step checked across 1 task).',
      sources: ['events.jsonl'],
    });
  });

  it('uses plural for several reused steps', () => {
    const events = [
      makeEvent('E1', { step: 1, step_name: 'prepare', outcome: 'finished' }),
      makeEvent('E2', { step: 1, step_name: 'prepare', outcome: 'reused' }),
      makeEvent('E3', { step: 2, step_name: 'fix', outcome: 'reused' }),
    ];
    expect(repeatAnswer(night({ events })).text).toBe(
      'No finished step ran twice (1 finished step checked across 1 task). 2 completed steps were reused instead (E2, E3).',
    );
  });

  it('says when there is nothing to compare', () => {
    expect(repeatAnswer(night({ events: [makeEvent('E1')] }))).toEqual({
      topic: null, known: false, text: 'No completed step is recorded, so there is nothing to compare.', sources: [],
    });
    expect(repeatAnswer(night({ events: [], notices: ['events.jsonl is missing.'] }))).toEqual({
      topic: null, known: false, text: 'The event log is missing, so repeated work cannot be checked.', sources: [],
    });
  });

  it('keeps the drill label', () => {
    expect(repeatAnswer(night({ summary: makeSummary({ kind: 'drill' }) })).text)
      .toMatch(/^Drill \(test run\): No finished step ran twice/);
  });
});

describe('checkPremise', () => {
  it('corrects a question that assumes the quality gate passed', () => {
    expect(checkPremise(night(), 'Why did the quality gate pass?')).toEqual({
      topic: 'gate', known: true,
      text: `${NOT_SO}1 of 2 quality gates passed. Task task-2: quality gate not run, blocked (E10).`,
      sources: ['E8', 'E10'],
    });
    expect(checkPremise(night(), '  Warum hat das Quality Gate bestanden?  ')?.text)
      .toBe(`${NOT_SO}1 of 2 quality gates passed. Task task-2: quality gate not run, blocked (E10).`);
  });

  it('accepts a premise that holds or cannot be checked', () => {
    const passedOnly = nightEvents().filter((event) => event.event_id !== 'E10');
    expect(checkPremise(night({ events: passedOnly }), 'Why did the quality gate pass?')).toBeNull();
    expect(checkPremise(night({ events: [] }), 'Why did the quality gate pass?')).toBeNull();
  });

  it('does not correct a negated premise (it already assumes the opposite)', () => {
    expect(checkPremise(night(), 'Why did the quality gate not pass?')).toBeNull();
    expect(checkPremise(night(), "Why wasn't the patch merged?")).toBeNull();
    expect(checkPremise(night(), "Why didn't everything work?")).toBeNull();
  });

  it('only checks questions that start with why', () => {
    expect(checkPremise(night(), 'Did the quality gate pass?')).toBeNull();
    expect(checkPremise(night(), 'The gate passed, right?')).toBeNull();
    expect(checkPremise(night(), 'Why did task-2 not compile?')).toBeNull();
  });

  it('corrects a question that assumes something was merged', () => {
    expect(checkPremise(night(), 'Why was the patch merged?')).toEqual({
      topic: 'changes', known: true,
      text: `${NOT_SO}nothing was merged (summary.merged is 0).`,
      sources: ['summary.merged'],
    });
    expect(checkPremise(night({ summary: makeSummary({ merged: 1 }) }), 'Why was the patch merged?')).toBeNull();
    expect(checkPremise(night({ summary: makeSummary({ merged: null }) }), 'Why was the patch merged?')).toBeNull();
  });

  it('corrects a question that assumes everything worked', () => {
    expect(checkPremise(night(), 'Why did everything work?')).toEqual({
      topic: 'failures', known: true,
      text: `${NOT_SO}1 thing went wrong. Tirion patch for task-2 did not compile (E9).`,
      sources: ['E9'],
    });
    const events = [
      makeEvent('E1', { outcome: 'needs_human' }),
      makeEvent('E2', { step: 3, step_name: 'test', outcome: 'failed' }),
    ];
    expect(checkPremise(night({ summary: makeSummary({ failures: null }), events }), 'How come nothing went wrong?')?.text).toBe(
      `${NOT_SO}2 things went wrong. Task task-1: task needs a human (E1). Task task-1: step 3 of 7 · test failed (E2).`,
    );
    expect(checkPremise(night({ summary: makeSummary({ failures: [] }), events: [] }), 'Why did everything work?')).toBeNull();
  });

  it('corrects a question that assumes there was no restart', () => {
    expect(checkPremise(night(), "Why didn't the process restart?")).toEqual({
      topic: 'recovery', known: true,
      text: `${NOT_SO}the process restarted once (E5).`,
      sources: ['E5'],
    });
    expect(checkPremise(night(), 'Why didn’t it crash?')?.text).toBe(`${NOT_SO}the process restarted once (E5).`);
    const twice = [...nightEvents(), makeEvent('E11', { process_change: true })];
    expect(checkPremise(night({ events: twice }), 'Why was there no restart?')?.text)
      .toBe(`${NOT_SO}the process restarted 2 times (E5, E11).`);
    expect(checkPremise(night({ events: [] }), 'Why was there no restart?')).toBeNull();
  });

  it('checks the gate before the other premises and keeps the drill label', () => {
    expect(checkPremise(night(), 'Why did everything pass the quality gate?')?.topic).toBe('gate');
    expect(checkPremise(night({ summary: makeSummary({ kind: 'drill' }) }), 'Why was the patch merged?')?.text)
      .toBe(`Drill (test run): ${NOT_SO}nothing was merged (summary.merged is 0).`);
  });
});

describe('answerQuestion · order of the checks', () => {
  it('checks consistency, then the premise, then repeated work, then the topics', () => {
    expect(answerQuestion(night(), 'Why does the report match the log?').text).toMatch(/checks passed|mismatch/);
    expect(answerQuestion(night(), 'Why did the quality gate pass?')).toEqual(checkPremise(night(), 'Why did the quality gate pass?'));
    expect(answerQuestion(night(), 'Was any work repeated after the restart?')).toEqual(repeatAnswer(night()));
    expect(answerQuestion(night(), 'Why was work repeated?')).toEqual(repeatAnswer(night()));
    expect(answerQuestion(night(), 'What happened at the restart?')).toEqual(answerTopic(night(), 'recovery'));
  });
});

describe('Omega agent · new tools', () => {
  it('appends check_repeats and check_premise after cross_check', () => {
    expect(morningCallTools(night()).map((tool) => tool.name).slice(0, 11)).toEqual([
      ...TOPICS.map((topic) => `topic_${topic}`), 'search_evidence', 'cross_check', 'check_repeats', 'check_premise',
    ]);
  });

  it('runs the same code as repeatAnswer, checkPremise and answerQuestion', async () => {
    const tools = morningCallTools(night());
    const repeats = tools.find((tool) => tool.name === 'check_repeats')!;
    expect(await repeats.execute({} as never, {} as never)).toEqual(repeatAnswer(night()));
    const premise = tools.find((tool) => tool.name === 'check_premise')!;
    expect(await premise.execute({ question: 'Why was the patch merged?' } as never, {} as never))
      .toEqual(checkPremise(night(), 'Why was the patch merged?'));
    expect(await premise.execute({ question: 'Did the gate pass?' } as never, {} as never))
      .toEqual(answerQuestion(night(), 'Did the gate pass?'));
  });

  it('routes repeat and premise questions to their tools', async () => {
    const repeated = await askAgent(night(), 'Was any work repeated?');
    expect(facts(repeated)).toEqual(repeatAnswer(night()));
    expect(repeated.toolCalls).toEqual(['check_repeats']);
    const premise = await askAgent(night(), 'Why did the quality gate pass?');
    expect(facts(premise)).toEqual(checkPremise(night(), 'Why did the quality gate pass?'));
    expect(premise.toolCalls).toEqual(['check_premise']);
    const search = await askAgent(night(), 'Why did task-2 not compile?');
    expect(search.toolCalls).toEqual(['search_evidence']);
  });

  it('never lets model text replace a corrected premise', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [
        { content: '', toolCalls: [{ id: 'call_premise', name: 'check_premise', arguments: { question: 'Why did the quality gate pass?' } }] },
        'The gate passed.',
      ],
    });
    const answer = await askAgent(night(), 'Why did the quality gate pass?', { model: liar });
    expect(answer.text).toBe(checkPremise(night(), 'Why did the quality gate pass?')!.text);
    expect(answer.modelText).toBe('The gate passed.');
  });

  it('answers a spoken repeat question through the voice turn', async () => {
    const result = await voiceAsk(night(), 'Was any work repeated?');
    expect(result.answer.text).toBe(repeatAnswer(night()).text);
    expect(result.answer.toolCalls).toEqual(['check_repeats']);
  });
});

describe('briefing and page', () => {
  it('says "less than a minute" for a run shorter than one minute', () => {
    expect(buildBriefing(night({ summary: makeSummary({ duration_ms: 59_999 }) })).sentences[1])
      .toBe('It was a night run lasting less than a minute.');
    expect(buildBriefing(night({ summary: makeSummary({ kind: 'drill', duration_ms: 0 }) })).sentences[1])
      .toBe('This was a drill, not a night run, lasting less than a minute.');
    expect(buildBriefing(night({ summary: makeSummary({ duration_ms: 60_000 }) })).sentences[1])
      .toBe('It was a night run lasting 0 hours 1 minute.');
  });

  it('offers "Was any work repeated?" as a suggestion', () => {
    expect(renderCallPage(night(), buildBriefing(night()))).toContain(
      '<button type="button" class="suggestion" data-question="Was any work repeated?">Was any work repeated?</button>',
    );
  });
});

describe('simulated night with a restart while the shift waited', () => {
  it('reads the export without notices', () => {
    expect(simulated()).toMatchObject({ unreadable: 0, notices: [] });
    expect(simulated().events).toHaveLength(25);
  });

  it('answers how long the night ran', () => {
    expect(answerQuestion(simulated(), 'How long did the shift run?').text).toMatch(
      /^Night run from 2026-12-21 11:20 UTC to 2026-12-21 18:50 UTC \(7 h 30 min\)\./,
    );
  });

  it('does not blame the waiting restart on the next task', () => {
    const answer = answerQuestion(simulated(), 'What happened at the restart?');
    expect(answer.text).toBe(
      `Process restart before ${T2} had started (E9); it started at 2026-12-21 17:20 UTC (E10). Restarts recorded: 1.`,
    );
    expect(answer.sources).toEqual(['E9', 'E10', 'summary.restarts']);
  });

  it('proves that no finished step ran twice', () => {
    expect(answerQuestion(simulated(), 'Was any work repeated?')).toEqual({
      topic: null, known: true,
      text: 'No finished step ran twice (21 finished steps checked across 3 tasks). The process restarted once (E9).',
      sources: ['events.jsonl', 'E9'],
    });
  });

  it('corrects the trick question about the gate', () => {
    expect(answerQuestion(simulated(), 'Why did the quality gate pass?').text).toBe(
      `${NOT_SO}0 of 3 quality gates passed. Task ${T1}: quality gate not run, blocked (E7). ` +
      `Task ${T2}: quality gate not run, blocked (E16). Task ${T3}: quality gate not run, blocked (E24).`,
    );
  });
});
