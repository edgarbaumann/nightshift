# Nightshift

Nightshift is a proposed WeMakeDevs hackathon entry. The plan is to maintain a demo crypto application overnight, then review the resulting code in a shared browser workspace in the morning.

## What we’re building

An Omega crew picks up routine test and documentation maintenance in a small testnet-oriented demo app. Gorkbot with Grok proposes a diagnosis from a scoped task and test output. Tirion writes the patch. A verifier checks the result, records the SonarQube gate and makes the evidence available for review. The team opens a shared browser room to inspect the diff and ask the voice agent what changed. A testnet transaction optionally records a digest of the approved report.

## Project status

The local M1 prototype follows [the merged plan, section 8.2](docs/bauplan.md). The seven-step Omega workflow uses an offline stub worker and a scripted verifier. `publish` and `gate` are blocked in this prototype; it does not change a target repository or call a model service.

```sh
npm ci --ignore-scripts
npm run plug-test
npm run nightshift -- start --id local-demo
npm run nightshift -- status --id local-demo
```

Use Node.js 22.18 or newer. `plug-test` starts an isolated two-task test case, kills only its child during the second `fix`, and starts a fresh child with the same case ID. The private checkpoints and the repair outcome journal stay in the ignored `.nightshift/` directory, not in `runs/`.

Local verification on Node.js 24.22.3: `typecheck`, `build`, and `check:secrets` passed; `test` and `test:coverage` each passed 9 tests and produced a nonempty LCOV report on the coverage run. `plug-test` confirmed that task one stayed complete and task two ran `prepare` once, entered `fix` twice, and committed just one fixture repair. Starting the completed case again ran no work steps.

The implementation is in `src/`, with the drill and hygiene check in `scripts/`, tests in `test/`, and pinned Omega versions in the package manifest and lockfile. [The Sonar CI draft](docs/sonar-ci-draft.yml) is inactive. Live Tirion repair, target-repository tests, GitHub, SonarQube, and overnight evidence are outside this local result.

For the M2 subprocess and recovery drills, see [local M2 reproduction and live prerequisites](docs/m2-local.md).

## Chrono shift rehearsal

With the pinned Chrono revision available in `../chrono` and `NIGHTSHIFT_TIRION` set to the absolute path of the installed `tirion`, run:

```sh
npm run nightshift -- shift --id chrono-rehearsal --chrono-local
npm run nightshift -- report --id chrono-rehearsal
```

This processes the three allowlisted S7773 findings serially, uses loopback replacement answers and checks each exact one-file diff. It stops after the third result; it does not call Azure, run Docker or publish. The shift shares one USD 2 budget ledger at `.nightshift/chrono-rehearsal/azure-budget.json`; local accounting is simulated. The separate `--chrono-azure` scoring mode uses a reviewed queue and the live adapter with the same per-shift budget; it requires the offline Docker build and tests for each candidate. See the [Mac scoring runbook](docs/chrono-scoring.md). Use a distinct shift ID for each mode.

For live Azure modes, export `NIGHTSHIFT_AZURE_SUBSCRIPTION` (subscription name or ID), `NIGHTSHIFT_AZURE_RESOURCE_GROUP`, and `NIGHTSHIFT_AZURE_RESOURCE_NAME` in your local shell. These settings are not needed for the loopback rehearsal. Sign in to Azure CLI separately; do not export an API key. The adapter retrieves it into memory only when needed. Keep real account settings out of version control.

For a live Azure probe that exits after the three findings instead of waiting for the end of the shift, use `npm run nightshift -- shift --id chrono-azure-probe --chrono-azure-probe`. This mode calls Azure and still requires Docker. Run `npm run nightshift -- report --id chrono-azure-probe` to see the repair commits, verified Docker outcomes, and the shared adapter ledger (settled cost and any open reservations).

- [First Tirion session](docs/tirion-kickoff.md)
- [Build plan](docs/build-plan.md)
- [Run evidence](runs/README.md)
- [Submission checklist and demo](docs/submission.md)
- [Official rules](https://www.wemakedevs.org/hackathons/nightshift/rules)
- [Official tool resources](https://www.wemakedevs.org/hackathons/nightshift/resources)
