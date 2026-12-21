# Report data contract (draft)

Status: **draft for the backend owner to confirm.** It follows the merged build plan, section 5.8. Nothing here exists in code yet: the CLI currently offers `run-one`, `start` and `status`; `report` and `audit` are planned for M3.

The morning report (Markdown and the optional HTML page) is rendered **only** from the two files below. The renderer computes nothing the backend did not record, and a missing value is shown as `unknown`, never as `0`.

## Input location

```text
runs/<shift_id>/events.jsonl   one event per line, sanitized
runs/<shift_id>/summary.json   counts derived from events.jsonl
runs/drill-01/                 the separate crash drill, never shown as a night-run crash
```

Private checkpoints and raw data stay in `.nightshift/` and are never read by the report.

## `events.jsonl`

One JSON object per line. All fields are required; a field with no value is `null`.

| Field | Type | Notes |
| --- | --- | --- |
| `event_id` | string | Stable, unique; evidence links point here |
| `timestamp` | string | ISO 8601 in UTC (`...Z`) |
| `elapsed_ms` | number | Since shift start |
| `shift_id` | string | |
| `run_id` | string | Stable across restarts |
| `task_id` | string | Same as the plan's `item_id` |
| `omega_run_id` | string | Changes after a process restart |
| `previous_omega_run_id` | string \| null | Set on the first event after a restart |
| `process_change` | boolean | `true` on the first event after a restart |
| `stage` | string | Role: `dispatcher`, `fixer`, `verifier`, `reporter`, `shift` |
| `step` | 1–7 \| null | `null` for events outside the seven steps |
| `step_name` | string \| null | `prepare`, `fix`, `test`, `verify`, `publish`, `gate`, `finalize` |
| `outcome` | string | See below |
| `attempt` | `"a1"` \| `"a2"` | |
| `checkpoint` | string \| null | Last durable step |
| `revision` | string \| null | Full 40-character commit SHA |
| `evidence` | string \| null | Repo-relative path or URL to a diff, test result or Sonar check |

Display rule: steps always read `step n of 7 · <step_name>`, matching the log.

### `outcome` values (to confirm)

`started`, `finished`, `reused`, `blocked`, `failed`, `accept`, `retry`, `reject`, `needs_human`, `unknown`.

The M1 prototype also records `blocked-offline` and `offline-complete` in its private outcome files; the backend decides whether these map to `blocked` and `finished` before export.

## `summary.json`

Every count is a number or `null` (unknown). The report labels `null` as `unknown`.

```json
{
  "shift_id": "string",
  "kind": "night | drill",
  "started_at": "ISO 8601 UTC",
  "ended_at": "ISO 8601 UTC | null",
  "duration_ms": 0,
  "interventions": 0,
  "gaps": [{ "from": "ISO 8601", "to": "ISO 8601", "event_id": "string" }],
  "first_tirion_action": { "timestamp": "ISO 8601", "event_id": "string" },
  "last_tirion_action": { "timestamp": "ISO 8601", "event_id": "string" },
  "attempts": 0,
  "checks": 0,
  "proposed": 0,
  "verified": 0,
  "merged": 0,
  "confirmed_fixed": 0,
  "restarts": 0,
  "cost_usd": { "spent": 0, "reserved_open": 0, "budget": 0 },
  "failures": [{ "event_id": "string", "summary": "string" }],
  "next_action": { "text": "string", "event_id": "string" }
}
```

`proposed`, `verified`, `merged` and `confirmed_fixed` match the four report categories in section 4. Only `confirmed_fixed` counts as a maintenance success.

## Open questions for the backend owner

1. Does `summary.json` carry `next_action` and the failure summaries, or does the reporter role write them into a separate file?
2. Are evidence paths relative to the repo root or to `runs/<shift_id>/`?
3. Which before/after SHA pair does the report show per task: base and fix commit, or fix commit and the merged commit?
