import type { ReportEvent, ReportSummary } from './types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const BYTE_ORDER_MARK = '\uFEFF';

/** Files saved by some tools start with a UTF-8 byte-order mark; drop one. */
function stripBom(text: string): string {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
}

/** Parses JSON text; invalid JSON is `undefined` (no JSON document is `undefined`). */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Preserve physical line numbers and incomplete objects for contract diagnostics. */
export function* eventLines(jsonl: string) {
  for (const [index, line] of stripBom(jsonl).split('\n').entries()) {
    if (line.trim() === '') continue;
    const value = parseJson(line);
    yield { line: index + 1, event: isRecord(value) ? value : null };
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
  for (const { event } of eventLines(jsonl)) {
    if (typeof event?.event_id === 'string') {
      events.push(event as unknown as ReportEvent);
    } else {
      unreadable += 1;
    }
  }
  return { events, unreadable };
}

/** Reads summary.json; text that is not a JSON object is `null`. Missing fields stay missing. */
export function parseSummary(json: string): ReportSummary | null {
  const value = parseJson(stripBom(json));
  return isRecord(value) ? (value as unknown as ReportSummary) : null;
}
