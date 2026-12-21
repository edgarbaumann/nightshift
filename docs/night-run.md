# Running a night shift

From the repository root, start one supervisor per case ID:

```sh
scripts/night.sh --id night-42 --chrono-local
```

Omit the mode or choose one of `--chrono-local`, `--chrono-azure` and `--chrono-azure-probe`. If the shift exits nonzero or is killed, the supervisor reruns `npm run -s nightshift -- shift` with the same ID and mode. Each attempt runs in its own process group, which the supervisor cleans up before restarting, exiting or stopping on a signal. The shift keeps its original deadline and resumes at the first unfinished task. Exit 0 means the shift is closed. The deliberate stop-and-restart drill is separate.

- `NIGHTSHIFT_RESTART_DELAY`: whole seconds to wait between attempts (default `30`).
- `NIGHTSHIFT_MAX_RESTARTS`: retries after the initial attempt (default `20`). If the last attempt fails, the supervisor exits 1.
- `NIGHTSHIFT_STOP_GRACE`: whole seconds to allow remaining processes to exit after SIGTERM before sending SIGKILL (default `10`, `0` for immediate escalation).
- `NIGHTSHIFT_NIGHT_COMMAND`: **tests only**. Replaces `npm run -s nightshift --` with a space-separated command prefix. Leave it unset for real runs.

The supervisor itself is not restarted. If the terminal closes, it is stopped too, so start it in `tmux` or `screen`, or detach it with `nohup scripts/night.sh --id night-42 --chrono-local &`. Keep the machine awake and on power for the whole shift.

Supervisor events go to stdout and `.nightshift/night-42/night.log` in UTC. To stop without restarting, press Ctrl-C or send SIGTERM to the supervisor:

```sh
kill -TERM "$(cat .nightshift/night-42/night.lock/pid)"
```

After the shift closes, export the evidence, check it and render the morning report:

```sh
npm run -s nightshift -- export --id night-42
node --import tsx scripts/check-run.ts runs/night-42
node --import tsx scripts/morning-report.ts runs/night-42
node --import tsx scripts/morning-report-md.ts runs/night-42 > runs/night-42/morning-report.md
```
