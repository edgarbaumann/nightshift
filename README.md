# Nightshift

Nightshift is an unattended maintenance workflow that triages real SonarQube findings, asks Tirion to prepare a narrowly scoped repair, and records the result for a morning review.

[![SonarQube Cloud Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=edgarbaumann_nightshift&metric=alert_status)](https://sonarcloud.io/project/overview?id=edgarbaumann_nightshift)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Demo video

https://github.com/user-attachments/assets/0279a31a-5233-44ed-8505-9c4a723f8c83

## Problem and approach

Nightshift targets real `typescript:S7773` findings in the public Chrono fork, `edgarbaumann/nightshift-chrono`. A human-reviewed queue supplies the findings; live triage checks each queued finding against SonarQube without discovering new ones. Omega triages each eligible finding, Tirion acts as the repair subagent, and Docker tests the exact local candidate commit. Two independent Omega reviewers must accept the tested diff. The morning report records the available outcomes and evidence; publishing a repair to the target repository is not part of this implementation.

## How a shift works

```mermaid
flowchart LR
  Q[Reviewed SonarQube queue] --> L[Live SonarQube lookup]
  L -->|open and matches queue| T[Triage agent]
  L -->|missing, changed or unavailable| F[Recorded task failure]
  T -->|repair| R[Tirion repair subagent]
  T -->|skip or fail| F[Recorded task failure]
  R --> C[One-file local candidate commit]
  C --> D[Docker build and tests<br/>network disabled, source read-only]
  D --> V[Reviewer]
  V --> S[Independent second reviewer]
  S -->|both accept| E[Saved result and evidence]
  V -->|reject| F
  S -->|reject| F
  E --> M[Morning report agent]
```

| Omega role | Work and boundary |
| --- | --- |
| Triage-Agent | Checks whether the queued global `parseInt`/`parseFloat` call is safe to qualify as `Number.parseInt`/`Number.parseFloat`; may skip, but cannot relax a rule. |
| Tirion repair subagent | Edits the allow-listed call in the isolated Chrono clone. The application, not Tirion, validates and creates the local commit. |
| Reviewer | Checks the original finding, exact diff, and Docker test result; returns accept or reject. |
| Second reviewer | Independently checks the diff and test evidence; both reviewers must accept. |
| Morning report agent | After the shift closes, writes a short note from saved facts; it must not invent counts or outcomes. |

The Omega workflow has exactly seven durable steps:

| Step | What it does |
| --- | --- |
| `prepare` | Checks the pinned base, prepares the isolated clone, and on the live triage path verifies the finding in SonarQube before consulting Omega. |
| `fix` | Runs Tirion, checks the exact one-file allow-list, then creates a local candidate commit. |
| `test` | Tests that exact commit in the pinned Docker image. |
| `verify` | Requires acceptance from both independent reviewers. |
| `publish` | Currently blocked offline: no target-repository push or PR is made. |
| `gate` | Currently blocked offline because there is no target PR to inspect. This is not a SonarQube result for a Chrono repair. |
| `finalize` | Saves the local result and closes the task without claiming a remote merge. |

The live lookup is read-only and uses no token. Before calling the triage model, `prepare` checks that the issue is open or confirmed and still matches the queued rule, file, line and column. Missing, changed or unavailable findings fail the task without a model call. Requests time out after 10 seconds per try, with at most three tries for network errors, HTTP 429 or 5xx. Verified evidence is saved in the task directory as `sonar-finding.json` and passed to triage as data. Offline rehearsals do not make this request. No agent checks a remote quality gate after a repair.

The scoring shift lasts **450 minutes**. Early tasks are spread across the first **360 minutes**; the final two cannot start before minute 360. Tasks run serially, and the runner will not start a task with less than 25 minutes remaining. The SonarQube badge above is for the Nightshift project (`edgarbaumann_nightshift`), not a gate on a Chrono repair PR.

## Recovery and the plug test

`src/workflow.ts` persists a checkpoint for each step. `scripts/night.sh` supervises a shift process and, after an unexpected stop, restarts the same command with the same shift ID. `src/shift.ts` reuses the saved deadline and skips completed or failed tasks. If Tirion is interrupted in `fix`, Nightshift first reconciles the stale process group, keeps the interrupted attempt as evidence, and resets the isolated clone to the pinned base before retrying as `a2`. It does not replay `prepare` or completed tasks. A second interruption or insufficient retry headroom fails only that task; the shift continues. Open model reservations count as spent. If process ownership is ambiguous, recovery stops rather than signalling an unproven process.

Try the deliberately separate local fixture drill:

```sh
npm run plug-test
```

It kills the workflow child during a fixture task, starts a new child with the same ID, and checks that completed work is not repeated. To show the same recovery with a real Tirion binary and a local replacement model, run:

```sh
npm run plug-test:tirion
```

This drill needs an installed `tirion` (on `PATH` or set `NIGHTSHIFT_TIRION`) and a sibling `../chrono` clone with the pinned base commit. It uses neither Azure nor Docker. The output shows the SIGKILL, the same task resuming as `a2`, one `prepare` and exactly one repair commit. These drills are not evidence of an unattended Chrono night.

## Security and cost limits

- Tirion is invoked with `--prompt-permission-mode fail-on-ask` and `--shell-sandbox required`. The process uses a private home and a loopback-only, budgeted model transport; the Azure key is retrieved by Azure CLI only when needed.
- The candidate source and dependency volume are mounted read-only for Docker tests. The container runs with `--network=none`, a read-only root filesystem, dropped capabilities, and temporary writable filesystems.
- `ChronoWorker` accepts only the expected change to the reported parser call in the reported file. No push or PR operation to the Chrono target exists in this path; the candidate commit stays in the local clone.
- The code reserves at most **$0.06 per model request**. A first attempt reserves up to eight Tirion requests plus three Omega-role requests (**$0.66**). Forty-eight first attempts and the reporter reserve **$31.74** within the unchanged **$35.00 shift ceiling**. A retry allows up to eight Tirion requests and can only use headroom left after covering all remaining first attempts, reviews and reporting. The three-finding probe keeps the adapter's default **$2.00** ceiling.
- The completed qualifying shift averaged about **$0.07 per queued finding**, including the reporter request.

## Local quick start

Requires Node.js **22.18 or newer**. The default local workflow uses fixtures; these commands do not start a real Chrono repair.

```sh
npm ci --ignore-scripts
npm test
npm run plug-test
npm run nightshift -- start --id local-demo
npm run nightshift -- status --id local-demo
```

Private checkpoints and process records stay under the ignored `.nightshift/` directory. See [local M2 reproduction](docs/m2-local.md) for the subprocess probe and its explicit limits.

## Reproduce the scoring night

The commands below follow [the Chrono scoring runbook](docs/chrono-scoring.md) and [the supervisor guide](docs/night-run.md). They require a fresh Linux VM, Docker access, Node 22, Azure CLI, tmux, and Tirion **0.5.0.983**. Use Ubuntu **24.04** with the Linux Bubblewrap/AppArmor prerequisites checked as described in [the build plan](docs/bauplan.md). Use Git **2.49 or newer** for the `git clone --revision` operation in `src/chrono.ts`. Set `umask 022` before creating run files, and use a `HOME` that is not writable by other users; verify the installed Tirion permission check on the actual VM before the paid run.

The qualifying night ran on this host:

| Item | Setting |
| --- | --- |
| VM | Azure `Standard_D2s_v4` (2 vCPU, 8 GB), Sweden Central, image `Ubuntu2404`, 64 GB disk |
| Access | SSH key only; the network security group allows port 22 from one operator IP |
| Model access | System-assigned managed identity with the `Cognitive Services Contributor` role scoped to the single Azure OpenAI resource (needed for `keys list`); `az login --identity` on the VM |
| Git | 2.56 from the `git-core` PPA; Ubuntu's 2.43 rejects `git clone --revision` |
| Permissions | `chmod -R go-w ~` and `umask 022` in the start script: with a group-writable `~/.local` Tirion refuses every file edit (`could not acquire the file mutation lease`) |
| Sandbox | `kernel.apparmor_restrict_unprivileged_userns=0` on this dedicated VM so Tirion's Linux shell sandbox can create user namespaces |
| Power | sleep, suspend and hibernate targets masked |

Prepare the pinned Chrono source and the dependency volume:

```sh
umask 022
npm ci --ignore-scripts
git clone https://github.com/edgarbaumann/nightshift-chrono.git ../chrono
git -C ../chrono checkout --detach 59d0b2b3004a26340ef75a27ac73c6c7b9bd8d87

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

The qualifying queue holds **48** open `typescript:S7773` findings from **44** files on base `59d0b2b3004a26340ef75a27ac73c6c7b9bd8d87`. It was built from the SonarQube Cloud issues API for `edgarbaumann_nightshift-chrono`, keeping `parseInt`/`parseFloat` findings only (the `isNaN` cases are deferred because `isNaN("abc")` and `Number.isNaN("abc")` differ) and passing every entry through `checkChronoCall` so only calls to the global parser with a global `Number` remain.

Create `.nightshift/chrono-scoring-queue.json` from current SonarQube findings before preflight. Keep it out of version control. The queue is a human-reviewed manifest, not a live discovery query; all findings must be open or confirmed, from one analyzed base SHA, and have distinct targets. Put the two late findings last. Replace every `TBD` below with reviewed values; at least three findings are required.

```json
{
  "project": "edgarbaumann_nightshift-chrono",
  "branch": "master",
  "findings": [
    {"id":"TBD-1","rule":"typescript:S7773","status":"OPEN","base":"TBD-40-hex-SHA","file":"TBD-file.ts","line":1,"column":1,"parser":"parseInt"},
    {"id":"TBD-2","rule":"typescript:S7773","status":"OPEN","base":"TBD-40-hex-SHA","file":"TBD-file.ts","line":1,"column":1,"parser":"parseInt"},
    {"id":"TBD-3","rule":"typescript:S7773","status":"OPEN","base":"TBD-40-hex-SHA","file":"TBD-file.ts","line":1,"column":1,"parser":"parseInt"}
  ]
}
```

Configure the local Azure account settings with placeholders only; do not put real values in the repository. On the VM, authenticate with Managed Identity and select the intended subscription. The code reads these three settings and asks Azure CLI for the resource key when a request is made:

```sh
export NIGHTSHIFT_TIRION="$(command -v tirion)"
export NIGHTSHIFT_CHRONO_QUEUE="$PWD/.nightshift/chrono-scoring-queue.json"
export NIGHTSHIFT_AZURE_SUBSCRIPTION="<subscription name or ID>"
export NIGHTSHIFT_AZURE_RESOURCE_GROUP="<resource group>"
export NIGHTSHIFT_AZURE_RESOURCE_NAME="<Azure OpenAI resource name>"
az login --identity
az account set --subscription "$NIGHTSHIFT_AZURE_SUBSCRIPTION"
npm run nightshift -- preflight --id chrono-scoring
```

After preflight succeeds, run the three-finding Azure probe (a separate ID), then start the 450-minute scoring shift inside tmux:

```sh
npm run nightshift -- shift --id chrono-azure-probe --chrono-azure-probe
tmux new-session -s chrono-scoring
```

In the tmux shell, from the Nightshift repository root with the exported variables available:

```sh
/bin/bash scripts/night.sh --id chrono-scoring --chrono-azure
```

After the shift closes, inspect the saved report, export the public evidence, validate it, and render the morning report:

```sh
npm run nightshift -- report --id chrono-scoring
npm run nightshift -- export --id chrono-scoring
node --import tsx scripts/check-run.ts runs/chrono-scoring
node --import tsx scripts/morning-report.ts runs/chrono-scoring
node --import tsx scripts/morning-report-md.ts runs/chrono-scoring > runs/chrono-scoring/morning-report.md
```

`.nightshift/` contains private state and must not be published. `runs/<shift-id>/` is the sanitized evidence location; the qualifying run is exported to [`runs/chrono-scoring/`](runs/chrono-scoring/).

## Night result

The qualifying shift `chrono-scoring` opened on the VM at **2026-12-21 15:16:30 UTC** with a saved deadline of **22:46:30 UTC** (450 minutes) and closed on that deadline after one attempt. It ran at commit `f85eb79` with **0 restarts**. The `a2` recovery improvement came later and was not part of the qualifying run. Run results come from the reviewed export; examples and drills do not count as night evidence.

| Field | Result |
| --- | --- |
| Start | 2026-12-21T15:16:30Z |
| End | 2026-12-21T22:46:30Z |
| Duration | 7 h 30 min, unattended, one process attempt |
| Queue | 48 findings, two of them reserved for hour six |
| Findings | 46 repaired, tested (769/769 Chrono tests) and accepted by both reviewers; 2 failed with a recorded reason |
| Failures | `IDMonthNameMiddleEndianParser.ts`: Tirion's model response hit the 2,000-token completion limit. `NLSlashMonthFormatParser.ts`: Tirion's edit did not match the single allow-listed change, so the allow-list refused it before testing. |
| Restarts | 0 |
| Cost | $3.41 for 341 Azure OpenAI requests (340 before the morning report agent was called), no open reservation, $35.00 ceiling |
| Evidence | [`runs/chrono-scoring/`](runs/chrono-scoring/): `summary.json`, `events.jsonl`, [morning report](runs/chrono-scoring/morning-report.md) |
| Morning report agent | Verbatim, in German: "Ein Mensch muss über die Fortsetzung oder Nacharbeit der beiden offenen Aufgaben entscheiden." (English: "A human must decide whether to continue or rework the two open tasks.") It wrote "ein Grund ist nicht angegeben" ("no reason is given") for the two failures because the failure reasons were missing from its input; the reasons are in the exported `failures`. |

## Morning Call

Morning Call is a read-only add-on for asking typed or spoken questions about an exported run. Answers cite the run evidence, unknowns stay unknown, and it does not change the shift or gate. From the repository root:

```sh
run=runs/chrono-scoring
node --import tsx scripts/morning-call.ts serve "$run"
node --import tsx scripts/morning-call.ts faq "$run"    # all nine answers with their sources, then the Omega eval
```

The local server listens on `127.0.0.1`; speech recognition and speech output are handled by the browser. On `runs/chrono-scoring` all nine suggested questions are answered from the evidence, "Does the report match the log?" names the two contradictions in the report agent's next-step text (E42, E332 and $3.41 from the summary), and the Omega eval passes 12 of 12 cases. See [Morning Call documentation](docs/morning-call.md).

## Hackathon evidence map

| Requirement | Repository evidence / status |
| --- | --- |
| Tirion-led build | Session history and prompts: [frontend sessions](docs/tirion-sessions.md), [backend sessions](docs/tirion-sessions-backend.md), [Morning Call sessions with review notes](docs/tirion-sessions-call.md), [recorded prompts](docs/tirion-prompts/) |
| Omega agents | `@future-agi/omega-*` 1.5.0 in `package.json`; roles in `src/omega-agents.ts` |
| SonarQube Cloud gate | [Project overview](https://sonarcloud.io/project/overview?id=edgarbaumann_nightshift), analysed on every push to main by [`.github/workflows/sonar.yml`](.github/workflows/sonar.yml); gate status OK on main on 2026-12-23 |
| Six-hour unattended run | `chrono-scoring`, opened 2026-12-21T15:16:30Z with a 450-minute deadline; 7 h 30 min, closed 22:46:30Z; export in [`runs/chrono-scoring/`](runs/chrono-scoring/) |
| Stop and restart | `scripts/night.sh`, durable shift state in `src/shift.ts`, and the [fixture and real-Tirion drills](#recovery-and-the-plug-test) |
| Run log | Exporter `src/shift-export.ts`; format and review notes in [runs/README.md](runs/README.md); real night log: [`runs/chrono-scoring/events.jsonl`](runs/chrono-scoring/events.jsonl) |
| Demo video (maximum three minutes) | [Demo video, 1:43](https://github.com/edgarbaumann/nightshift/issues/37) |

## Honest limits and open evidence

- The Chrono path creates only a local candidate commit. It does not push, open a PR, or merge into the target repository; `publish` and its target `gate` remain blocked offline.
- A finding can be skipped or end as `task-failed` after an interrupted repair, failed test, or reviewer rejection. Such a result is not a confirmed fix.
- "Confirmed fixed" is 0 by design: the 46 accepted repairs exist as local candidate commits and were not pushed to the Chrono fork, so SonarQube has not re-analysed them.
- After the qualifying night, on 2026-12-23, one repair was run again with the live lookup, real triage, Tirion and both reviewers. All 769 Chrono tests passed in UTC, run directly without Docker. The PR was opened and merged by hand in the Chrono fork, and SonarQube Cloud then marked the finding as fixed: https://github.com/edgarbaumann/nightshift-chrono/pull/1
- Several attempts on 2026-12-21 preceded the qualifying run and are not counted. Their private state is kept on the VM under `.nightshift/aborted-*` and `.nightshift/superseded-*`:

| Attempt | What happened |
| --- | --- |
| First scoring start (13:54 UTC) | First repair failed at `prepare`: Ubuntu's Git 2.43 has no `clone --revision`. Stopped after one task. |
| Probe runs | Tirion refused to run (`chmod go-w` hint), then hit the five-request limit, then could not write files because `~/.local` was group-writable. Fixed by the permission and limit changes above. |
| Second scoring start (14:36 UTC) | Tirion ran `git status`; under `fail-on-ask` the permission prompt ended the repair. Stopped after one task; the repair prompt now forbids the shell. |
| Third scoring start (14:40 UTC) | Ran three findings successfully, then was stopped at 15:05 UTC on purpose and superseded to deploy the triage, reviewer and reporter Omega agents. |

## Tools and team

- **Tirion** — main build tool; session records and prompts are linked above.
- **Omega 1.5.0** — orchestration and role handoffs.
- **SonarQube Cloud** — findings and the Nightshift project quality gate.
- **Azure OpenAI `gpt-5.6-luna`** — model used by the Chrono scoring adapter.
- **Docker** — isolated candidate build and test environment.
- **Other AI tools:** Claude Code wrote parts of the code (shift pacing, budget limits, the Omega triage, reviewer and reporter agents, restart handling), operated the Azure VM, exported the run and helped with planning, review and documentation. For Morning Call, Claude Code wrote the acceptance tests and the Tirion prompts and reviewed every session; Tirion wrote the product code in `src/call/`. Codex was also used during development. The demo video was edited and animated in code with Claude Code and Remotion. Its narration uses an ElevenLabs clone of Edgar Baumann's own voice.

| Team role | Person |
| --- | --- |
| Team lead | Edgar Baumann |
| Backend / shift workflow | Edgar Baumann |
| Frontend / morning report | Nils von Chossy |
| Morning Call | Peter (Petertt1) |
| Documentation support | Lukas Krauss |

## License

Nightshift is licensed under the [MIT License](LICENSE).
