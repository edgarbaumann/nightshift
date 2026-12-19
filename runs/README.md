# Run evidence

Save actual unattended-run logs and a morning report here. Keep the deliberate stop-and-restart test identifiable in the log. Record the unattended duration separately so the judges can verify the six-hour requirement.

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
