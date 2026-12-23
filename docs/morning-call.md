# Morning Call

> Status 2026-12-23: built by Tirion in steps P1 to P15 ([log](tirion-sessions-call.md)); P1 to P14 are on main (PR #18, #20, #29), P15 is in the pull request from `feat/morning-call-crosscheck`. On the qualifying night `runs/chrono-scoring` all nine suggested questions are answered from the evidence, the cross-check names the two contradictions in the report agent's next-step text, and the Omega eval passes 12 of 12 cases.

Morning Call lets you **ask the night shift what happened** – typed or spoken – and get a short answer that **names its evidence**: an event ID from `runs/<shift_id>/events.jsonl` or a field of `summary.json`. If the evidence does not answer the question, Morning Call says so instead of guessing. It also reads a 30-second voice note of the night, starting with what went wrong.

It is a read-only add-on to the [morning report](morning-report.md). It never touches the shift, the checkpoints or the quality gate, and it runs without keys, accounts or paid calls.

## Use it

```sh
run=runs/<shift_id>
node --import tsx scripts/morning-call.ts ask   "$run" "What happened at the restart?"   # P1
node --import tsx scripts/morning-call.ts agent "$run" "Did the quality gate pass?"      # P2, through Omega
node --import tsx scripts/morning-call.ts brief "$run"                                  # P3, the voice note as text
node --import tsx scripts/morning-call.ts serve "$run"                                  # P3, page with voice on 127.0.0.1
node --import tsx scripts/morning-call.ts ask   "$run" "Does the report match the log?" # P4, the report fact-checks itself
node --import tsx scripts/morning-call.ts eval  "$run"                                  # P8, twelve offline Omega checks
node --import tsx scripts/morning-call.ts faq   "$run"                                  # P10, all nine answers and the eval
```

`faq` prints every suggested question in page order, each answer and its sources, then the Omega eval result. The last question, **Who did what?**, uses the event log to show Tirion’s fixes, verification decisions, how Omega continued after restarts or reused work, and the latest SonarQube gate for each task.

`eval` asks twelve questions against the selected run. A passing run prints `Omega eval: 12 of 12 cases passed.` Otherwise it lists the failed cases and each judge’s reason, then exits with status 1.

The page shows the Omega eval result under the English briefing, loaded from `GET /eval`. The briefing leads with the computed repair outcome and distinguishes local acceptance from a SonarQube gate run. Known failures use task numbers; full IDs stay in the evidence. Repeated gate outcomes are grouped, and **Show all sources** reveals references beyond the first five. The qualifying run's saved German agent text is quoted only in the answer to **What should I do next?**; actual failure reasons are in `summary.failures`.

Example answer (test data):

```text
Process restart at step 3 of 7 · test of task-1 (E5): Omega run omega-1 continued as omega-2. 1 completed step was reused, not repeated (E6). Restarts recorded: 1.
Sources: E5, E6, summary.restarts
```

Questions it understands: overview, changes, failures, restart, quality gate, cost, next action, report consistency, repeated work ("Was any work repeated?"), the night’s story ("Walk me through the night"), individual events ("What is E9?"), individual tasks ("What happened to task 2?"), blind spots ("What don't you know?"), roles ("Who did what?"), quiet stretches ("When was it quiet?") and urgency ("Should you have woken me?"), in English and a few German words. The wake rule is: "I only wake you when a step needs a person, the process restarts three times or more, or the budget runs out." On the page, click an event ID under an answer to see what happened at that event. For questions like "Why did the quality gate pass?", it corrects a false premise about gates, merges, failures or restarts and cites the evidence. For other questions, the agent searches the evidence and can answer with "No direct answer. Closest evidence: …".

## The report fact-checks itself

Ask "Does the report match the log?" and Morning Call recomputes the numbers of `summary.json` from `events.jsonl`: restarts, patches, attempts, the funnel proposed ≥ verified ≥ merged ≥ confirmed fixed, the duration, every event the summary names, and duplicate event IDs. It leads with every mismatch; a value that is unknown is reported as not checked, never as a match. It also checks the next-step text for a claim that no reason was given and for amounts of money the summary does not record.

```text
1 mismatch between the summary and the event log. Attempts: summary.attempts is 2, but the event log shows 1 task start. 6 other checks passed.
```

## Why you can trust an answer

- **The program finds the facts, the model only talks.** Every fact comes from code that reads the sanitized run files (`src/call/answer.ts` and `src/call/crosscheck.ts`). The Omega agent can only pick a tool; its own text never replaces a tool result (tested with a model that claims "Everything passed and was merged!").
- **Unknown is unknown.** A missing value reads "unknown", never 0. "No failures recorded" and "the evidence does not say whether anything failed" are different answers.
- Morning Call reports a task that started but never finished even when the export records no failure.
- **It says what the evidence does not record.** Morning Call lists empty fields, unreadable log lines and unknown results, citing the field, file or event it checked.
- **A drill is never a night.** Every answer from a drill starts with "Drill (test run)".
- **Blocked is not passed.** A quality gate that did not run is reported as "not run, blocked".
- **Questions are redacted before the model sees them.** Omega’s input guardrails mask detected credentials and personal data such as email addresses. The router reads the redacted question, and the trace records `guardrail.redacted` when a check masks a match.
- **Evidence is data.** Text inside the run files cannot change what Morning Call does.

## How it uses Omega

| Omega 1.5.0 feature | Where |
| --- | --- |
| `agent()` with `secretsCheck` and `piiCheck` input guardrails in redaction mode | `src/call/agent.ts` |
| `runAgent` with tools, one per topic plus `search_evidence` and `cross_check` | `src/call/agent.ts` |
| `createOmega().evaluate` with a twelve-case suite. Judges check the exact tool sequence, tool success, at most two model turns, sources and drill labels. Specific cases also check premise correction, redaction, prompt injection and refusal to guess. | `src/call/evals.ts` |
| Memory ingestion and search without a model (`ingestMemoryDocument`, `InMemoryMemoryStore`) | `src/call/search.ts` |
| Voice turn with a custom speech provider and a latency budget (`runOmegaVoiceTurn`) | `src/call/voice.ts` |
| Trace of every run (`InMemoryTraceSink`: `tool.started`, `tool.finished`, …) | returned with each agent answer |

Offline, a stateless `functionModel` picks the tool from the redacted question, so the jury can run everything from a fresh checkout without keys.

## Security and privacy

- The server listens on `127.0.0.1` only and rejects foreign `Host` headers (DNS rebinding).
- Strict content security policy, no inline script, every value escaped, `nosniff` and `no-store` on every response.
- `POST /ask` needs JSON, at most 4096 bytes and a question of at most 500 characters.
- Speech recognition and speech output run in the browser. Depending on the browser, recognition may use the browser vendor's online service; typing works without it.

## Limits

- Morning Call answers from the exported evidence only. If the exporter leaves a field `null`, the answer says "unknown".
- The keyword router checks for report consistency questions before the seven topics. For other questions, the agent offers the closest evidence, not an interpretation.
- No live model is required or used by default.

## Demo (10–15 s in the team video, report part)

1. `serve` on the real night run, press **Play briefing**: the voice note starts with what went wrong.
2. Press **Speak** and ask "What happened at the restart?": the answer names the event of the restart and the reused step.
3. Ask "Did the quality gate pass?": the answer shows the SonarQube link of the checked task, or says the gate did not run.
4. Press **Does the report match the log?**: the report checks its own numbers against the log.
5. With `run` set to the real night’s run directory, run `node --import tsx scripts/morning-call.ts faq "$run"`. Show the event IDs under **Who did what?** and the Omega eval result below it.
