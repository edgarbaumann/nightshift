import { describe, expect, it } from 'vitest';
import { answerTopic, checkPremise, repeatAnswer } from '../src/call/index.js';
import { makeEvent, night } from './call-fixtures.js';

describe('Morning Call with incomplete or overlapping evidence', () => {
  it('does not fall through to a different claim when the gate passed or was not recorded', () => {
    const question = 'Why did everything pass the quality gate?';
    const passed = makeEvent('E1', { step: 6, step_name: 'gate', outcome: 'finished' });
    expect(checkPremise(night({ events: [passed] }), question)).toBeNull();
    expect(checkPremise(night({ events: [] }), question)).toBeNull();
  });

  it('does not attribute a restart to a later start with an empty task id', () => {
    const events = [
      makeEvent('E1', { task_id: '', process_change: true, omega_run_id: '' }),
      makeEvent('E2', { task_id: '' }),
    ];
    expect(answerTopic(night({ events, summary: null }), 'recovery')).toMatchObject({
      text: 'Process restart during unknown (E1).', sources: ['E1'],
    });
  });

  it('ignores completions without a step and labels an unnamed task instead of inventing an id', () => {
    const incomplete = makeEvent('E1', { outcome: 'finished' });
    Reflect.deleteProperty(incomplete, 'step');
    expect(repeatAnswer(night({ events: [incomplete] })).known).toBe(false);
    const events = ['E2', 'E3'].map((id) => makeEvent(id, { task_id: '', step: 3, step_name: 'test', outcome: 'finished' }));
    expect(repeatAnswer(night({ events }))).toMatchObject({
      text: 'Repeated work: step 3 of 7 · test of unknown completed 2 times in attempt a1 (E2, E3).',
      sources: ['E2', 'E3'],
    });
  });
});
