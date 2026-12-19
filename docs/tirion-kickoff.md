# First Tirion session

Open the Nightshift repository in Tirion and paste the prompt below. This session should produce one runnable path through the overnight job and a reproducible restart test.

```text
Read README.md, docs/build-plan.md and runs/README.md. Build the first runnable
Nightshift slice in this repository using TypeScript and Future AGI Omega.
Use tasks #5 and #6 as the scope. Read the official Omega crash recovery and CLI
worker examples linked in the build plan before choosing the runtime APIs.

Build a tiny synthetic testnet payment dashboard fixture. Reproduce one failure
deterministically by injecting the timing conditions. The production-facing patch
must replace the flaky timing assumption while preserving the expected behavior.

Have Omega coordinate two roles. The maintenance role consumes the fixture and
runs the Tirion patch worker in a dedicated local worktree. The verifier runs
the documented checks on that exact patch. Keep the patch and reports local
until a human reviews them. Record the input commit and check results in the
report. When SonarQube is available, attach its actual result for the patch
revision. Otherwise show the gate as unknown.

Persist a stable run ID, a task ID and stage results on disk. Include a way to
pause after a checkpoint and kill the process on purpose. On restarting the
same run, show that completed work is reused and that the unfinished step
continues without duplicate side effects. Include a test for this behavior.

Document exact commands for starting, interrupting and resuming one run and
explain the provider configuration. Use synthetic data and keep real tokens
out of the repository. Record only real tool activity and verification outcomes.

For this first slice use actual Omega and Tirion. Leave explicit integration
points for Gorkbot diagnosis, the two-user review room and the voice briefing.
Tirion remains the code-writing path. A testnet receipt comes after the
six-hour workflow and restart proof are ready.
```

## Work that can run in parallel

| Work | Inputs | Done when |
| --- | --- | --- |
| [Omega and Tirion](https://github.com/edgarbaumann/nightshift/issues/6) | Synthetic fixture and the run evidence contract | One verified patch resumes after a forced stop |
| [Browser review](https://github.com/edgarbaumann/nightshift/issues/1) | Isolated demo data using the proposed run evidence fields | Two browser sessions can see one run, the same diff and consistent approval state |
| [Voice briefing](https://github.com/edgarbaumann/nightshift/issues/4) | An explicitly marked fixture for development, then actual run data | A spoken answer about a restart or test result includes a traceable source |
| [Quality gate](https://github.com/edgarbaumann/nightshift/issues/3) | Public repo and a SonarQube Cloud owner | The repo is imported and actual analysis results can be attached to a commit |

Issue [#5](https://github.com/edgarbaumann/nightshift/issues/5) adds Gorkbot diagnosis alongside the Tirion worker. Issue [#2](https://github.com/edgarbaumann/nightshift/issues/2) tracks the real six-hour run and submission. Issue [#7](https://github.com/edgarbaumann/nightshift/issues/7) tracks the optional testnet receipt.
