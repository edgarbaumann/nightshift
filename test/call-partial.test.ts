import { describe, expect, it } from 'vitest';
import { answerTopic } from '../src/call/index.js';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

describe('Morning Call with partial evidence', () => {
  it('distinguishes a missing event log from an empty one', () => {
    const missing = night({ events: [], notices: ['events.jsonl not found.'] });
    expect(answerTopic(missing, 'overview').text).toContain('unknown tasks, unknown events.');
    expect(answerTopic(night({ events: [] }), 'overview').text).toContain('0 tasks, 0 events.');
  });

  it('cites an action without an event ID using only the summary', () => {
    const summary = makeSummary({ next_action: { text: 'Review the patch', event_id: '' }, failures: null });
    expect(answerTopic(night({ summary }), 'next_action')).toMatchObject({
      text: 'Recorded next action (verbatim): “Review the patch”', sources: ['summary.next_action'],
    });
  });

  it('keeps task order and never treats an unfinished gate as a pass', () => {
    const events = [
      makeEvent('E1', { step_name: 'gate', outcome: 'finished' }),
      makeEvent('E2', { task_id: 'task-2', step_name: 'gate', outcome: 'reject', evidence: 'https://' }),
      makeEvent('E3', { step_name: 'gate', outcome: 'started' }),
    ];
    expect(answerTopic(night({ events }), 'gate')).toMatchObject({
      text: 'Task task-1: quality gate unknown (E3). Task task-2: quality gate failed (E2).',
      sources: ['E3', 'E2'],
    });
  });
});
