Code review findings from Claude Code, please fix both:

1. src/report/html.ts: parseSummary passes any JSON object through, so summary.shift_id can be missing, null or a number. escapeHtml(summary.shift_id) in the header and in <title> then throws and no page is produced. Fix: show a non-string or empty shift_id as "unknown" (reuse textOrUnknown), in both places.

2. src/report/html.ts: renderFailures and renderGaps read f.summary, f.event_id, gap.from, gap.to and gap.event_id from every list entry. An entry that is null or not an object (for example "failures": [null]) throws. Fix: an entry that is not an object becomes the list item "unknown"; keep valid entries as they are.

Add tests: renderReportHtml on parseSummary('{"kind":"night"}') does not throw and shows "unknown" for the shift id; failures [null] and gaps [42] give an "unknown" item and do not throw, next to a valid entry. Keep 100 % line and branch coverage of src/report/.

Same rules as before: change only src/report/ and test/report*.test.ts, no network, no commits. Then run npm run typecheck and npx vitest run test/report --coverage --coverage.include="src/report/**" and report the results truthfully in two or three lines.
