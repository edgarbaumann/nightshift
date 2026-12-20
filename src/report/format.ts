const UNKNOWN = 'unknown';
const STEP_TOTAL = 7;

/** Formats a count; a missing value is "unknown", never "0". */
export function formatCount(value: number | null | undefined): string {
  return value === null || value === undefined ? UNKNOWN : String(value);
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
