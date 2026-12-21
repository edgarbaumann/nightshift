# Run evidence

Save actual unattended-run logs and a morning report here. Keep the deliberate stop-and-restart test identifiable in the log. Record the unattended duration separately so the judges can verify the six-hour requirement.

## Export a finalized shift

Run `npm run nightshift -- export --id <shift-id>` to create `runs/<shift-id>/summary.json` and `events.jsonl` together. The command refuses an open shift or an existing export directory. It does not publish to GitHub or modify the saved shift.

The export contains allowlisted fields only. For existing journals, completed step results are checkpoint observations at the recorded task completion time; they are not a reconstruction of step timings, reused steps or process changes. Restarts come from the journal’s `resumed` entries; Omega run IDs before and after a restart are unknown and left null or empty. Unknown data is left unset or null. A local Chrono rehearsal is labelled `drill`; its simulated budget and diff-only checks are not reported as Azure costs or Docker checks.

## Check and render with the frontend

From the backend root, point `frontend` at a separate local checkout of `frontend/report-overview` (PR #14):

```sh
frontend=.nightshift/frontend-report-pr14
run_dir=runs/chrono-s7773-probe
node --import tsx "$frontend/scripts/check-run.ts" "$run_dir"
node --import tsx "$frontend/scripts/morning-report.ts" "$run_dir"
node --import tsx "$frontend/scripts/morning-report-md.ts" "$run_dir" > "$run_dir/morning-report.md"
```

`chrono-s7773-probe` is a local test with replacement responses, not an Azure or overnight run. Its export and rendered previews are local artifacts; commit neither those files nor the private `.nightshift/` state.

## Suggested event fields

| Field | What to capture |
| --- | --- |
| `run_id` and `task_id` | Stable IDs across restarts |
| `timestamp` | Actual ISO 8601 timestamp, including the offset or UTC |
| `stage` and `outcome` | Role, step and status, including failures |
| `attempt` and `checkpoint` | Which attempt wrote the event and the last durable step |
| `revision` | Input or patch commit associated with the result |
| `evidence` | A path or URL for a real diff, test result or SonarQube check |

Capture the actual start and end times. Record work completed, work retried and which completed steps were reused after restart. Include the SonarQube result and checked commit when available. Scrub credentials, private paths and unrelated personal data before committing logs.

The morning report should answer what changed, what passed, what failed or was skipped, what happened during recovery, and which actions need a human decision.
