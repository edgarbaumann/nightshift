# Chrono scoring shift on macOS

`shift --chrono-azure` is the 450-minute scoring run. It is not the fixed three-finding Azure probe or the offline rehearsal. Nothing is published automatically.

## Review the queue

Keep the JSON manifest outside version control (for example `.nightshift/chrono-scoring-queue.json`). Confirm each entry is still open in SonarQube Cloud before launch. The manifest is a human-reviewed input, not a live Sonar query. Use `project: "edgarbaumann_nightshift-chrono"`, `branch: "master"` and a `findings` array. Each entry has `id`, `rule: "typescript:S7773"`, `status: "OPEN"` or `"CONFIRMED"`, the analyzed `base` SHA, the repository-relative `file`, one-based `line` and `column`, and `parser: "parseInt"` or `"parseFloat"`. All entries must come from the same analyzed revision and have distinct targets. Place the two findings you want to reserve last.

Preflight requires at least one early and two late findings. It checks the analyzed files in the local `../chrono` repository, global parser and `Number` bindings, the pinned dependency lock, local Docker image and volume, Azure configuration, and the budget ceiling. The request maximum is five per finding at $0.06 reserved per request: three fresh findings need at most $0.90 of the $2.00 shared ceiling. Preflight does not retrieve the key or call the deployment. Ensure your Azure CLI session can access the configured resource and `gpt-5.6-luna` deployment.

## Preflight and start

From the backend checkout, keep the Mac on power, Docker running, and the Terminal session open. Set the three local `NIGHTSHIFT_AZURE_*` account settings listed in the README and sign in to Azure CLI separately. Then run the preflight command; issue the start command only when you want to begin the genuine shift.

```sh
export NIGHTSHIFT_TIRION="$(command -v tirion)"
export NIGHTSHIFT_CHRONO_QUEUE="$PWD/.nightshift/chrono-scoring-queue.json"
npm run nightshift -- preflight --id chrono-scoring
```

```sh
caffeinate -i npm run nightshift -- shift --id chrono-scoring --chrono-azure
```

Tasks run serially. The final two cannot start before minute 360. While waiting, the process writes five-minute heartbeats and 15-minute idle observations; these are not counted as repair work. The runner stops starting tasks when less than 25 minutes remain. The saved start and deadline survive process restart. If the process stops, inspect the report and restart with the **same ID** to recover completed work. An ambiguous Azure repair or an open reservation stops recovery rather than risking duplicate charges.

```sh
npm run nightshift -- report --id chrono-scoring
# After the shift closes:
npm run nightshift -- export --id chrono-scoring
```

The private journal records task starts/completions/failures, idle observations, resumes and numeric budget receipts. Keep `.nightshift/` private. Do not count this run as unattended evidence until the actual run and its timestamps have been reviewed.
