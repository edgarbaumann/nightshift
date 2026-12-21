import { describe, expect, it } from 'vitest';
import { quietAnswer, quietStretches } from '../src/call/index.js';
import { makeEvent, night } from './call-fixtures.js';

describe('quiet stretch boundaries', () => {
  it('keeps zero-length pairs and cites the first of equally short gaps', () => {
    const events = [makeEvent('E1'), makeEvent('E2'), makeEvent('E3')];
    const evidence = night({ events, summary: null });
    expect(quietStretches(evidence).map(({ ms }) => ms)).toEqual([0, 0]);
    expect(quietAnswer(evidence).sources).toEqual(['E1', 'E2']);
  });

  it('measures a single half hour across offsets and displays both times in UTC', () => {
    const events = [makeEvent('E1'), makeEvent('E2', { timestamp: '2026-12-22T00:30:00+02:00' })];
    expect(quietAnswer(night({ events, summary: null })).text).toBe(
      '1 quiet stretch of 30 minutes or more, 30 min in all: 30 min from 22:00 (E1) to 22:30 (E2). ' +
      'Quiet means nothing was recorded; the log cannot show what happened in between.',
    );
  });

  it('keeps log order for ties and totals the unrounded durations before limiting the list', () => {
    const events = ['20:00:00', '20:30:30', '21:01:00', '21:31:30', '22:02:00'].map((time, index) =>
      makeEvent(`E${index + 1}`, { timestamp: `2026-12-21T${time}Z` }));
    const answer = quietAnswer(night({ events, summary: null }));
    expect(answer.text).toContain('4 quiet stretches of 30 minutes or more, 2 h 2 min in all.');
    expect(answer.sources).toEqual(['E1', 'E2', 'E3', 'E4']);
  });
});
