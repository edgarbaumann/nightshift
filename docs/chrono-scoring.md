# Chrono scoring shift on macOS or Linux

`shift --chrono-azure` is the 450-minute scoring run. It is not the fixed three-finding Azure probe or the offline rehearsal. Nothing is published automatically.

## Prepare a fresh night host

Install Node.js 22.18 or newer, Tirion, Azure CLI, and Docker. Use a user account that can reach the Docker daemon. From the Nightshift checkout, install its dependencies and prepare a separate Chrono checkout at the pinned revision:

```sh
npm ci --ignore-scripts
git clone https://github.com/edgarbaumann/nightshift-chrono.git ../chrono
git -C ../chrono checkout --detach 59d0b2b3004a26340ef75a27ac73c6c7b9bd8d87
```

Populate the dependency volume on the machine that will run the shift. The pinned image supports Linux on both amd64 and arm64. The installation container receives the two package manifest files. The actual tests run later with networking disabled.

```sh
chrono_dir=$(cd ../chrono && pwd)
image=node@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
docker pull "$image"
docker volume create nightshift-chrono-deps-cnrirp
docker run --rm --pull=never \
  --mount "type=bind,src=$chrono_dir/package.json,dst=/input/package.json,readonly" \
  --mount "type=bind,src=$chrono_dir/package-lock.json,dst=/input/package-lock.json,readonly" \
  --mount type=volume,src=nightshift-chrono-deps-cnrirp,dst=/deps \
  --workdir /deps "$image" /bin/sh -ec 'cp /input/package*.json . && npm ci --ignore-scripts --no-audit --no-fund'
```

## Review the queue

Keep the JSON manifest outside version control (for example `.nightshift/chrono-scoring-queue.json`). Confirm each entry is still open in SonarQube Cloud before launch. The manifest is a human-reviewed input, not a live Sonar query. Use `project: "edgarbaumann_nightshift-chrono"`, `branch: "master"` and a `findings` array. Each entry has `id`, `rule: "typescript:S7773"`, `status: "OPEN"` or `"CONFIRMED"`, the analyzed `base` SHA, the repository-relative `file`, one-based `line` and `column`, and `parser: "parseInt"` or `"parseFloat"`. All entries must come from the same analyzed revision and have distinct targets. Place the two findings you want to reserve last.

Preflight requires at least one early and two late findings. It checks the analyzed files in the local `../chrono` repository, global parser and `Number` bindings, the pinned dependency lock, local Docker image and volume, Azure configuration, and the budget ceiling. Each finding may use up to eight Tirion requests and three Omega-role requests at $0.06 reserved per request ($0.66), plus one reporter request per shift, within the $35.00 shared scoring ceiling. The three-finding probe keeps the $2.00 default ceiling. Preflight does not retrieve the key or call the deployment. Ensure your Azure CLI session can access the configured resource and `gpt-5.6-luna` deployment.

## Preflight and start

Keep the machine on power, prevent suspension, and keep Docker running. Set the three local `NIGHTSHIFT_AZURE_*` account settings listed in the README and sign in to Azure CLI separately. Then run the preflight command. Start the genuine shift after the preflight and short Azure probe have passed on that host.

```sh
export NIGHTSHIFT_TIRION="$(command -v tirion)"
export NIGHTSHIFT_CHRONO_QUEUE="$PWD/.nightshift/chrono-scoring-queue.json"
npm run nightshift -- preflight --id chrono-scoring
```

```sh
# macOS
caffeinate -i /bin/bash scripts/night.sh --id chrono-scoring --chrono-azure
# Linux, inside a tmux session with system suspension disabled
/bin/bash scripts/night.sh --id chrono-scoring --chrono-azure
```

Tasks run serially. Early tasks are spread evenly over the first 360 minutes; the final two cannot start before minute 360. While waiting, the process writes five-minute heartbeats and 15-minute idle observations; these are not counted as repair work. The runner stops starting tasks when less than 25 minutes remain. The saved start and deadline survive process restart. If the process stops, inspect the report and restart with the **same ID** to recover completed work. After confirming and stopping the stale process group, Nightshift keeps the interrupted fix as evidence, resets the isolated clone to the pinned base and can retry `fix` once as `a2` without repeating `prepare`. Open reservations are booked as spent. The first-attempt budget for 48 findings plus the reporter is $31.74; a retry uses the shared headroom and starts only if all remaining first attempts, reviews and reporting are still covered. If headroom is insufficient or `a2` is also interrupted, that task fails and the shift continues. If process ownership cannot be proven, stop rather than signalling an unproven group. The qualifying run used `f85eb79`, had zero restarts and predates this retry behavior.

Each task uses four Omega roles: a triage agent decides whether the finding is safe to repair, Tirion repairs it as an Omega subagent, and two independent reviewer agents must both accept the tested diff. A rejection is recorded as a failed task with the rejecting agent. After the shift closes, a reporter agent writes `morning-summary.json` from the saved facts. All agents call the same budgeted Azure deployment as Tirion.

```sh
npm run nightshift -- report --id chrono-scoring
# After the shift closes:
npm run nightshift -- export --id chrono-scoring
```

The private journal records task starts/completions/failures, idle observations, resumes and numeric budget receipts. Keep `.nightshift/` private. The reviewed qualifying run is preserved in [the scoring export](../runs/chrono-scoring/). A local recovery rehearsal is separate evidence: see [`npm run plug-test:tirion`](../README.md#recovery-and-the-plug-test).
