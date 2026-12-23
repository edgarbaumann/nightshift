import type { ChronoFinding } from './chrono.js';

const project = 'edgarbaumann_nightshift-chrono';
const endpoint = 'https://sonarcloud.io/api/issues/search';

export type LiveSonarFinding = {
  key: string; rule: string; status: string; file: string; line: number; column: number; message: string; checkedAt: string;
};

export class SonarFindingCheckFailed extends Error {}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const integer = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min;

function parseFinding(body: string, id: string): LiveSonarFinding | undefined {
  let data: unknown;
  try { data = JSON.parse(body); }
  catch { throw new SonarFindingCheckFailed('SonarQube returned malformed JSON'); }
  const invalid = () => new SonarFindingCheckFailed('SonarQube returned an invalid issue response');
  if (!record(data) || !Array.isArray(data.issues) || data.issues.length > 1 || 'errors' in data) throw invalid();
  if (data.issues.length === 0) return undefined;
  const issue: unknown = data.issues[0];
  if (!record(issue)) throw invalid();
  const { key, rule, status, component, line, textRange, message } = issue;
  if (key !== id || typeof rule !== 'string' || !/^[\w.-]+:[\w.-]+$/.test(rule) ||
      typeof status !== 'string' || !/^[A-Z_]{1,32}$/.test(status)) throw invalid();
  if (status !== 'OPEN' && status !== 'CONFIRMED') {
    throw new SonarFindingCheckFailed(`SonarQube finding is not open or confirmed (${status})`);
  }
  if (typeof component !== 'string' || !component.startsWith(`${project}:`) ||
      !integer(line, 1) || !record(textRange) || !integer(textRange.startOffset, 0) ||
      textRange.startOffset >= Number.MAX_SAFE_INTEGER || ('startLine' in textRange && textRange.startLine !== line) ||
      typeof message !== 'string') throw invalid();
  const file = component.slice(project.length + 1);
  if (!file || /[:\\\x00-\x1f\x7f]/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) throw invalid();
  return { key, rule, status, file, line, column: textRange.startOffset + 1,
    message: Array.from(message).slice(0, 200).join(''), checkedAt: new Date().toISOString() };
}

async function request(url: URL, fetchIssue: typeof fetch) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('10 s timeout'));
      abort.abort();
    }, 10_000);
  });
  try {
    return await Promise.race([timeout, (async () => {
      const response = await fetchIssue(url, { method: 'GET', signal: abort.signal, redirect: 'manual' });
      if (response.ok) return { status: response.status, body: await response.text() };
      void response.body?.cancel().catch(() => {});
      return { status: response.status };
    })()]);
  } finally { clearTimeout(timer); }
}

export async function lookupSonarFinding(finding: ChronoFinding, fetchIssue: typeof fetch = fetch): Promise<LiveSonarFinding | undefined> {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ componentKeys: project, issues: finding.id }).toString();
  let reason = 'network error';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await request(url, fetchIssue).catch(() => undefined);
    if (result) {
      if (result.body !== undefined) return parseFinding(result.body, finding.id);
      reason = `HTTP ${result.status}`;
      if (result.status !== 429 && (result.status < 500 || result.status >= 600)) {
        throw new SonarFindingCheckFailed(`SonarQube issue lookup failed (${reason})`);
      }
    } else reason = 'network error or 10 s timeout';
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new SonarFindingCheckFailed(`SonarQube unreachable after 3 tries (${reason})`);
}
