Review finding from Claude Code, please fix:

In src/report/html.ts the badge uses KIND_BADGES[summary.kind]. summary.json is read at runtime, so kind can hold a value outside "night" | "drill" (or be missing). Then the page prints "undefined". The rule is that a missing or unexpected value reads "unknown".

Fix: if kind is not a known key, show the badge text "Kind unknown". Use Object.hasOwn or an equivalent own-property check, so a value like "toString" or "__proto__" also falls back. Add tests for an unexpected kind and for "toString" (cast through unknown in the test). Keep 100 % line and branch coverage of src/report/.

Same rules as before: change only src/report/ and test/report.test.ts, no network, no commits. Then run npm run typecheck and npx vitest run test/report.test.ts --coverage --coverage.include="src/report/**" and report the results truthfully in two or three lines.
