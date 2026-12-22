import { InMemoryMemoryStore, ingestMemoryDocument } from '@future-agi/omega-core';
import { formatStep, UNKNOWN } from '../report/format.js';
import { isRevision } from '../report/prepare.js';
import type { ReportEvent } from '../report/types.js';
import type { RunEvidence } from './evidence.js';
import { evidenceLink, recordedFailures } from './facts.js';

export type EvidenceHit = { source: string; text: string; score: number };
type EvidenceDocument = Pick<EvidenceHit, 'source' | 'text'>;
const orgId = 'morning-call';

export function describeEvent(event: ReportEvent): string {
  const step = formatStep(event.step, event.step_name) ?? 'task';
  let line = `${event.event_id} · ${event.task_id || UNKNOWN} · ${step} · ${event.outcome || UNKNOWN}`;
  if (isRevision(event.revision)) line += ` · revision ${event.revision.slice(0, 7)}`;
  if (event.process_change === true) {
    line += ' · process restart';
    const previous = event.previous_omega_run_id;
    const current = event.omega_run_id;
    if (previous || current) line += ` ${previous || UNKNOWN} -> ${current || UNKNOWN}`;
  }
  return line + evidenceLink(event.evidence);
}

function documents({ events, summary }: RunEvidence): EvidenceDocument[] {
  const docs = events.map((event) => ({ source: event.event_id, text: describeEvent(event) }));
  for (const failure of recordedFailures(summary)) {
    if (failure.event_id.trim() && failure.summary.trim()) {
      docs.push({ source: failure.event_id, text: failure.summary });
    }
  }
  const action = summary?.next_action;
  if (typeof action?.text === 'string' && action.text.trim()) {
    docs.push({ source: action.event_id || 'summary.next_action', text: 'Recorded next action is available under What should I do next?' });
  }
  return docs;
}

export async function searchEvidence(evidence: RunEvidence, question: string, limit = 3): Promise<EvidenceHit[]> {
  const text = question.trim();
  if (!text || limit <= 0) return [];
  const docs = documents(evidence);
  const store = new InMemoryMemoryStore();
  // An event and a summary entry can cite the same source but need separate records.
  for (const [index, doc] of docs.entries()) {
    await ingestMemoryDocument({
      id: `doc-${index}`, title: doc.source, text: doc.text,
      binding: { scope: 'org', orgId },
      provenance: { sourceUri: String(index), channel: 'upload', actor: 'morning-call' },
    }, { store });
  }
  const results = await store.search({ text, scopes: ['org'], orgId, limit });
  const hits: EvidenceHit[] = [];
  for (const { record, score } of results) {
    const uri = (record.metadata?.ingest as { sourceUri?: unknown } | undefined)?.sourceUri;
    const doc = typeof uri === 'string' && docs[Number(uri)];
    if (doc && score > 0) hits.push({ ...doc, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
