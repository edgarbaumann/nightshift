import type { ReportEvent, ReportSummary } from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses JSON text; invalid JSON is `undefined` (no JSON document is `undefined`). */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface ParsedEvents {
  events: ReportEvent[];
  /** Number of non-blank lines that were skipped. */
  unreadable: number;
}

/**
 * Reads events.jsonl: one JSON object per line, in file order.
 * Blank lines are ignored. A line that is not valid JSON, not an object or has no
 * string `event_id` is counted as unreadable. Other fields are not validated.
 */
export function parseEvents(jsonl: string): ParsedEvents {
  const events: ReportEvent[] = [];
  let unreadable = 0;
  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') continue;
    const value = parseJson(line);
    if (isRecord(value) && typeof value.event_id === 'string') {
      events.push(value as unknown as ReportEvent);
    } else {
      unreadable += 1;
    }
  }
  return { events, unreadable };
}

/** Reads summary.json; text that is not a JSON object is `null`. Missing fields stay missing. */
export function parseSummary(json: string): ReportSummary | null {
  const value = parseJson(json);
  return isRecord(value) ? (value as unknown as ReportSummary) : null;
}
