# Tirion sessions (Morning Call)

Every Tirion session for Morning Call (issue #4, `src/call/`) is listed here, following competition rule R2: Tirion writes the product code. The frontend sessions are in [tirion-sessions.md](tirion-sessions.md).

## Who did what

| Claude Code (planning and review) | Tirion (product code) |
| --- | --- |
| Research, plan ([bauplan-morning-call.md](bauplan-morning-call.md)), interfaces | `src/call/**`, `scripts/morning-call.ts` |
| Acceptance tests written before the code: `test/call-answer.test.ts`, `test/call-agent.test.ts`, `test/call-voice.test.ts`, `test/call-crosscheck.test.ts`, `test/call-real-export.test.ts` (a real export from a local rehearsal on macOS in `test/fixtures/call-e2e-drill-macos/`), fixtures in `test/call-fixtures.ts` | Implementation until those tests pass, plus any extra tests in new `test/call-*.test.ts` files |
| Tirion prompts in [tirion-prompts/](tirion-prompts/) (`2026-12-21-call-*.md`) | Fixes for review findings |
| Review, typecheck, full test suite, coverage, secret check, this log | |

Before the first session, the acceptance tests were checked for consistency against a throwaway reference outside the repository. That reference was deleted and was never shown to Tirion.

## Setup

Tirion 0.5.0.983 on macOS (Apple silicon), provider `openai_codex` (ChatGPT subscription, private account), model `gpt-6.3-astra`, reasoning effort `high`, session cost cap $1.00 (`limits.session_cost_cap_usd`). Headless flags as in the team setup: `--mode build --access workspace --shell-sandbox required --no-subagents --no-memory-auto-save --prompt-permission-mode allow-and-record --max-model-requests 30 --timeout 900`. Trace upload to the Tirion maintainers is off. A dry run against a local stand-in model (no quota, offline from any provider) confirmed beforehand that Vitest, the typecheck, writes to `runs/` and `.nightshift/`, temporary directories and a server on 127.0.0.1 all work inside the macOS shell sandbox. Raw logs and result files stay local under `.nightshift/tirion/` (gitignored).

## Sessions

| Date (UTC) | Session | Step | Model | Task | Result | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-21 | `sess_826c93120e4d33e3` | P1 | gpt-6.3-astra | [Ask with evidence](tirion-prompts/2026-12-21-call-p1.md) | Success in 3 min 13 s, 19 tool calls (2 failed, see review). 71/71 P1 acceptance tests, 100 % lines and 89.6 % branches of `src/call/`, one extra test file by Tirion. Tirion reported `incomplete` because the prompt's filtered typecheck ends in `grep`, which exits 1 when it finds nothing | $0.67 at list price, covered by the ChatGPT Plus subscription |
| 2026-12-21 | `sess_e21ec06b99a4c008` | P2 | gpt-6.3-astra | [Omega agent and evidence search](tirion-prompts/2026-12-21-call-p2.md) | Success in 2 min 11 s, 13 tool calls, 0 failed. `search.ts` (Omega memory search), `agent.ts` (Omega agent with one tool per topic plus `search_evidence`), `agent` CLI command; 88 tests in the P1/P2 files, 100 % lines and 88.7 % branches of `src/call/` | $0.50 at list price, covered by the ChatGPT Plus subscription |
| | | P3 | gpt-6.3-astra | [Briefing, page, voice turn and local server](tirion-prompts/2026-12-21-call-p3.md) | | |
| | | P4 | gpt-6.3-astra | [The report fact-checks itself](tirion-prompts/2026-12-21-call-p4.md) | | |

## Review checklist after each session

- Read the diff. Only `src/call/**`, `scripts/morning-call.ts` and new `test/call-*.test.ts` files may change; the acceptance tests must be unchanged (`git diff --stat -- test/call-answer.test.ts test/call-agent.test.ts test/call-voice.test.ts test/call-crosscheck.test.ts test/call-fixtures.ts` is empty).
- `npm run typecheck`, `npm run build`, whole suite `npm test`, coverage of `src/call/`, `npm run check:secrets`.
- Facts only come from tool results, never from model text. Every value from the evidence is escaped on the page.
- The result file records every approval (`allow-and-record`). No command may have run outside the shell sandbox (`require_escalated`).
- Record the session ID, duration, tool calls, result and cost in the table above, then add a short review section below.

## Review of P1 (`sess_826c93120e4d33e3`)

- Claude Code read the diff: `src/call/` (`evidence.ts`, `facts.ts`, `answer.ts`, `cli.ts`, `index.ts`), `scripts/morning-call.ts` and Tirion's own `test/call-partial.test.ts`. Shared rules live in `facts.ts` as asked (patch rule, failing items, latest gate per task, drill prefix); every answer carries its sources; null reads `unknown`.
- Checked afterwards: only allowed paths changed, acceptance tests unchanged, typecheck clean outside the P2–P4 test files, build passed, suite without the P2–P4 files 357/357, `npm run check:secrets` clean, no permission was auto-approved and the sandbox was not degraded.
- The two failed tool calls were the prompt's filtered typecheck: `grep` exits 1 when it finds no error, which Tirion read as a failure, then the unfiltered typecheck, which fails by design on the P2–P4 test files. The P2–P4 prompts now print a count that must be 0.
- A local `eslint-plugin-unicorn` run flags three single-parameter callbacks passed directly to `filter`/`map` (`isPatch`, `restart`, `gateLine`). SonarCloud's S7727 only flagged the two-parameter `renderEvent(event, index)` on `main`, not the one-parameter `prose`, so these three are not expected to count; the P2–P4 prompts now forbid passing multi-parameter functions directly.

## Review of P2 (`sess_e21ec06b99a4c008`)

- Claude Code read the diff: `search.ts` ingests one document per event, failure and next action with a unique id, searches the Omega memory store without a model and maps hits back through the index in `sourceUri`. `agent.ts` runs an Omega agent with the topic tools and `search_evidence`; the facts come from the last successful tool result, model text only goes to `modelText`.
- Checked afterwards: only allowed paths changed, acceptance tests unchanged, typecheck clean outside the P3/P4 test files, build passed, suite without the P3/P4 files 374/374, `npm run check:secrets` clean, no auto-approved permission, sandbox not degraded.
- Local SonarJS run: two new findings, both code smells on SonarCloud (checked with `api/rules/search`): `function-return-type` (S3800) on `readInput` in `cli.ts` and `no-misleading-array-reverse` (S4043, CODE_SMELL, MAJOR) on `hits.sort(...)` in `search.ts`. Neither affects the reliability or security rating; left as they are.
