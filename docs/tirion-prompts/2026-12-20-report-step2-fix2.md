Code review findings from Claude Code, please fix both:

1. src/report/html.ts: renderFailures and renderGaps call .map on summary.failures and summary.gaps directly. summary.json is read at runtime, so either field can be null or missing; then renderReportHtml throws a TypeError and no page is produced. Fix: when the field is not an array, the section shows the text "unknown" (not "No failures recorded." / "No gaps recorded.", because we do not know that). Allow null for both fields in types.ts.

2. src/report/format.ts: formatTimestamp uses Date.parse, which reads an ISO date-time without offset ("2026-12-21T22:00:00") as local time and also accepts non-ISO text such as "2026" or "Dec 21 2026". The page then shows a wrong time labelled UTC. Fix: accept only ISO 8601 date-times with "Z" or an explicit offset like "+01:00" (seconds and fractions optional); everything else is "unknown".

Add tests: null and missing failures and gaps give "unknown" and do not throw; an offset-less timestamp, "2026" and "Dec 21 2026" give "unknown"; "+01:00" is converted to UTC. Keep 100 % line and branch coverage of src/report/.

Same rules as before: change only src/report/ and test/report.test.ts, no network, no commits. Then run npm run typecheck and npx vitest run test/report.test.ts --coverage --coverage.include="src/report/**" and report the results truthfully in two or three lines.
