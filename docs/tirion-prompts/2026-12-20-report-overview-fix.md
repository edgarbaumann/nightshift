# Nightshift · Overview review fixes

You are Tirion. Same branch, same scope and rules as `docs/tirion-prompts/2026-12-20-report-overview.md`. A review of the rendered overview found three problems. Fix them test-first.

1. **Reuse after a restart is undercounted.** The first event after a restart is often itself a `reused` step, but the count starts after it, so a typical restart reads `later reused: 0`. Count `reused` events of the same task from the restart event onward, including the restart event itself, and label it `reused after restart: N`.
2. **"Needs a human" counts routine events.** In offline mode the backend maps `blocked-offline` to `blocked` for every task that completed normally, so counting events would report work that needs nobody. Count tasks instead: a task needs a human when its latest selected event has outcome `needs_human` or `blocked`. Keep `unknown` when the timeline is unknown.
3. **The current state of a task is hidden.** When the latest event of a task is not its last step event (for example a step-less `needs_human` after a failed test), append `now: <outcome label of the latest event>` to the task entry. Otherwise do not add it.

Keep HTML and Markdown identical in wording. Update the affected tests and add one parity case for each fix. Verify with typecheck, build, whole suite and test:coverage at 100 % line and branch coverage of `src/report/`. Report results.
