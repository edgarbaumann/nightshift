// Acceptance tests for Morning Call P4 (the report fact-checks itself).
// Written before the implementation as the specification for Tirion.
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askAgent,
  buildBriefing,
  crossCheck,
  crossCheckAnswer,
  isCrossCheckQuestion,
  morningCallTools,
  renderCallPage,
} from '../src/call/index.js';
import { empty, makeEvent, makeSummary, night, nightEvents } from './call-fixtures.js';

const status = (evidence: Parameters<typeof crossCheck>[0]) =>
  Object.fromEntries(crossCheck(evidence).map((result) => [result.check, result.status]));

describe('isCrossCheckQuestion', () => {
  it.each([
    'Does the report match the log?', 'Fact-check the report', 'fact check this', 'Is the summary consistent?',
    'Cross-check the numbers', 'Stimmt der Bericht?',
  ])('recognises %j', (question) => {
    expect(isCrossCheckQuestion(question)).toBe(true);
  });

  it.each(['Did the quality gate pass?', 'What changed?', ''])('ignores %j', (question) => {
    expect(isCrossCheckQuestion(question)).toBe(false);
  });
});

describe('crossCheck', () => {
  it('runs seven checks in a fixed order', () => {
    expect(crossCheck(night()).map((result) => result.check)).toEqual([
      'restarts', 'proposed', 'attempts', 'funnel', 'duration', 'references', 'event_ids',
    ]);
  });

  it('finds the one mismatch in the test night', () => {
    expect(status(night())).toEqual({
      restarts: 'match', proposed: 'match', attempts: 'mismatch', funnel: 'match',
      duration: 'match', references: 'match', event_ids: 'match',
    });
    const attempts = crossCheck(night()).find((result) => result.check === 'attempts')!;
    expect(attempts).toEqual({
      check: 'attempts', status: 'mismatch', sources: ['summary.attempts', 'E1'],
      text: 'Attempts: summary.attempts is 2, but the event log shows 1 task start.',
    });
  });

  it('writes the matching texts with their sources', () => {
    const results = Object.fromEntries(crossCheck(night()).map((result) => [result.check, result]));
    expect(results.restarts).toMatchObject({
      text: 'Restarts: summary.restarts is 1 and the event log shows 1.', sources: ['summary.restarts', 'E5'],
    });
    expect(results.proposed).toMatchObject({
      text: 'Patches: summary.proposed is 1 and the event log shows 1.', sources: ['summary.proposed', 'E3'],
    });
    expect(results.funnel.text).toBe('Funnel: proposed ≥ verified ≥ merged ≥ confirmed fixed holds.');
    expect(results.duration.text).toBe('Duration: 7 h 30 min matches the start and end times.');
    expect(results.references).toMatchObject({ text: 'References: all 2 events named in the summary exist.', sources: ['E9', 'E8'] });
    expect(results.event_ids.text).toBe('Event IDs: all 10 are unique.');
  });

  it('reports mismatches in counts, funnel, duration, references and ids', () => {
    const summary = makeSummary({
      restarts: 0, proposed: 3, verified: 1, merged: 2, duration_ms: 3_600_000,
      failures: [{ event_id: 'E99', summary: 'ghost' }],
    });
    const events = [...nightEvents(), makeEvent('E3', { step: 2, step_name: 'fix', outcome: 'finished', revision: 'f'.repeat(40) })];
    const results = Object.fromEntries(crossCheck(night({ summary, events })).map((result) => [result.check, result]));
    expect(results.restarts.text).toBe('Restarts: summary.restarts is 0, but the event log shows 1 process change.');
    expect(results.proposed.text).toBe('Patches: summary.proposed is 3, but the event log shows 2 finished patches.');
    expect(results.funnel).toMatchObject({
      status: 'mismatch', text: 'Funnel: summary.merged (2) is more than summary.verified (1).',
    });
    expect(results.duration.text).toBe('Duration: summary.duration_ms is 1 h 0 min, but start to end is 7 h 30 min.');
    expect(results.references.text).toBe('References: the summary names E99, but the event log has no such event.');
    expect(results.event_ids).toMatchObject({ status: 'mismatch', text: 'Event IDs: E3 appears more than once.', sources: ['E3'] });
  });

  it('marks unknown values as unchecked instead of guessing', () => {
    const summary = makeSummary({
      restarts: null, proposed: null, attempts: null, verified: null, merged: null, confirmed_fixed: null,
      ended_at: null, failures: null, next_action: null,
    });
    const results = Object.fromEntries(crossCheck(night({ summary, events: [] })).map((result) => [result.check, result]));
    expect(Object.values(results).every((result) => result.status === 'unchecked')).toBe(true);
    expect(results.restarts.text).toBe('Restarts: summary.restarts is unknown.');
    expect(results.funnel.text).toBe('Funnel: the counts are unknown.');
    expect(results.duration.text).toBe('Duration: start, end or duration is unknown.');
    expect(results.references.text).toBe('References: the summary names no events.');
    expect(results.event_ids.text).toBe('Event IDs: the event log is empty.');
  });

  it('uses plural words for several duplicates and missing references', () => {
    const summary = makeSummary({ failures: [{ event_id: 'E98', summary: 'a' }], next_action: { text: 'b', event_id: 'E97' } });
    const events = [makeEvent('E1'), makeEvent('E1'), makeEvent('E2'), makeEvent('E2')];
    const results = Object.fromEntries(crossCheck(night({ summary, events })).map((result) => [result.check, result]));
    expect(results.references.text).toBe('References: the summary names E98, E97, but the event log has no such events.');
    expect(results.event_ids.text).toBe('Event IDs: E1, E2 appear more than once.');
  });

  it('does not count the restart row of the exporter as a task start', () => {
    // Shape written by the exporter (PR #16): one row per resume, step null, outcome started, process_change true.
    const events = [
      makeEvent('E1'),
      makeEvent('E2', { task_id: 'task-2' }),
      makeEvent('E3', { task_id: 'task-2', process_change: true, previous_omega_run_id: null, omega_run_id: '' }),
    ];
    const results = Object.fromEntries(crossCheck(night({ summary: makeSummary({ attempts: 2, restarts: 1 }), events })).map((result) => [result.check, result]));
    expect(results.attempts).toMatchObject({ status: 'match', sources: ['summary.attempts', 'E1', 'E2'] });
    expect(results.restarts).toMatchObject({ status: 'match', sources: ['summary.restarts', 'E3'] });
  });

  it('accepts a duration that differs by at most one second', () => {
    expect(status(night({ summary: makeSummary({ duration_ms: 27_000_999 }) })).duration).toBe('match');
    expect(status(night({ summary: makeSummary({ duration_ms: 27_001_001 }) })).duration).toBe('mismatch');
  });
});

