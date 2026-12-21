# Nightshift

Nightshift runs a small maintenance crew for an open-source repository. Omega coordinates the workflow, Tirion repairs a scoped SonarQube finding, and Docker tests the exact candidate commit. The morning report shows the outcomes and run evidence.

The current target is the team's public Chrono fork. The live Azure probe repaired three confirmed findings and each candidate passed all 769 Chrono tests. The patches were retained in local candidate clones for review.

## Local recovery drill

```sh
npm ci --ignore-scripts
npm run plug-test
npm run nightshift -- start --id local-demo
npm run nightshift -- status --id local-demo
```

Use Node.js 22.18 or newer. `plug-test` starts an isolated two-task test case, kills only its child during the second `fix`, and starts a fresh child with the same case ID. The private checkpoints and the repair outcome journal stay in the ignored `.nightshift/` directory, not in `runs/`.

For the M2 subprocess and recovery drills, see [local M2 reproduction and live prerequisites](docs/m2-local.md).

## Chrono shift rehearsal

With the pinned Chrono revision available in `../chrono` and `NIGHTSHIFT_TIRION` set to the absolute path of the installed `tirion`, run:

```sh
npm run nightshift -- shift --id chrono-rehearsal --chrono-local
npm run nightshift -- report --id chrono-rehearsal
```

This processes the three allowlisted S7773 findings serially, uses loopback replacement answers and checks each exact one-file diff. It stops after the third result; it does not call Azure, run Docker or publish. The shift shares one USD 2 budget ledger at `.nightshift/chrono-rehearsal/azure-budget.json`; local accounting is simulated. The separate `--chrono-azure` scoring mode uses a reviewed queue and the live adapter with the same per-shift budget; it requires the offline Docker build and tests for each candidate. See the [scoring runbook](docs/chrono-scoring.md) and [night supervisor guide](docs/night-run.md). Use a distinct shift ID for each mode.

For live Azure modes, export `NIGHTSHIFT_AZURE_SUBSCRIPTION` (subscription name or ID), `NIGHTSHIFT_AZURE_RESOURCE_GROUP`, and `NIGHTSHIFT_AZURE_RESOURCE_NAME` in your local shell. These settings are not needed for the loopback rehearsal. Sign in to Azure CLI separately; do not export an API key. The adapter retrieves it into memory only when needed. Keep real account settings out of version control.

For a live Azure probe that exits after the three findings instead of waiting for the end of the shift, use `npm run nightshift -- shift --id chrono-azure-probe --chrono-azure-probe`. This mode calls Azure and still requires Docker. Run `npm run nightshift -- report --id chrono-azure-probe` to see the repair commits, verified Docker outcomes, and the shared adapter ledger (settled cost and any open reservations).

- [First Tirion session](docs/tirion-kickoff.md)
- [Build plan](docs/bauplan.md)
- [Morning Call](docs/morning-call.md)
- [Run evidence](runs/README.md)
- [Submission checklist and demo](docs/submission.md)
- [Official rules](https://www.wemakedevs.org/hackathons/nightshift/rules)
- [Official tool resources](https://www.wemakedevs.org/hackathons/nightshift/resources)
