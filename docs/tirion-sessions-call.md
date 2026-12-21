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
| | | P1 | gpt-6.3-astra | [Ask with evidence](tirion-prompts/2026-12-21-call-p1.md) | | |
| | | P2 | gpt-6.3-astra | [Omega agent and evidence search](tirion-prompts/2026-12-21-call-p2.md) | | |
| | | P3 | gpt-6.3-astra | [Briefing, page, voice turn and local server](tirion-prompts/2026-12-21-call-p3.md) | | |
| | | P4 | gpt-6.3-astra | [The report fact-checks itself](tirion-prompts/2026-12-21-call-p4.md) | | |

## Review checklist after each session

- Read the diff. Only `src/call/**`, `scripts/morning-call.ts` and new `test/call-*.test.ts` files may change; the acceptance tests must be unchanged (`git diff --stat -- test/call-answer.test.ts test/call-agent.test.ts test/call-voice.test.ts test/call-crosscheck.test.ts test/call-fixtures.ts` is empty).
- `npm run typecheck`, `npm run build`, whole suite `npm test`, coverage of `src/call/`, `npm run check:secrets`.
- Facts only come from tool results, never from model text. Every value from the evidence is escaped on the page.
- The result file records every approval (`allow-and-record`). No command may have run outside the shell sandbox (`require_escalated`).
- Record the session ID, duration, tool calls, result and cost in the table above, then add a short review section below.
