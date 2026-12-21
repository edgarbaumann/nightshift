import { expect, it } from 'vitest';
import { storyAnswer } from '../src/call/index.js';
import { makeEvent, night } from './call-fixtures.js';

it('skips unnamed tasks and cites interleaved events in story order', () => {
  const events = [
    makeEvent('E1', { task_id: '' }),
    makeEvent('E2', { timestamp: '2026-12-21T23:15:00+02:00' }),
    makeEvent('E3', { task_id: 'task-2' }),
    makeEvent('E4', { step: 3, step_name: '', outcome: 'failed' }),
  ];
  expect(storyAnswer(night({ events, summary: null }))).toEqual({
    topic: null, known: true,
    text: '21:15 Task 1 (task-1): started (E2); step failed (E4). 22:00 Task 2 (task-2): started (E3).',
    sources: ['E2', 'E4', 'E3'],
  });
});
