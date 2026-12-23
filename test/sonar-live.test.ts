import { afterEach, expect, test, vi } from 'vitest';
import { singleChronoFinding as finding } from '../src/chrono.js';
import { lookupSonarFinding } from '../src/sonar-live.js';

const issue = {
  key: finding.id, rule: 'typescript:S7773', status: 'OPEN',
  component: `edgarbaumann_nightshift-chrono:${finding.file}`,
  line: finding.line, textRange: { startLine: finding.line, startOffset: finding.column - 1 },
  message: 'Prefer Number.parseInt',
};
const found = (fields: Record<string, unknown> = {}) => Response.json({ issues: [{ ...issue, ...fields }] });

const closed = { key: issue.key, rule: issue.rule, component: issue.component, message: issue.message,
  status: 'CLOSED', resolution: 'FIXED' };

afterEach(() => vi.useRealTimers());

test('loads the requested open finding without a token and returns only the bounded evidence', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
  const fetchIssue = vi.fn<typeof fetch>().mockResolvedValue(found({ message: 'x'.repeat(250), extra: 'ignored' }));
  await expect(lookupSonarFinding(finding, fetchIssue)).resolves.toEqual({
    key: finding.id, rule: issue.rule, status: 'OPEN', file: finding.file, line: finding.line, column: finding.column,
    message: 'x'.repeat(200), checkedAt: '2026-12-23T12:00:00.000Z',
  });
  expect(fetchIssue).toHaveBeenCalledExactlyOnceWith(
    new URL(`https://sonarcloud.io/api/issues/search?componentKeys=edgarbaumann_nightshift-chrono&issues=${finding.id}`),
    { method: 'GET', redirect: 'manual', signal: expect.any(AbortSignal) },
  );
});

test('returns no evidence when SonarQube has no such finding', async () => {
  const fetchIssue = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ issues: [] }));
  await expect(lookupSonarFinding(finding, fetchIssue)).resolves.toBeUndefined();
  expect(fetchIssue).toHaveBeenCalledTimes(1);
});

test('reports CLOSED when a fixed finding has no source location', async () => {
  const fetchIssue = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ issues: [closed] }));
  await expect(lookupSonarFinding(finding, fetchIssue)).rejects.toThrow('SonarQube finding is not open or confirmed (CLOSED)');
  expect(fetchIssue).toHaveBeenCalledTimes(1);
});

test.each([
  ['malformed JSON', () => new Response('{'), 'malformed JSON'],
  ['wrong key on a closed finding', () => Response.json({ issues: [{ ...closed, key: 'other' }] }), 'invalid issue response'],
  ['invalid rule on a closed finding', () => Response.json({ issues: [{ ...closed, rule: null }] }), 'invalid issue response'],
  ['open finding without a line', () => found({ line: undefined }), 'invalid issue response'],
  ['confirmed finding without a text range', () => found({ status: 'CONFIRMED', textRange: undefined }), 'invalid issue response'],
  ['wrong key', () => found({ key: 'other' }), 'invalid issue response'],
  ['non-integer offset', () => found({ textRange: { startOffset: 1.5 } }), 'invalid issue response'],
  ['mismatched range line', () => found({ textRange: { startLine: finding.line + 1, startOffset: 0 } }), 'invalid issue response'],
  ['wrong message type', () => found({ message: ['text'] }), 'invalid issue response'],
  ['multiple issues', () => Response.json({ issues: [issue, issue] }), 'invalid issue response'],
  ['HTTP 403', () => new Response(null, { status: 403 }), 'HTTP 403'],
] as const)('rejects %s without retrying', async (_label, response, reason) => {
  const fetchIssue = vi.fn<typeof fetch>().mockResolvedValue(response());
  await expect(lookupSonarFinding(finding, fetchIssue)).rejects.toThrow(reason);
  expect(fetchIssue).toHaveBeenCalledTimes(1);
});

test('times out a stalled response body per try, aborts the request, and stops after three tries', async () => {
  vi.useFakeTimers();
  const fetchIssue = vi.fn<typeof fetch>().mockImplementation(async () => new Response(new ReadableStream()));
  const lookup = expect(lookupSonarFinding(finding, fetchIssue)).rejects.toThrow('unreachable after 3 tries (network error or 10 s timeout)');
  await vi.advanceTimersByTimeAsync(9_999);
  expect(fetchIssue.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchIssue.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(20_500);
  await lookup;
  expect(fetchIssue).toHaveBeenCalledTimes(3);
  expect(fetchIssue.mock.calls.every(([, options]) => options?.signal?.aborted)).toBe(true);
});

test('retries HTTP 429 after a short delay and accepts a successful response', async () => {
  vi.useFakeTimers();
  const fetchIssue = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 429 })).mockResolvedValueOnce(found());
  const lookup = expect(lookupSonarFinding(finding, fetchIssue)).resolves.toMatchObject({ status: 'OPEN' });
  await vi.advanceTimersByTimeAsync(249);
  expect(fetchIssue).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await lookup;
  expect(fetchIssue).toHaveBeenCalledTimes(2);
});

test('retries network errors and HTTP 5xx but stops after three attempts', async () => {
  vi.useFakeTimers();
  const fetchIssue = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockResolvedValueOnce(new Response(null, { status: 502 })).mockResolvedValueOnce(new Response(null, { status: 503 }));
  const lookup = expect(lookupSonarFinding(finding, fetchIssue)).rejects.toThrow('unreachable after 3 tries (HTTP 503)');
  await vi.advanceTimersByTimeAsync(500);
  await lookup;
  expect(fetchIssue).toHaveBeenCalledTimes(3);
});
