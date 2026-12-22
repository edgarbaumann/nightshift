import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LocalAzureAdapter } from './azure-local.js';
import { shiftTasks, readShift } from './shift.js';
import { caseDir, itemDir, outcome } from './state.js';

export function morningReport(id: string): string {
  const shift = readShift(id);
  if (!shift) throw Error('Shift has no saved events');
  const { events, deadline } = shift;
  const first = events[0];
  const last = events.at(-1)!;
  const closed = last.kind === 'closed';
  const iso = (ms: number) => new Date(ms).toISOString();
  const azureProbe = shift.plan?.mode === 'chrono-azure-probe';
  const scoring = shift.plan?.mode === 'chrono-azure' && shift.plan.lateFrom !== undefined;
  const azureDetails = azureProbe || scoring;
  const dir = caseDir(id);
  const budgetPath = join(dir, 'azure-budget.json');
  const budget = azureDetails && existsSync(budgetPath) ? new LocalAzureAdapter(budgetPath).snapshot() : undefined;
  const usd = (cents: number) => `${(cents / 100).toFixed(2)} USD`;
  const rows = shiftTasks(shift.plan).map((task, index) => {
    const label = shift.plan ? `${task} · \`${shift.plan.tasks[index].file}\`` : task;
    const completed = events.findIndex(e => e.kind === 'task-completed' && e.task === task);
    const started = events.findIndex(e => e.kind === 'task-started' && e.task === task);
    const failed = events.findIndex(e => e.kind === 'task-failed' && e.task === task);
    const failure = failed >= 0 ? `Fehlgeschlagen${events[failed].reason ? `: ${events[failed].reason}` : ''}` : undefined;
    if (azureDetails) {
      const item = itemDir(dir, task);
      const revision = started >= 0 ? outcome(item, 'fix') : undefined;
      const commit = revision && /^[a-f0-9]{40}$/.test(revision) ? revision : undefined;
      const docker = commit && outcome(item, 'test') === `passed:${commit}` ? 'Bestanden' : started >= 0 ? 'Nicht bestätigt' : 'Nicht ausgeführt';
      const result = failure ?? (completed >= 0 ? 'Abgeschlossen' : started >= 0 ? 'Offen, begonnen' : 'Nicht begonnen');
      const evidence = failed >= 0 ? failed : completed >= 0 ? completed : started;
      return `| ${label} | ${result} | ${commit ? `\`${commit}\`` : '—'} | ${docker} | ${evidence >= 0 ? `E${evidence + 1}` : '—'} |`;
    }
    const result = shift.plan?.mode === 'chrono-local' ? 'Ersatzantworten und exakter Diff geprüft' : shift.plan ? 'Lokal geprüft (Azure-Modell)' : 'Ersatzprozess abgeschlossen';
    if (failure) return `| ${label} | ${failure} | E${failed + 1} |`;
    if (completed >= 0) return `| ${label} | ${result} | E${completed + 1} |`;
    return started >= 0 ? `| ${label} | Offen, begonnen | E${started + 1} |` : `| ${label} | Nicht begonnen | — |`;
  });
  return [
    `# Morgenbericht: ${id}`, '',
    shift.plan?.mode === 'chrono-local' ? '**Chrono-Probe mit lokalen Ersatzantworten.** Kein Azure-Aufruf, kein Docker-Test im Schichtlauf und keine Veröffentlichung.' :
      azureProbe ? '**Azure-Chrono-Probe.** Endet nach den drei Befunden. Keine Veröffentlichung.' :
      shift.plan ? '**Chrono-Schicht mit Azure-Adapter.** Keine Veröffentlichung.' :
      '**Lokale Probe mit Ersatzprozess.** Kein Live-Befund, kein Modellaufruf und keine Veröffentlichung.', '',
    `- Status: ${closed ? 'beendet' : 'offen'}`,
    `- Schichtbeginn (E1): ${iso(first.at)}`,
    `- Geplantes Ende: ${iso(deadline)}`,
    `- Letztes gespeichertes Ereignis (E${events.length}): ${iso(last.at)}`,
    `- Geplante Dauer: ${deadline - first.at} ms; beobachtete Zeitspanne: ${last.at - first.at} ms`,
    `- Wiederaufnahmen: ${events.filter(e => e.kind === 'resumed').length}; Herzschläge: ${events.filter(e => e.kind === 'heartbeat').length}`, '',
    ...(scoring ? [`- Freigabe der letzten ${shift.plan!.tasks.length - shift.plan!.lateFrom!} Befunde: ${iso(first.at + 6 * 60 * 60 * 1_000)}`] : []),
    ...(azureDetails ? [
      budget ? `- Gemeinsamer Azure-Verbrauch laut Adapter: ${usd(budget.spentCents)} verrechnet, ${usd(budget.reservedCents)} offen reserviert, Limit ${usd(budget.limitCents)}; ${budget.requests} abgerechnete Anfragen.` :
        '- Gemeinsamer Azure-Verbrauch: kein gespeicherter Budgetbeleg.', '',
      '| Aufgabe | Ergebnis | Commit | Docker-Build und Tests | Beleg |', '| --- | --- | --- | --- | --- |',
    ] : ['| Aufgabe | Ergebnis | Beleg |', '| --- | --- | --- |']), ...rows, '',
    '## Gespeicherte Ereignisse', '',
    ...events.map((e, index) => `- E${index + 1} · ${iso(e.at)} · ${e.kind}${e.task ? ` · ${e.task}` : ''}${e.attempt ? ` · ${e.attempt}` : ''}${e.reason ? ` · ${e.reason}` : ''}${e.budget ? ` · ${usd(e.budget.spentCents)} verrechnet / ${usd(e.budget.reservedCents)} reserviert / ${e.budget.requests} Anfragen` : ''}`), '',
  ].join('\n');
}
