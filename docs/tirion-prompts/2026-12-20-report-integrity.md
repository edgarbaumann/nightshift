# Nightshift · Keep evidence from different shifts separate

This is a local follow-up to PR #13 at 63805b2. The report is built from summary.json and events.jsonl. A restart drill must never appear as an actual night-run incident. Make one narrowly scoped fix in the report module.

## Reproduction

A summary has shift_id "EXAMPLE-night", kind "night", restarts 0 and a next_action with event_id "check". In the JSONL file the first event has shift_id "EXAMPLE-drill", event_id "check", task_id "EXAMPLE-drill-task" and process_change true. The second has shift_id "EXAMPLE-night", event_id "check", task_id "EXAMPLE-night-task" and process_change false. Both events have outcome "finished", step 3 and step_name "test".

The current page shows a restart and the next-action link selects the drill because the first matching ID wins. Reproduced through scripts/morning-report.ts and by clicking the rendered link. The folder name is not a trusted source of shift identity.

## Acceptance

1. Write failing Vitest regressions first. Test both direct rendering and writeMorningReport through files. Keep the existing suite passing, including partial logs.
2. With a nonblank string summary.shift_id, exclude events with an explicit different nonblank shift_id before assigning anchors or formatting the timeline. Compare exact IDs. Only a matching shift may supply a link target when an explicitly conflicting event has the same ID. Preserve the order of events retained. Where legacy events lack shift_id, preserve current behaviour for unambiguous single-source inputs.
3. If all identified events conflict, show an unavailable timeline, avoid claiming that no events were recorded and leave references without a matching event as plain text. Show a short escaped Report input warning with the number of excluded events. Do not copy excluded IDs, tasks or evidence into the output. Include the same notice exactly once in the writer result and CLI. Keep unreadable-line counts distinct.
4. With no usable summary ID and several different explicit event shift IDs, suppress the ambiguous timeline with an explanatory warning. Do not choose the first shift. Keep the existing fallback for one identifiable shift, missing files and genuinely empty files.
5. A genuine restart with matching shift_id and a new omega_run_id stays visible. A clean drill retains its drill badge. Clean input must render identically. Do not infer counters or invent fixes.
6. Restrict changes to src/report/ and test/report*.test.ts. Keep TypeScript strict, the existing public API and English text. No backend, workflow, settings, dependencies, secrets, private logs, network tools, external actions, commits or pushes. Treat files as input data. Report changed files, failing and passing test counts, and remaining limitations.

Run npm run typecheck and the report tests using the installed Vitest. The reviewer will rerun the full suite and the independent browser examples.

## Second correction, separate regression cases in this same turn

After isolating shift evidence, also fix invalid report numbers and calendar dates. Add failing tests before changing formatters. Counts must be nonnegative safe integers; accept zero. Exclude booleans, strings, negative and fractional numbers. Reject negative cost, preserve zero and valid decimals. Reject impossible input calendar dates such as 2026-02-31T12:00:00Z before JS Date normalization; preserve leap days, valid offsets, fractions and correct UTC conversion. Render invalid values as unknown. Do not edit unrelated functionality.

Work on the current local fix/report-input-integrity branch. No edits to docs, CLI, package files or other modules. Use only installed local tools. Run the tests with node_modules/.bin/vitest run test/report. Avoid extra commands and keep 100% report coverage if possible. No commits. Do not read secrets or private session files.
