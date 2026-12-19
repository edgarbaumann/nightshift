export interface PullRequest { number: number; baseRefName: string; headRefOid: string; state: 'OPEN' | 'CLOSED' }
export interface SonarPullRequest { key: string; base: string; commit: { sha: string }; analysisDate: string; status: { qualityGateStatus: string } }
export interface CheckRun { name: string; head_sha: string; app: { id: number }; pull_requests: { number: number }[]; status: string; conclusion: string | null; completed_at: string | null }
export type Verdict = 'pass' | 'block';
const sha = /^[a-f0-9]{40}$/;
const date = (value: string | null) => value === null ? Number.NaN : Date.parse(value);
const expected = { base: 'main', name: 'SonarQube Cloud Quality Gate', app: 42, pr: 7 };

// Contract fixtures only: fallback calibration is a separate, explicit input.
export function gate(revision: string, pr: PullRequest, sonar: readonly SonarPullRequest[], checks: readonly CheckRun[], calibratedFallback = false): Verdict {
  if (!sha.test(revision) || pr.number !== expected.pr || pr.state !== 'OPEN' || pr.baseRefName !== expected.base || pr.headRefOid !== revision) return 'block';
  const rows = sonar.filter((item) => item.key === String(pr.number));
  if (rows.length !== 1) return 'block';
  const [row] = rows;
  if (row.base !== pr.baseRefName || !Number.isFinite(date(row.analysisDate)) || row.status.qualityGateStatus !== 'OK') return 'block';
  const direct = sha.test(row.commit.sha);
  if (direct && row.commit.sha !== revision) return 'block';
  if (!direct && (!calibratedFallback || !row.commit.sha)) return 'block';
  const same = checks.filter((check) => check.name === expected.name && check.app.id === expected.app && check.head_sha === revision && check.pull_requests.some(({ number }) => number === pr.number));
  if (same.length === 0) return direct ? 'pass' : 'block';
  if (same.some((check) => check.status !== 'completed' || !Number.isFinite(date(check.completed_at)))) return 'block';
  const latest = Math.max(...same.map((check) => date(check.completed_at)));
  const newest = same.filter((check) => date(check.completed_at) === latest);
  return newest.length === 1 && newest[0].conclusion === 'success' ? 'pass' : 'block';
}

export function fixtures(revision: string): { pr: PullRequest; sonar: SonarPullRequest[]; checks: CheckRun[] } {
  return {
    pr: { number: 7, baseRefName: 'main', headRefOid: revision, state: 'OPEN' },
    sonar: [{ key: '7', base: 'main', commit: { sha: revision }, analysisDate: '2026-01-01T01:00:00Z', status: { qualityGateStatus: 'OK' } }],
    checks: [{ name: expected.name, head_sha: revision, app: { id: expected.app }, pull_requests: [{ number: 7 }], status: 'completed', conclusion: 'success', completed_at: '2026-01-01T01:00:00Z' }],
  };
}
