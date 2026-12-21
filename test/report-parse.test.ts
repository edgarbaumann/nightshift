import { describe, expect, it } from 'vitest';
import { parseEvents, parseSummary } from '../src/report/index.js';

describe('parseEvents', () => {
  it('returns nothing for empty input', () => {
    expect(parseEvents('')).toEqual({ events: [], unreadable: 0 });
  });

  it('skips blank lines without counting them', () => {
    const result = parseEvents('\n  \n{"event_id":"e1"}\r\n\n\t\n');
    expect(result.events).toEqual([{ event_id: 'e1' }]);
    expect(result.unreadable).toBe(0);
  });

  it('keeps valid lines in file order and does not validate other fields', () => {
    const jsonl = ['{"event_id":"b","outcome":42}', '{"event_id":"a"}', '{"event_id":"c","step":"x"}'].join('\n');
    const result = parseEvents(jsonl);
    expect(result.events.map((event) => event.event_id)).toEqual(['b', 'a', 'c']);
    expect(result.events[0]).toEqual({ event_id: 'b', outcome: 42 });
    expect(result.unreadable).toBe(0);
  });

  it('counts invalid JSON as unreadable and skips it', () => {
    const result = parseEvents('{not json\n{"event_id":"e1"}\n{"event_id":');
    expect(result.events).toEqual([{ event_id: 'e1' }]);
    expect(result.unreadable).toBe(2);
  });

  it('counts non-objects as unreadable', () => {
    const result = parseEvents(['null', '42', '"text"', 'true', '[{"event_id":"e1"}]'].join('\n'));
    expect(result.events).toEqual([]);
    expect(result.unreadable).toBe(5);
  });

  it('counts a missing or non-string event_id as unreadable', () => {
    const result = parseEvents(['{}', '{"event_id":7}', '{"event_id":null}', '{"task_id":"t"}'].join('\n'));
    expect(result.events).toEqual([]);
    expect(result.unreadable).toBe(4);
  });
});

describe('parseSummary', () => {
  it('returns null for invalid JSON and for empty text', () => {
    expect(parseSummary('{oops')).toBeNull();
    expect(parseSummary('')).toBeNull();
  });

  it('returns null for JSON that is not an object', () => {
    for (const text of ['null', '42', '"text"', 'false', '[]', '[{"shift_id":"s"}]']) {
      expect(parseSummary(text), text).toBeNull();
    }
  });

  it('returns the object as read, without inventing missing fields', () => {
    const summary = parseSummary('{"shift_id":"s1","merged":null}');
    expect(summary).toEqual({ shift_id: 's1', merged: null });
    expect(summary).not.toHaveProperty('proposed');
    expect(parseSummary('{}')).toEqual({});
  });
});
