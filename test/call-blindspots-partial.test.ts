import { expect, it } from 'vitest';
import { blindSpots } from '../src/call/index.js';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

it('reports missing cost and unnumbered tasks without inventing a step or a task number', () => {
  const action = { timestamp: '2026-12-21T22:00:00Z', event_id: 'E1' };
  const summary = makeSummary({ first_tirion_action: action, last_tirion_action: action, cost_usd: null });
  const events = [
    makeEvent('E1', { task_id: '', step_name: 'gate', outcome: 'unknown' }),
    makeEvent('E2', { task_id: '', outcome: 'unknown' }),
  ];
  expect(blindSpots(night({ summary, events }))).toEqual([
    { what: 'what the night cost', source: 'summary.cost_usd.spent' },
    { what: 'how the task of an unknown task ended', source: 'E2' },
    { what: 'the quality gate result for an unknown task', source: 'E1' },
  ]);
});
