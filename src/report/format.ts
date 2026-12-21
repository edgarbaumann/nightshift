export const UNKNOWN = 'unknown';
export const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const STEP_TOTAL = 7;

/** Only nonnegative safe integers are counts; a missing value is never zero. */
export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function formatCount(value: number | null | undefined): string {
  return isCount(value) ? String(value) : UNKNOWN;
}

/** Formats a duration as "<h> h <m> min"; a missing or invalid value is "unknown". */
export function formatDuration(ms: number | null | undefined): string {
  if (!isCount(ms)) return UNKNOWN;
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
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** Validate the recorded calendar date and hour before Date can roll them forward. */
export function parseTimestamp(iso: unknown): Date | null {
  if (typeof iso !== 'string' || !ISO_DATE_TIME.test(iso) || Number(iso.slice(11, 13)) > 23) return null;
  const date = iso.slice(0, 10);
  if (new Date(date).getUTCDate() !== Number(date.slice(8))) return null;
  const instant = new Date(iso);
  const year = instant.getUTCFullYear();
  return year >= 1970 && year <= 9999 ? instant : null;
}

/** "HH:MM" of an instant in UTC. */
export function formatClock(instant: Date): string {
  return instant.toISOString().slice(11, 16);
}

export function formatInstant(instant: Date | null): string {
  if (instant === null) return UNKNOWN;
  return `${instant.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/**
 * Formats an ISO instant as "YYYY-MM-DD HH:MM UTC".
 * A missing value, a value without "Z" or offset (it would be read as local time),
 * non-ISO text or an invalid date is "unknown".
 */
export function formatTimestamp(iso: string | null | undefined): string {
  return formatInstant(parseTimestamp(iso));
}

/** Formats a step as "step n of 7 · <step_name>"; null for events outside the steps. */
export function formatStep(step: number | null, stepName: unknown): string | null {
  if (step === null) return null;
  if (!Number.isInteger(step) || step < 1 || step > STEP_TOTAL) return UNKNOWN;
  const name = typeof stepName === 'string' && stepName !== '' ? stepName : UNKNOWN;
  return `step ${step} of ${STEP_TOTAL} · ${name}`;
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
