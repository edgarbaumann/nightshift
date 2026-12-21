import { parseEvents } from '../report/parse.js';
import type { ReportEvent, ReportSummary } from '../report/types.js';
import { loadEventsText, loadSummary } from '../report/write.js';

export type RunEvidence = {
  summary: ReportSummary | null;
  events: ReportEvent[];
  unreadable: number;
  notices: string[];
};

export function loadRunEvidence(runDir: string): RunEvidence {
  const notices: string[] = [];
  const summary = loadSummary(runDir, notices);
  const timeline = parseEvents(loadEventsText(runDir, notices) ?? '');
  return { summary, ...timeline, notices };
}
