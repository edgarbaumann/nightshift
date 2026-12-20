export const UNKNOWN = 'unknown';
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const STEP_TOTAL = 7;

/** Formats a count; a missing value is "unknown", never "0". */
export function formatCount(value: number | null | undefined): string {
  return value === null || value === undefined ? UNKNOWN : String(value);
}

/** Formats a duration as "<h> h <m> min"; a missing or invalid value is "unknown". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return UNKNOWN;
  const hours = Math.floor(ms / MS_PER_HOUR);
  const minutes = Math.floor((ms % MS_PER_HOUR) / MS_PER_MINUTE);
  return `${hours} h ${minutes} min`;
}

/** Formats a dollar amount as "$0.15"; a missing value is "unknown". */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNKNOWN;
  return `$${value.toFixed(2)}`;
}

/** Formats an ISO instant as "YYYY-MM-DD HH:MM UTC"; a missing or unparsable value is "unknown". */
export function formatTimestamp(iso: string | null | undefined): string {
  if (iso === null || iso === undefined) return UNKNOWN;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return UNKNOWN;
  return `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** Formats a step as "step n of 7 · <step_name>"; null for events outside the steps. */
export function formatStep(step: number | null, stepName: string | null): string | null {
  if (step === null) return null;
  if (!Number.isInteger(step) || step < 1 || step > STEP_TOTAL) return UNKNOWN;
  return `step ${step} of ${STEP_TOTAL} · ${stepName ?? UNKNOWN}`;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for use in HTML content and attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}
