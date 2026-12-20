# Morning report · integration with the backend

Status 2026-12-20, checked against `main` at `a8a75a4`. Frontend proposal for the backend owner; nothing here changes `src/cli.ts` or the shift runner.

## What the backend writes today

- Private state only, under `.nightshift/<case>/`: `mode.json`, numbered `claim-<n>.json` locks, and per task `items/<task>/a1/` with `<step>.intent.json`, `<step>.outcome.json`, `checkpoint.json` (contains `omegaRunId` and the Omega checkpoint) and `done.json`.
- Standard output prints one line per step, `step n of 7 · <name> · started|finished|reused`, from `stepLine` in `src/state.ts`.
- Private outcome values are `fixture-ready`, the fix text or a 40-character SHA, `passed` or `passed:<sha>`, `accept`, `blocked-offline`, `fixture-gate-pass` and `offline-complete`.
- No `runs/<shift_id>/events.jsonl`, `summary.json` or `night-shift.log` is exported yet. The report therefore cannot be connected to a real run today.

## What the report needs (build plan 5.8, draft contract #8)

One sanitized directory per shift, `runs/<shift_id>/`, with `summary.json` and `events.jsonl` written from the same finalized snapshot. The separate crash drill goes to its own directory with `kind: "drill"`.

Suggested mapping from the current backend, for the exporter the backend owner writes:

| Report field | Source today |
| --- | --- |
| `step`, `step_name`, `outcome` (`started`, `finished`, `reused`) | each `stepLine` call |
| `omega_run_id` | `checkpoint.json` → `omegaRunId` at the time of the event |
| `process_change`, `previous_omega_run_id` | first event whose `omegaRunId` differs from the previous event of the same run |
| `task_id`, `attempt` | item directory `items/<task>/<attempt>` |
| `revision` | fix outcome when it is a 40-character SHA |
| `outcome` for `blocked-offline`, `offline-complete` | map to `blocked` and `finished` before export (contract note) |
| `checkpoint` | last step with an `outcome.json` |

The exporter must not copy private paths, prompts, environment values or raw tool output. `npm run check:secrets` must stay green after the export.

## Proposed answers to the open questions in #8

1. **Next action and failures** stay in `summary.json` (`next_action`, `failures`). The renderers already read them there and link each to its event ID. A separate reporter file would need a third input and a second source of truth.
2. **Evidence paths** relative to the repository root, so that the same text works in the Markdown file on GitHub and in the HTML page. Only sanitized `http(s)` URLs without credentials become links; other values are shown as literal code.
3. **SHA pair** per task: base commit at `prepare` and fix commit at `fix`, both recorded as `revision` on those events. The report currently shows the latest valid revision per task and never infers a pair. A before/after line can be added once the backend confirms this rule.
4. **New: quality gate.** The report reads the SonarQube result from the latest `step 6 of 7 · gate` event of each task (`outcome` plus `evidence` URL). No extra summary field is needed if the gate event carries the URL of the checked analysis.

## How to connect

- After the export: `node --import tsx scripts/morning-report-md.ts runs/<shift_id> > runs/<shift_id>/morning-report.md` and `node --import tsx scripts/morning-report.ts runs/<shift_id>`, or call `readMorningReportMarkdown` and `writeMorningReport` from `src/report/index.ts` at the end of the shift.
- The Markdown command never overwrites an existing file by itself; the backend decides when the final snapshot is published (D-025).
- Run `node --import tsx scripts/check-run.ts runs/<shift_id>` first; it must print `ok`.
- Rendering always succeeds for incomplete input. Check the "Report input" block: any line there means the export does not match the contract.

## Housekeeping noticed during the check

- Every test run of the M2 drill and probe leaves a case directory in `.nightshift/` (more than 130 on this machine). It is ignored by git, but a cleanup in the test teardown would keep the night host tidy.
