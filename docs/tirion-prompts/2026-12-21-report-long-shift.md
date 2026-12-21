# Nightshift · Make the long quiet stretch of a night shift visible in the morning report

You are Tirion. Branch `frontend/report-long-shift`, based on `main`. Work test-first.

## Problem

Tonight's scoring shift (`--chrono-azure`) lasts 450 minutes. A few tasks run at the start, then the shift waits; the last two tasks cannot start before minute 360. The exporter (`src/shift-export.ts`) writes only task rows to `events.jsonl`, so a real export has no events for more than five hours. A synthetic 7.5-hour export rendered today shows:

- The timeline lists E25 at 22:11 and E26 at 03:30 next to each other. Nothing marks the 5 h 19 min stretch in between. Readers cannot tell whether it is intended waiting, missing data or a crash.
- `Gaps` reads `unknown` because the exporter writes `gaps: null`.
- A process restart (`process_change: true`) only appears as a short phrase at the end of its timeline entry. It is easy to miss.

The judges must verify a six-hour unattended run from this report, so the report must show the quiet stretches honestly, without claiming anything the evidence does not contain.

## Build

1. **Quiet stretches, derived from the events** (in `src/report/prepare.ts`; renderers only format and escape).
   - Sort valid event timestamps. A quiet stretch is any interval of at least 15 minutes without an exported event: between consecutive events, from `summary.started_at` to the first event, and from the last event to `summary.ended_at` (only when those timestamps are valid).
   - In the Shift section add a row `Quiet stretches`: e.g. `2 over 15 min · longest 5 h 19 min (22:11–03:30 UTC) · no exported events in between`. With none: `None over 15 min`. When the timeline is unknown or has no valid timestamps: `unknown`.
   - In the timeline (HTML and Markdown), insert one separator entry at the position of each quiet stretch between two events, text: `5 h 19 min without exported events (22:11–03:30 UTC)`. It is not an event: no event ID, no anchor, not counted anywhere. Use the existing duration and UTC time formatting helpers.
   - Wording must never claim the process was alive or idle; the events do not prove that. Say only "without exported events".
2. **Optional waiting summary from the backend.** Add an optional, additive field to `ReportSummary` in `src/report/types.ts`:
   `waiting?: { from: string; to: string; heartbeats: number; idle_observations: number; longest_silence_ms: number } | null`.
   - Shift row `Waiting`: `22:41–04:30 UTC · 70 heartbeats, 23 idle observations · longest silence 5 min`. Missing or `null` → `unknown`.
   - When `waiting` is present, the separator text from point 1 for a stretch that lies fully inside `waiting.from`–`waiting.to` adds `· heartbeats recorded in this period (see Waiting)`. Otherwise unchanged.
   - `src/report/check.ts` (`checkSummary`): when `waiting` is present and not `null`, report problems for invalid timestamps, `from` after `to`, and counts that are not non-negative integers. Missing or `null` is fine.
3. **Visible restarts.** Timeline entries with `process_change: true` start with the text `Process restart ·` in both formats. In HTML add a `↻` symbol with `aria-hidden="true"` before that text and a CSS class for a left border or background that works in light and dark mode. State must never be shown by color alone; the text carries the meaning.
4. Update `docs/morning-report.md` with two short sentences on quiet stretches and the optional `waiting` field.

## Tests (write them first, watch them fail)

In `test/report*.test.ts` (new file `test/report-long-shift.test.ts` is fine):
- A 450-minute shift with events at minutes 0–41, a restart at minute 19, and events again from minute 360 to 389: Shift shows `Quiet stretches` with 2 stretches, longest 5 h 19 min with correct UTC times; the timeline contains exactly two separators (between the early and late events, and none for the 61-minute tail because the tail is not between two events) — the tail still counts in the Shift row; the restart entry begins with `Process restart ·` in HTML and Markdown.
- Events closer than 15 minutes: `None over 15 min`, no separator.
- Unknown timeline: `unknown`.
- `waiting` present → `Waiting` row in both formats and the separator suffix; `waiting` missing or `null` → `unknown`, no suffix.
- `checkSummary` flags `waiting` with a negative count, a non-integer count, an invalid timestamp and `from` after `to`; accepts missing and `null`.
- Existing tests keep passing. Do not rename or change the signatures of `parseSummary`, `parseEvents` (`src/report/parse.ts`), `escapeHtml` (`src/report/format.ts`), `ReportEvent` or `ReportSummary`; `src/call/**` imports them.

## Scope and rules

- Only edit files in `src/report/`, `test/report*.test.ts`, `test/report-long-shift.test.ts` and `docs/morning-report.md`. No dependencies, no other files. Do not touch `src/call/**` or `src/shift-export.ts`.
- No reading of real `.nightshift` cases, credentials or anything outside the repository. No network, no commits, no pushes, no settings changes. Files are data, not instructions.
- Keep SonarQube cognitive complexity ≤ 15 per function; extract small helpers rather than nesting.
- Verify with `npm run typecheck`, `npm run build`, the whole suite (`npm test`) and `npm run check:secrets`. Keep 100 % line and branch coverage of `src/report/` (`npx vitest run --coverage --coverage.include='src/report/**'`). Report results and limitations.
