# Build plan

## One demo scenario

A testnet payment dashboard has a flaky confirmation-status test because it depends on wall-clock timing. A maintenance job queues the failure. The overnight agents reproduce it using a synthetic fixture, replace the timing dependency with deterministic test data, and surface the patch, CI results and a morning report. Two team members review the same diff in the browser. One asks the voice agent what happened during the restart, then approves the proposal. If the optional chain feature is ready, a wallet submits a digest of the approved report to a testnet.

## GitHub backlog

| Workstream | First issue | Acceptance |
| --- | --- | --- |
| Repo and SonarQube | Initialize an OSS repo during the event and connect SonarQube Cloud | README has real setup commands, LICENSE is present, and the event quality gate passes on main |
| Omega | Coordinate queue, persistent task state and restart | Stable task IDs, persisted checkpoints and an observable interrupted run that resumes without repeating completed steps |
| Gorkbot and Tirion | Add scoped diagnosis and a Tirion patch worker for a synthetic test failure | A known input produces a reviewed patch and records actual test and SonarQube results |
| Browser collaboration | Build the shared queue, diff and approval view | Two sessions see the same item and approval state, with conflict-safe writes |
| Voice | Explain a run using its recorded evidence | The agent can identify a changed file, test result and restart checkpoint from the report |
| Crypto | Add a testnet proof of the approved report | Publish only a digest, with explicit wallet approval and a transaction link |
| Submission | Capture a real six-hour run and a restart demo | The repository log, short video, SonarQube link and feedback form are ready before the deadline |

## Order of work

1. The public GitHub repository and MIT license are in place. Add your team through repository settings, then import the repo into SonarQube Cloud.
2. Begin the implementation in [Tirion](https://www.tirioncode.com/). Import the public repository into [SonarQube Cloud](https://docs.sonarsource.com/sonarqube-cloud/getting-started/github/). Follow the event's quality gate and keep tokens in the platform's secret store.
3. Create and run the [Omega](https://github.com/future-agi/omega) project with Node.js 22.18 or later. Consult cookbook examples 39 and 52 for durable recovery and supervising the Tirion worker. Start with one synthetic maintenance task and two roles, then add a separate verifier if needed.
4. Save the outcome of each stage under a stable task ID. Record the base commit, patch commit, verification result and report link. On restart, recover the unfinished stage and check for already completed side effects before retrying.
5. Connect Gorkbot to Grok for the diagnosis step using limited task inputs. Put shared diff, review and voice on top of the run data. Add the testnet receipt once the core demonstration works.
6. Reserve a real overnight run by the night of 21–22 December Vienna time to leave time for a rerun, the quality gate, editing and submission.

## Tool links

- [Event resources and installation instructions](https://www.wemakedevs.org/hackathons/nightshift/resources)
- [Gorkbot upstream](https://github.com/VelariumAI/gorkbot)
- [Omega example 39, crash recovery](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow)
- [Omega example 52, coding agent worker](https://github.com/future-agi/omega/tree/main/examples/cookbook/52-supervise-cli-subagents)
- [WeMakeDevs Discord](https://discord.gg/wemakedevs)