describe('crossCheckAnswer', () => {
  it('leads with the mismatches', () => {
    expect(crossCheckAnswer(night())).toEqual({
      topic: null, known: true,
      text: '1 mismatch between the summary and the event log. Attempts: summary.attempts is 2, but the event log shows 1 task start. 6 other checks passed.',
      sources: expect.arrayContaining(['summary.attempts', 'E1']),
    });
  });

  it('confirms a consistent report and counts what it could not check', () => {
    const consistent = night({ summary: makeSummary({ attempts: 1, restarts: null }) });
    expect(crossCheckAnswer(consistent).text).toBe(
      'The summary matches the event log: 6 checks passed. 1 not checked because values are unknown.',
    );
    expect(crossCheckAnswer(night({ summary: makeSummary({ attempts: 1 }) })).text).toBe(
      'The summary matches the event log: 7 checks passed.',
    );
  });

  it('uses plural for several mismatches and labels a drill', () => {
    const drill = night({ summary: makeSummary({ kind: 'drill', attempts: 5, restarts: 4 }) });
    expect(crossCheckAnswer(drill).text).toMatch(/^Drill \(test run\): 2 mismatches between the summary and the event log\. /);
  });

  it('says so without a summary', () => {
    expect(crossCheckAnswer(empty())).toEqual({
      topic: null, known: false, sources: [], text: 'summary.json is missing or unreadable, so there is nothing to check.',
    });
  });
});

describe('cross-check in every entry point', () => {
  it('answers through ask, the Omega agent and the page', async () => {
    const question = 'Does the report match the log?';
    expect(answerQuestion(night(), question)).toEqual(crossCheckAnswer(night()));
    expect(morningCallTools(night()).map((tool) => tool.name)).toContain('cross_check');
    const answer = await askAgent(night(), question);
    expect(answer.toolCalls).toEqual(['cross_check']);
    expect(answer.text).toBe(crossCheckAnswer(night()).text);
    expect(renderCallPage(night(), buildBriefing(night()))).toContain(
      '<button type="button" class="suggestion" data-question="Does the report match the log?">Does the report match the log?</button>',
    );
  });
});
