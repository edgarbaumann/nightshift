# Submission checklist

**Deadline: Wednesday, 23 December 2026 at 19:29 Vienna time (23:59 IST).**

- [ ] Every team member has registered individually on [WeMakeDevs](https://www.wemakedevs.org/hackathons/nightshift). The team has at most four members, and each person is on one team.
- [x] Public GitHub repository created during the event with an MIT license.
- [ ] README explains how to reproduce the actual workflow. Check that the repository and evidence contain no secrets or employer code/data.
- [ ] Build and agent development during the event with Tirion. Agents run on Omega.
- [ ] SonarQube Cloud project link with the event quality gate passing on main.
- [ ] Real unattended run lasting at least six hours. Save the log under `runs/` with timestamps, task IDs and outcomes. Remove credentials and private data before publishing.
- [ ] Pull-the-plug test: stop the process mid-task and restart it. Show durable recovery and that completed work does not repeat.
- [ ] Demo video no longer than three minutes showing Tirion, the live Omega agents and restart recovery.
- [ ] Submit the repo, gate, log and video evidence via the event project page and complete the feedback form.
- [ ] Optional: star [Omega](https://github.com/future-agi/omega) for the draw. For the social prize, publish on both X and LinkedIn and add the links before the deadline.

## Repository evidence

- [Frontend Tirion sessions](tirion-sessions.md), [backend Tirion sessions](tirion-sessions-backend.md) and [recorded prompts](tirion-prompts/).
- [Qualifying export](../runs/chrono-scoring/): 7 h 30 min on `f85eb79`, 46 of 48 local repairs tested and accepted, two failed, no pushes and no repair gate run. The run had zero restarts.
- [Recovery drills](../README.md#recovery-and-the-plug-test): `npm run plug-test` for the fixture and `npm run plug-test:tirion` for real Tirion with a local replacement model. The latter demonstrates the later `a2` recovery, not an event from the qualifying night.
- [Morning Call](morning-call.md) reads this export without changing it. Demo video: **TBD**.

## Demo timing

| Time | Show |
| --- | --- |
| 0:00–0:25 | Routine maintenance job and the browser workspace |
| 0:25–1:05 | Real Tirion activity, Omega role handoff and a saved checkpoint |
| 1:05–1:45 | Interrupt the process, restart it and show the same task continuing |
| 1:45–2:20 | Test results, SonarQube gate and the six-hour log with actual timestamps |
| 2:20–2:55 | Two-person diff review, a voice question, and the testnet receipt if integrated |

Scoring weights are 25 for Tirion/SonarQube, 25 for Omega, 20 for integration, 20 for practical usefulness and 10 for the video. Integration breaks ties. The announced cash awards are $1,500 for best use of both tools and $1,000 each for best use of Tirion and best use of Omega. See the [official event page](https://www.wemakedevs.org/hackathons/nightshift) for prize and judging details.
