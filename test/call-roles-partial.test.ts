import { expect, it } from 'vitest';
import { answerQuestion } from '../src/call/index.js';
import { makeEvent, night } from './call-fixtures.js';

it('reports unfinished fixes and reuse without a summary, citing only the latest gate per task', () => {
  const events = [
    makeEvent('E1', { step: 2, step_name: 'fix', outcome: 'reject' }),
    makeEvent('E2', { step: 2, step_name: 'fix', outcome: 'needs_human' }),
    makeEvent('E3', { step: 1, step_name: 'prepare', outcome: 'reused' }),
    makeEvent('E4', { step: 3, step_name: 'test', outcome: 'reused' }),
    makeEvent('E5', { step: 6, step_name: 'gate', outcome: 'failed' }),
    makeEvent('E6', { step: 6, step_name: 'gate', outcome: 'finished' }),
  ];
  expect(answerQuestion(night({ summary: null, events }), '  TEAMWORK  ')).toEqual({
    topic: null, known: true,
    text: 'Fix step (Tirion): 2 fixes did not finish (E1, E2). ' +
      'Workflow (Omega): 2 finished steps across 1 task, reused 2 finished steps instead of repeating them (E3, E4). ' +
      'Quality gate (SonarQube): 1 of 1 passed (E6).',
    sources: ['E1', 'E2', 'E3', 'E4', 'E6'],
  });
});
