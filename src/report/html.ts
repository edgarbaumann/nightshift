import { escapeHtml, formatCount } from './format.js';
import type { ReportSummary } from './types.js';

const CSS = `
:root { color-scheme: light dark; --bg: #ffffff; --fg: #1a1a1a; --muted: #555555; --line: #cccccc; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #121212; --fg: #eeeeee; --muted: #aaaaaa; --line: #444444; }
}
body { background: var(--bg); color: var(--fg); font: 1rem/1.5 system-ui, sans-serif; margin: 0; }
main { max-width: 40rem; margin: 0 auto; padding: 1rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; }
dt { color: var(--muted); }
dd { margin: 0; font-weight: 600; }
`;

/** Renders the summary as one self-contained HTML document. */
export function renderReportHtml(summary: ReportSummary): string {
  const rows: Array<[string, number | null | undefined]> = [
    ['proposed', summary.proposed],
    ['verified', summary.verified],
    ['merged', summary.merged],
    ['confirmed_fixed', summary.confirmed_fixed],
    ['attempts', summary.attempts],
    ['checks', summary.checks],
    ['restarts', summary.restarts],
    ['interventions', summary.interventions],
  ];
  const items = rows
    .map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(formatCount(value))}</dd>`)
    .join('\n');
  const shiftId = escapeHtml(summary.shift_id);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Nightshift report ${shiftId}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>Nightshift morning report ${shiftId}</h1>
<dl>
${items}
</dl>
</main>
</body>
</html>
`;
}
