# Morning report handoff

The report module consumes a **single sanitized shift directory**. It works offline without model credentials. The backend owns the shift, derives counters and decides when to write its final report.

## Preview a closed shift

In the repository root, replace the example path with a directory containing your exported files. The Markdown command prints to standard output. The HTML command atomically replaces only the HTML file in that directory.

```sh
run_dir=runs/example-shift
node --import tsx scripts/morning-report-md.ts "$run_dir"
node --import tsx scripts/morning-report.ts "$run_dir"
```

For a local Markdown preview in a **new** file, use the following command in Bash. With noclobber enabled, the shell refuses to truncate an existing regular file.

```sh
(set -C && node --import tsx scripts/morning-report-md.ts "$run_dir" > morning-report-preview.md)
```

Check the command's exit status before using the preview. Rendering can succeed for incomplete input. Inspect the input warnings and unknown values before using any report as evidence.

## Check an export

`node --import tsx scripts/check-run.ts runs/<shift_id>` reads the two files and prints `ok` (exit 0) or one contract problem per line (exit 1). It never writes. Run it on every export before rendering the report; `checkRunDirectory(runDir)` returns the same result in code.

## Backend interface

- Write `summary.json` and `events.jsonl` from the same finalized snapshot. Do not mix a deliberate restart drill with the night run. Keep both files unchanged during rendering.
- Import the functions from `src/report/index.ts`. For in-memory use, parse with `parseSummary` and `parseEvents` and give the same data to `renderReportMarkdown` and `renderReportHtml`. Handle a null summary explicitly.
- For file input, `readMorningReportMarkdown(runDir)` returns a string. The backend can publish it as `morning-report.md` after checking the inputs. `writeMorningReport(runDir)` writes `morning-report.html` and returns the path and notices. No scheduling, model calls, remote publishing or automatic merging happen here.
- Use only redacted copies of the event log and summary. The renderers format user-provided data. They do not remove secrets or certify the duration of a run. Do not pass a private workspace, untrusted directory or live checkpoint store to these commands.

## Interpreting the report

- The headline under the shift line counts confirmed fixes, failures, process restarts and tasks whose latest event is `needs_human` or `blocked`.
- **Tasks** shows, per task, the last recorded step and outcome, the latest `step 6 of 7 · gate` outcome (the SonarQube decision), the latest full commit SHA and the current state when it differs.
- **Recovery** lists every process restart with its time, step, both Omega run IDs, the last event before the restart and how many steps of that task were reused afterwards. A drill says so in the section.
- **Quiet stretches** are derived from the events: any interval of at least 15 minutes without an exported event (including from `started_at` to the first event and from the last event to `ended_at`) appears in the Shift section, and those between two events also appear in the timeline as "without exported events"; this says nothing about whether the process was alive or idle. The optional `waiting` field in `summary.json` (`from`, `to`, `heartbeats`, `idle_observations`, `longest_silence_ms`) adds a `Waiting` row and marks quiet stretches fully inside that period; when it is missing or invalid, `Waiting` is unknown.
- **Ask this run** is the last section: it shows the `morning-call.ts serve` command for this shift and a link to the Morning Call docs, plus an `Open Morning Call` link only when a regular file `morning-call.html` (no symlink) sits next to the report.
- **Active span** is the time between the first and last Tirion action in the summary. It does not prove that the run was unattended.
- A shift ID is stable across a restart. A changed Omega run ID can indicate a new process. A change of shift ID is a different shift.
- When shift IDs conflict, only events matching a known summary shift ID supply evidence. If there are multiple shifts but no usable summary ID, the timeline is unknown. A single-source legacy log can contain partial entries. Export a unique nonempty event ID and a shift ID on every line.
- Counters come from the summary. Only `confirmed_fixed` counts as verified maintenance success. Missing or invalid counts are unknown. Zero is meaningful. A warning about excluded events requires an upstream review of the counters.
- Keep the next action and failures in the summary for this draft. Their event IDs should exist in the log. Provide a sanitized HTTP(S) URL for a clickable external reference. Relative paths remain literal until the team agrees on the path base.
- The [draft contract](https://github.com/edgarbaumann/nightshift/pull/8) has one revision per event. The Markdown view can display a valid revision. Before/after roles require an explicit backend decision. No revision pair is inferred. Markdown links to numbered events use GitHub-style heading anchors. On readers without these anchors, match the printed event IDs.

See [the integration notes](report-integration.md) for the current backend state and proposed answers to the open contract questions.

## Recheck

Run `npm run typecheck` and `npm run test:coverage`. Review the drill and night labels, warning count, selected evidence link, recorded restarts, confirmed fixes and unknown fields in both outputs. A synthetic drill demonstrates renderer behavior only.
