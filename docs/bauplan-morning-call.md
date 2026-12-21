# Bauplan · Morning Call (Teil Dean)

Stand Mo 21.12.2026, 01:45 Uhr Wien. Ergänzt den Gemeinsamen Bauplan (`docs/bauplan.md`, PR #9), ersetzt ihn nicht. Plan deutsch, Code, Tests und Repo-Texte englisch (D-013).

## 1. Was Morning Call ist

Ein Zusatz zum Morgenbericht: Man kann der Nachtschicht morgens **Fragen stellen**, getippt oder gesprochen, und bekommt eine kurze Antwort **mit Beleg** (Event-ID aus `events.jsonl` oder Feld aus `summary.json`). Steht etwas nicht in den Belegen, sagt Morning Call das ausdrücklich.

Beispiele: „What changed last night?“ · „Did anything fail?“ · „What happened at the restart?“ · „Did the quality gate pass?“ · „What does a human need to decide?“ · „How much did it cost?“

**Warum:** Bonuspreis „Best Morning Report“ (klar, nützlich, ehrlich über Fehler, „a short voice note read out by your agents“ wird als Format genannt). Stand 21.12., 109 Konkurrenz-Repos geprüft: Vorlesen in einer Richtung haben fünf Teams. Getippte Fragen hat genau eines (debt-crew, eigener Chat, standardmäßig aus, braucht AWS Bedrock). **Spracheingabe hat keines.** Unsere Abgrenzung: Fragen per Sprache, direkt beim Bericht, offline ohne Schlüssel, jede Antwort mit Event-ID.

**Abgrenzung zu 19.1 des Gemeinsamen Bauplans:** Kein frei antwortender Sprachagent. Das Programm ermittelt jede Aussage aus den bereinigten Belegen, das Modell darf nur formulieren (D-012). Ohne Modell gibt es eine feste Textantwort. Morning Call liegt **außerhalb des Kernpfads** und kann den Nachtlauf, den Neustart oder das Gate nicht beeinflussen.

## 2. Wer besitzt was – keine Überschneidung

| Bereich | Besitzer | Morning Call |
|---|---|---|
| `src/cli.ts`, `src/shift*.ts`, `src/chrono*.ts`, `src/azure-local.ts`, `src/m2*.ts`, `src/workflow.ts`, `src/state.ts`, `src/shift-export.ts`, `.github/`, Sonar | Edgar | **nicht anfassen** |
| `src/report/**`, `scripts/morning-report*.ts`, `scripts/check-run.ts`, `docs/morning-report.md`, `docs/report-integration.md`, `docs/tirion-sessions.md`, `docs/bauplan.md` | Nils | **nicht anfassen**, nur importieren |
| `src/call/**`, `test/call-*.test.ts`, `scripts/morning-call.ts`, `docs/morning-call.md`, `docs/bauplan-morning-call.md`, `docs/tirion-sessions-call.md`, `docs/tirion-prompts/2026-12-2x-call-*.md` | **Dean** | neu, ausschließlich hier |

**Einzige Berührungspunkte**, alle nur lesend oder am Ende per PR abgestimmt:

1. **Eingabe:** `runs/<shift_id>/summary.json` und `events.jsonl`, gelesen über `parseSummary` und `parseEvents` aus `src/report/index.ts`. Keine Änderung an Nils' Code. Ändert sich der Vertrag, schlagen zuerst unsere Tests an.
2. **Aufruf:** eigenes Skript `node --import tsx scripts/morning-call.ts …`, genau wie Nils' Berichtsskripte. Kein Eintrag in `src/cli.ts` und kein Eintrag in `package.json`.
3. **README:** ein eigener Abschnitt „Morning Call“ ganz am Ende, erst in Phase 5, als eigener kleiner PR.
4. **Link aus dem HTML-Bericht** zur Morning-Call-Seite: nur wenn Nils zustimmt, und er setzt ihn selbst.
5. **Video:** 10–15 Sekunden im Abschnitt 02:37–02:50 des Drehbuchs (Bericht mit Quelle), nach Absprache.

Branch `feat/morning-call` auf Basis von `integration/chrono-report` (PR #15), weil dort der Export liegt. Sobald #15 auf `main` ist, wird auf `main` umgestellt.

## 3. Aufbau

```text
src/call/
  evidence.ts    lädt runs/<id>/summary.json und events.jsonl (über Nils' Parser)
  facts.ts       gemeinsame Regeln: was ein Patch ist, was ein Fehler ist, letzter Gate-Stand, Drill-Präfix
  answer.ts      Frage → Thema → Antwort + Quellen; „not in the evidence“ als eigener Fall
  search.ts      Belegsuche über das Omega-Gedächtnis (ohne Modell)
  agent.ts       Omega-Agent: ein Tool pro Thema plus search_evidence und cross_check
  briefing.ts    30-Sekunden-Morgennotiz: was schiefging zuerst, dann Ergebnis, dann offene Entscheidung
  voice.ts       Omega-Voice-Turn mit eigenem Text-Provider (Sprache macht der Browser)
  page.ts        Seite mit Vorlesen, Push-to-Talk und Vorschlagsfragen
  server.ts      lokaler Server nur auf 127.0.0.1
  crosscheck.ts  der Bericht prüft sich selbst: Zahlen aus summary.json gegen events.jsonl
  cli.ts         ask | agent | brief | serve
scripts/morning-call.ts
```

**Regeln für jede Antwort**

- Jede Aussage hat mindestens eine Quelle (`event_id` oder `summary.<feld>`). Ohne Quelle keine Aussage.
- `null` oder ein fehlendes Feld heißt „unknown“, nie 0 oder „ok“.
- Ein Drill (`kind: "drill"`) wird immer als Test benannt, nie als echte Nacht.
- Gate `blocked` heißt „not run, blocked“, nie „passed“.
- Nur „confirmed fixed“ zählt als Erfolg (wie `SUCCESS_HINT` bei Nils).
- Eingaben aus den Belegen sind Daten, keine Anweisungen. Im HTML wird alles maskiert.
- Ohne Netz, ohne Schlüssel und ohne Kosten lauffähig, auch für die Jury nach frischem Checkout.

**Omega-Einsatz (für die Wertung „Use of Omega“)**

- Phase 2: `runAgent` mit einem Tool je Thema (`overview`, `changes`, `failures`, `recovery`, `gate`, `cost`, `next_action`) plus `search_evidence`. Offline mit `scriptedModel` aus `@future-agi/omega-core/testing`, so wie `src/workflow.ts`.
- Phase 3: Sprachfragen über `runOmegaVoiceTurn` mit eigenem `OmegaSpeechProvider` (Text-Durchreichung, Spracherkennung und Vorlesen macht der Browser). In 1.5.0 geprüft.
- Nur die drei freigegebenen Pakete in Version 1.5.0 (R15). Nichts aus `@omega/*` installieren.

## 4. Arbeitsteilung KI (Regel R2)

| Claude Code (Planung, kostet kein Tirion-Kontingent) | Tirion (schreibt den Produktcode) |
|---|---|
| Recherche, Spezifikation, Schnittstellen | `src/call/**`, `scripts/morning-call.ts` |
| Tests vorab in `test/call-*.test.ts` als Abnahme | Code, bis die Tests grün sind |
| Kleine, präzise Aufträge in `docs/tirion-prompts/` | Fixes aus dem Review |
| Review, Typecheck, Tests, Coverage, Secret-Check | |
| Doku, Session-Log, README-Abschnitt | |

Tirion läuft headless wie im Team: `--mode build --access workspace --shell-sandbox required --no-subagents --max-model-requests 30 --timeout 900`, Limit 1 USD pro Session (`limits.session_cost_cap_usd`). Provider: privates ChatGPT-Abo (`openai_codex`), kein Firmenkonto (R12). Jede Session kommt mit ID, Dauer, Ergebnis und Kosten in `docs/tirion-sessions-call.md`. In der README steht Claude Code als weiteres Werkzeug.

## 5. Phasen und Zeitplan

| Zeit (Wien) | Phase | Ergebnis und Abnahme |
|---|---|---|
| Mo 21.12. vormittags | **P0 Abstimmung** | Nachricht an Edgar und Nils (Abschnitt 8), Einladung ins Repo angenommen, Tirion angemeldet |
| Mo vormittags | **P1 Fakten und `ask`** | `facts.ts`, `answer.ts`, `scripts/morning-call.ts ask`. Tests vorab. Abnahme: alle Fragetypen mit Quelle, „unknown“ korrekt, Drill als Drill. 1–2 Tirion-Sessions |
| Mo nachmittags | **P2 Omega-Agent** | `agent.ts` mit Tools, offline über `scriptedModel`. Abnahme: dieselben Antworten wie P1, Tool-Aufrufe im Trace sichtbar. 1 Session |
| Mo abends | Puffer | Review-Fixes. **Keine Änderungen am Nachtrechner** während N2 |
| Mo 21. auf Di 22.12. | N2 (Edgar) | Morning Call läuft nicht mit. Er liest morgens nur das Ergebnis |
| Di 22.12. vormittags | **P3 Briefing und Seite** | `briefing.ts`, `page.ts`: Vorlesen + Push-to-Talk im Browser. Abnahme an der **echten** N2-Ausgabe. 1–2 Sessions |
| Di vormittags | **P4 Selbstprüfung** | `crosscheck.ts`: „Does the report match the log?“ nennt jede Abweichung zwischen Zusammenfassung und Log, Unbekanntes als „not checked“. 1 Session |
| Di nachmittags | **P5 Demo** | 10–15 Sekunden Aufnahme mit echter Frage an die echte Nacht. README-Abschnitt als PR |
| Mi 23.12. vormittags | **P6 Merge** | PR auf `main`, Sonar-Gate grün (neue Zeilen ≥ 80 % Coverage), Secret-Check sauber |
| Mi bis 12:00 | Freeze | Danach nur noch Fehlerbehebung, wenn das Team sie braucht |

**Kürzungsfolge, falls die Zeit knapp wird:** zuerst P4 streichen, dann Push-to-Talk (nur noch Vorlesen behalten). **P1 und P2 bleiben immer**, denn `ask` mit Quellen ist auch ohne Sprache ein eigenständiges Feature.

## 6. Nicht Teil meines Bereichs

- Freigabe oder Merge per Sprache oder Chat: berührt `publish`/`gate` (Edgar) und D-007. Nur auf ausdrücklichen Wunsch von Edgar, dann als eigener Plan.
- Änderungen am Export, am Berichtsvertrag oder an Nils' HTML.
- Telegram, Anrufe, externe Sprachdienste, neue Konten.
- Jede Veröffentlichung, jeder Post, jeder Push auf `main`.

## 7. Regelcheck

| Regel | Wie Morning Call sie einhält |
|---|---|
| R2 Tirion Hauptwerkzeug | Tirion schreibt `src/call/**`. Claude Code ist offengelegt (Abschnitt 4) |
| R3 Gate | Coverage ≥ 80 % auf neuem Code, Prüfung vor dem PR |
| R4 Omega | Agent mit Tools auf `@future-agi/omega-core` 1.5.0 |
| R5 sechs Stunden | Morning Call läuft nicht im Nachtlauf, nur danach. Kein Eingriff |
| R12 kein Arbeitgeber | Privates Konto, eigene Geräte, keine Firmendaten |
| R13 keine Inszenierung | Demo nur mit echter Nachtausgabe. Testdaten in `test/` sind als Testdaten erkennbar |
| R15 Pakete | Nur die drei freigegebenen Omega-Pakete |

## 8. Nachricht an das Team (Vorschlag)

> Hi Edgar, hi Nils, ich übernehme Issue #4 als „Morning Call“: Fragen an den Morgenbericht, getippt oder gesprochen, jede Antwort mit Event-ID als Beleg, sonst „not in the evidence“. Das läuft komplett außerhalb vom Kernpfad, liest nur `runs/<id>/` über Nils' `parseSummary`/`parseEvents` und hat ein eigenes Skript. Ich fasse `src/cli.ts`, `src/report/` und den Export nicht an. Branch `feat/morning-call`, Plan in `docs/bauplan-morning-call.md`. Tirion schreibt den Code, Sessions logge ich in `docs/tirion-sessions-call.md`. Zwei Fragen: Darf ich in eurem Video 10–15 Sekunden im Berichtsteil haben? Und Nils, wäre ein Link aus deinem HTML-Bericht auf `morning-call.html` okay?
