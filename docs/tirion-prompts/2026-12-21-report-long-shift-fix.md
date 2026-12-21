Follow-up from Claude Code after rendering the report in a browser. Work test-first, same scope and rules as before.

1. Numbering bug in HTML: the quiet separator is an <li> inside the timeline <ol>, so it consumes a list number. In the rendered page, event E25 is item 25, then the separator, then E26 shows as item 27. Fix: give every event <li> an explicit value attribute equal to its 1-based event position (value="26" for the 26th event), so separators never shift the numbering in any browser. Keep the separator an <li class="quiet"> without value, id or anchor. Test: with one separator, the item after it has value equal to its event position and the HTML contains no value that skips a number.
2. Restart duplicate: a restart entry now reads "Process restart · ID: E10; Started; ...; attempt a1; Process restarted". When the entry starts with "Process restart ·", drop the trailing "Process restarted" detail in both HTML and Markdown. Keep it nowhere else changed. Update or add tests.
3. Correction to my earlier spec: you were right, the 450-minute example has two quiet stretches but only one separator. Keep that.

Verify again with npm run typecheck, npm run build, npm test, npm run check:secrets and 100 % line and branch coverage of src/report/. Report results briefly.
