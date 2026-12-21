// Morning Call on a real export: a --chrono-local rehearsal run end to end on macOS on 2026-12-21
// (real Tirion binary against the local Azure stand-in, real Chrono copy, three real one-line repairs).
// It is a test run, not a night run, and every answer must say so.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerQuestion, loadRunEvidence } from '../src/call/index.js';

const evidence = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-e2e-drill-macos'));

describe('Morning Call on a real rehearsal export', () => {
  it('reads the export without notices', () => {
    expect(evidence()).toMatchObject({ unreadable: 0, notices: [] });
    expect(evidence().events).toHaveLength(24);
  });

  it('labels the run as a test run', () => {
    expect(answerQuestion(evidence(), 'How did the night go?').text).toBe(
      'Drill (test run, not a night run) from 2026-12-21 01:58 UTC to 2026-12-21 01:58 UTC (0 h 0 min). 3 tasks, 24 events. Confirmed fixed: 0.',
    );
  });

  it('names the three real patches', () => {
    const answer = answerQuestion(evidence(), 'What changed?');
    expect(answer.text).toBe(
      'Drill (test run): Task AaKQY8sqKEsU7_AKKv5O: patch 3ff3eef (E3). Task AaKQY8soKEsU7_AKKv5K: patch e008507 (E11). ' +
      'Task AaKQY8zRKEsU7_AKKv7u: patch 70f402e (E19). Proposed 3, verified 0, merged 0, confirmed fixed 0.',
    );
    expect(answer.sources.slice(0, 3)).toEqual(['E3', 'E11', 'E19']);
  });

  it('never reports the blocked gate as passed', () => {
    expect(answerQuestion(evidence(), 'Did the quality gate pass?').text).toBe(
      'Drill (test run): Task AaKQY8sqKEsU7_AKKv5O: quality gate not run, blocked (E7). ' +
      'Task AaKQY8soKEsU7_AKKv5K: quality gate not run, blocked (E15). Task AaKQY8zRKEsU7_AKKv7u: quality gate not run, blocked (E23).',
    );
  });

  it('says what the export does not know', () => {
    // Spec change in P9: blocked steps are named when nothing is recorded as failed.
    expect(answerQuestion(evidence(), 'Any errors?')).toMatchObject({
      known: true,
      text: 'Drill (test run): No step is recorded as failed, but 6 steps were blocked: publish (E6, E14, E22); gate (E7, E15, E23).',
      sources: ['E6', 'E7', 'E14', 'E15', 'E22', 'E23'],
    });
    expect(answerQuestion(evidence(), 'How much did it cost?')).toMatchObject({ known: false, text: 'Drill (test run): Cost was not recorded.' });
    expect(answerQuestion(evidence(), 'What happened at the restart?').text).toBe('Drill (test run): No process restarts recorded.');
  });
});
