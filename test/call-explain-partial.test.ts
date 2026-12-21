import { expect, it } from 'vitest';
import { eventIdIn, explainEvent, storyLines, taskIdIn } from '../src/call/index.js';
import { makeEvent, night } from './call-fixtures.js';

it('takes the first complete event ID with at most six digits', () => {
  expect(eventIdIn('E1234567, e 000012 or E3?')).toBe('E12');
});

it('does not invent details for an incomplete event or a restart without a task field', () => {
  const restart = makeEvent('E1', { process_change: true });
  Reflect.deleteProperty(restart, 'task_id');
  const partial = makeEvent('E2', { task_id: '', evidence: '' });
  for (const field of ['attempt', 'outcome', 'omega_run_id']) Reflect.deleteProperty(partial, field);
  const evidence = night({ events: [restart, partial] });
  expect(storyLines(evidence)[0].task).toBe('');
  expect(taskIdIn(evidence, 'What about the restart?')).toBeNull();
  expect(explainEvent(evidence, 'E2').text).toBe('E2 at 2026-12-21 22:00 UTC: task with an unknown outcome.');
});
