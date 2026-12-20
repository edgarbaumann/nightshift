export const UNKNOWN = 'unknown';
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const STEP_TOTAL = 7;

/** Only nonnegative safe integers are counts; a missing value is never zero. */
export function formatCount(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : UNKNOWN;
}

/** Formats a duration as "<h> h <m> min"; a missing or invalid value is "unknown". */
export function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) return UNKNOWN;
  const hours = Math.floor(ms / MS_PER_HOUR);
  const minutes = Math.floor((ms % MS_PER_HOUR) / MS_PER_MINUTE);
  return `${hours} h ${minutes} min`;
}

/** Formats a dollar amount as "$0.15"; a missing value is "unknown". */
export function formatUsd(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return UNKNOWN;
  return `$${value.toFixed(2)}`;
}

/** ISO 8601 date-time with "Z" or an explicit offset; seconds and fractions are optional. */
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Formats an ISO instant as "YYYY-MM-DD HH:MM UTC".
 * A missing value, a value without "Z" or offset (it would be read as local time),
 * non-ISO text or an invalid date is "unknown".
 */
export function formatTimestamp(iso: string | null | undefined): string {
  if (typeof iso !== 'string' || !ISO_WITH_OFFSET.test(iso)) return UNKNOWN;
  // Check the date alone: Date.parse rolls excess days into the next month,
  // and a valid offset can change the UTC day of the full timestamp.
  const date = iso.slice(0, 10);
  if (new Date(date).getUTCDate() !== Number(date.slice(8))) return UNKNOWN;
  const instant = new Date(iso);
  const year = instant.getUTCFullYear();
  if (Number.isNaN(year) || year < 1970 || year > 9999) return UNKNOWN;
  return `${instant.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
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
