# M2: lokale Probe und Freigabegrenzen

```sh
npm run nightshift -- run-one --id local-m2
npm run nightshift -- start --id local-m2
npm run m2-drill
npm run m2-probe -- "$(command -v tirion)"
npm run nightshift -- run-one --id local-m2-slow --drill-slow
```

Für einen neuen Fall eine neue ID wählen. Die Probe braucht Node ≥22.18, `/bin/bash`, `/usr/bin/git` und `/usr/bin/python3`; die Prozessidentität ist für macOS und Linux implementiert. Die Shell-Hülle, der Omega `SubagentSupervisor`, private PID- und Ergebnisbelege, Checkpoint-Wiederaufnahme, ein lokaler Git-Commit und ein getrennter Prüfprozess laufen tatsächlich. In den Reparatur- und Prüfproben führt die Shell-Hülle **ausschließlich** das mitgelieferte Fixture-Programm aus. Es prüft Tirions Headless-Argumentvertrag und verarbeitet die Arbeitsanweisung über stdin; es ist nicht Tirion und macht keine Modellaufrufe. Der getrennte `m2-probe` startet die echte installierte Tirion-Binärdatei über dieselbe Omega-Prozesskette ausschließlich mit `--help`. Die installierte Hilfe beschreibt `--allow-network` als Zustimmung zu Netzwerkzugriffen, nicht als Sperre; das Offline-Profil übergibt deshalb kein `--allow-network=deny`. Für echte Arbeit sind geprüfte Einstellungen und eine separate Netzgrenze erforderlich. Der `test`-Schritt liest ausschließlich die feste Fixture-Datei der geprüften Revision aus einer separaten Kopie. Das ist kein Isolationsnachweis für fremde Installationen oder Tests.

Der Drill stoppt den selbst gestarteten Workflow-Prozess mit `SIGKILL`, nicht fremde Prozesse. Beim Neustart prüft der Adapter PID, Prozessgruppe, Benutzer und Startzeit, bevor er den zurückgebliebenen Fixture-Prozess beendet. Fehlt der eindeutige private Besitznachweis oder liegt eine unbestätigte Änderung vor, stoppt der Fall zur Prüfung. Die Prüfung nach einem Abbruch benutzt denselben Commit. Der Erfolg ist ausschließlich ein Fixture-Ergebnis unter `.nightshift/`; `publish` bleibt gesperrt.

Die lokale macOS-Probe lieferte je einen Reparatur-Commit: beim Abbruch im `fix` zwei Reparaturstarts und einen Prüfstart, beim Abbruch im `test` einen Reparaturstart und zwei Prüfstarts mit identischer Commit-SHA. Der langsame Fixture-Reparaturprozess meldete 121159 ms bei einem effektiven Omega-Timeout von 1020000 ms. Das ist keine Zeitmessung mit echtem Tirion.

## Vor dem ersten echten Durchlauf (separate Freigabe)

- Einen konkreten Befund und die freigegebene Zielkopie mit unveränderter Basis bestätigen. Paket, Diff-Regeln und Gegenprobe am echten Projekt prüfen; weder Fixtures noch repräsentative Testpfade gelten als echter Sonar-Befund.
- Das echte, eng begrenzte Tirion-Profil und einen technisch erzwungenen Kostendeckel freigeben. Produktivtransport und Ergebnis-/Verbrauchsvertrag anbinden und einschließlich Ergebnisverlust, Wiederholungsbudget und `fail-on-ask` nachweisen. Die >120-Sekunden-Messung mit echtem Tirion separat ausführen und Berechtigungsfehler der ersten fünf freigegebenen Aufrufe erfassen.
- Ziel-Installation, Baseline, Kandidatentests und Gegenprobe in einer nachweislich secret-, socket- und netzfreien Umgebung ausführen. Die lokale Fixture-Grenze dafür nicht wiederverwenden.
- Erst nach gesonderter Freigabe die echten GitHub- und SonarQube-Leseadapter anschließen: `project_pull_requests/list` an zwei PR-Revisionen kalibrieren. Erwarteten App-Herausgeber und exakten Kopf für den Check-Run-Ersatz verifizieren. Kein grünes Ergebnis von einer früheren Revision übernehmen.
- Schreiben bleibt gesperrt. Für einen später ausdrücklich freigegebenen Schreibtest Ziel und minimale Rechte, Duplikatabgleich und unveränderten Kopf prüfen. Kein Merge ohne wirksamen Schutz ohne Umgehung und Bindung an den geprüften vollständigen Kopf.
