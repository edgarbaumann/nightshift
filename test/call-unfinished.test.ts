// Acceptance tests for Morning Call P12 ("What went wrong?" names tasks that started but never finished,
// even when the export records no failure). Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  answerTopic,
  askAgent,
  loadRunEvidence,
  unfinishedLine,
  unfinishedTasks,
} from '../src/call/index.js';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const T3 = 'AaKQY8zRKEsU7_AKKv7u';
// The simulated night cut after task 3's fix: what the export shows when a task fails and the shift moves on.
const cut = () => {
  const evidence = simulated();
  return { ...evidence, events: evidence.events.filter((event) => !['E21', 'E22', 'E23', 'E24', 'E25'].includes(event.event_id)) };
};
const done = (id: string, task = 'task-1') => makeEvent(id, { task_id: task, step: 7, step_name: 'finalize', outcome: 'finished' });

describe('unfinishedTasks', () => {
  it('lists started tasks without a finished finalize step, in task order, with their last event', () => {
    const events = [
      makeEvent('E1'),
      done('E2'),
      makeEvent('E3', { task_id: 'task-2' }),
      makeEvent('E4', { task_id: 'task-2', step: 1, step_name: 'prepare', outcome: 'finished' }),
      makeEvent('E5', { task_id: 'task-2', process_change: true }),
      makeEvent('E6', { task_id: 'task-3', step: 1, step_name: 'prepare', outcome: 'finished' }),
    ];
    const result = unfinishedTasks(night({ events }));
    expect(result.map((item) => [item.task, item.number, item.last.event_id])).toEqual([['task-2', 2, 'E4']]);
  });

  it('ignores a finalize step that did not finish and returns nothing without an event log', () => {
    const events = [makeEvent('E1'), makeEvent('E2', { step: 7, step_name: 'finalize', outcome: 'started' })];
    expect(unfinishedTasks(night({ events })).map((item) => item.last.event_id)).toEqual(['E2']);
    expect(unfinishedTasks(night({ events, notices: ['events.jsonl is missing'] }))).toEqual([]);
  });

  it('finds the task the cut night never finished', () => {
    expect(unfinishedTasks(cut()).map((item) => [item.task, item.number, item.last.event_id])).toEqual([[T3, 3, 'E20']]);
    expect(unfinishedTasks(simulated())).toEqual([]);
  });
});

describe('unfinishedLine', () => {
  it('says after which step a task stopped, or during it when the step only started', () => {
    const line = (last: Parameters<typeof makeEvent>[1]) =>
      unfinishedLine({ task: 'task-2', number: 2, last: makeEvent('E7', { task_id: 'task-2', ...last }) });
    expect(line({ step: 1, step_name: 'prepare', outcome: 'finished' })).toBe('Task 2 (task-2) stopped after step 1 of 7 · prepare (E7)');
    expect(line({ step: 2, step_name: 'fix', outcome: 'started' })).toBe('Task 2 (task-2) stopped during step 2 of 7 · fix (E7)');
    expect(line({ step: null, outcome: 'started' })).toBe('Task 2 (task-2) stopped after its start (E7)');
  });
});

describe('answerTopic · failures · unfinished tasks', () => {
  it('names the task that did not finish and the blocked steps when nothing is recorded as failed', () => {
    expect(answerTopic(cut(), 'failures')).toEqual({
      topic: 'failures',
      known: true,
      text: `No step is recorded as failed, but 1 task did not finish: Task 3 (${T3}) stopped after step 2 of 7 · fix (E20), ` +
        'and 4 steps were blocked: publish (E6, E15); gate (E7, E16).',
      sources: ['E20', 'E6', 'E7', 'E15', 'E16'],
    });
  });

  it('names unfinished tasks without blocked steps, and several of them', () => {
    const events = [
      makeEvent('E1'),
      makeEvent('E2', { step: 2, step_name: 'fix', outcome: 'started' }),
      makeEvent('E3', { task_id: 'task-2' }),
    ];
    expect(answerTopic(night({ summary: makeSummary({ failures: [] }), events }), 'failures')).toMatchObject({
      known: true,
      text: 'No step is recorded as failed, but 2 tasks did not finish: Task 1 (task-1) stopped during step 2 of 7 · fix (E2); ' +
        'Task 2 (task-2) stopped after its start (E3).',
      sources: ['E2', 'E3'],
    });
  });

  it('keeps the earlier answers: failures first, blocked steps alone, no failures and unknown', () => {
    expect(answerTopic(night(), 'failures').text).toBe('Tirion patch for task-2 did not compile (E9).');
    expect(answerTopic(simulated(), 'failures').text)
      .toBe('No step is recorded as failed, but 6 steps were blocked: publish (E6, E15, E23); gate (E7, E16, E24).');
    const finished = [makeEvent('E1'), done('E2')];
    expect(answerTopic(night({ summary: makeSummary({ failures: [] }), events: finished }), 'failures').text).toBe('No failures recorded.');
    expect(answerTopic(night({ summary: makeSummary({ failures: null }), events: finished }), 'failures').text)
      .toBe('The evidence does not say whether anything failed.');
  });

  it('starts a drill with the drill prefix', () => {
    const drill = { ...cut(), summary: makeSummary({ kind: 'drill', failures: null }) };
    expect(answerTopic(drill, 'failures').text).toMatch(/^Drill \(test run\): No step is recorded as failed, but 1 task did not finish: /);
  });
});

describe('questions', () => {
  it('answers "What went wrong?" the same way directly and through the Omega agent', async () => {
    const direct = answerQuestion(cut(), 'What went wrong?');
    expect(direct).toEqual(answerTopic(cut(), 'failures'));
    const agent = await askAgent(cut(), 'What went wrong?');
    expect(agent.text).toBe(direct.text);
    expect(agent.toolCalls).toEqual(['topic_failures']);
  });
});
