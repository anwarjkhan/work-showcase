/** Task 12.2: the meter, the ledger arithmetic and the source rules (packet 12-13, 4.2 and 4.5). No database. */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { costliestTry, createRunMeter, poolFreeAt, readPointsPerHour, readReset, worstCost, type LedgerRow, type MeterSession } from './budget';
import { assertAllowedRequest, createJiraClient, JIRA_ALLOWED_REQUESTS } from './client';
import { JiraBudgetError, JiraLimitError, JiraStepFull } from './errors';
import { testMeter } from './test-meter';

const points = JIRA_CONFIG.requestPoints;
const CLOUD = '00000000-0000-0000-0000-000000000001';
const auth = { kind: 'api-token' as const, authorization: async () => 'Basic fake', invalidate: () => false };
async function drain(pages: AsyncIterable<unknown>) {
  for await (const page of pages) void page;
}

function session(grant: number, over: Partial<MeterSession> = {}) {
  const closed: number[] = [];
  const meter = createRunMeter();
  meter.start({ points, first: { id: 'a', grant }, reserveAgain: async () => null, close: async (_s, used) => void closed.push(used), ...over });
  return { meter, closed };
}
/** A client over a fetch that answers every request with `answer`, counting the requests sent. */
function client(meter: ReturnType<typeof createRunMeter>, answer: () => Response) {
  const sent: string[] = [];
  const made = createJiraClient({
    cloudId: CLOUD,
    auth,
    meter,
    sleep: async () => {},
    fetch: async (url) => {
      sent.push(String(url));
      return answer();
    },
  });
  return { client: made, sent };
}

describe('the points table', () => {
  it('costs a search page at most 101 and a changelog page 1,001', () => {
    expect(worstCost(points, 'search')).toBe(101);
    expect(worstCost(points, 'changelogs')).toBe(1001);
    expect(costliestTry(points)).toBe(1001);
  });
});

describe('the meter', () => {
  it('B07 a grant of 50 and a next try that needs 101: the try is never sent', async () => {
    const { meter } = session(50);
    const { client: jira, sent } = client(meter, () => Response.json({ issues: [], isLast: true }));
    await expect(drain(jira.searchAll('x', ['id']))).rejects.toBeInstanceOf(JiraBudgetError);
    expect(sent).toHaveLength(0);
  });

  it('B08 a 429 retried twice: all three tries are charged', async () => {
    const { meter } = session(5000);
    let n = 0;
    const { client: jira, sent } = client(meter, () => (++n < 3 ? new Response(null, { status: 429 }) : Response.json([])));
    await jira.fields();
    expect(sent).toHaveLength(3);
    expect(meter.usedInStep).toBe(3);
  });

  it('charges a try that got no response', async () => {
    const { meter } = session(5000);
    let n = 0;
    const { client: jira } = client(meter, () => {
      if (++n === 1) throw new TypeError('cut');
      return Response.json([]);
    });
    await jira.fields();
    expect(meter.usedInStep).toBe(2);
  });

  it('B22 X-RateLimit-Remaining: 3 on a response: a next try worth more than 3 is not sent, and no new reservation gets round it', async () => {
    let reserved = 0;
    const { meter } = session(5000, {
      reserveAgain: async () => {
        reserved += 1;
        return { id: 'b', grant: 5000 };
      },
    });
    const { client: jira, sent } = client(meter, () => Response.json([], { headers: { 'x-ratelimit-remaining': '3' } }));
    await jira.fields();
    await expect(drain(jira.searchAll('x', ['id']))).rejects.toBeInstanceOf(JiraBudgetError);
    expect([sent.length, reserved]).toEqual([1, 0]);
    await jira.statuses();
    expect(sent).toHaveLength(2);
  });

  it('M1 a stop by the header is its own error and carries the reset time Jira gave', async () => {
    const reset = '2026-12-01T13:00:00.000Z';
    const { meter } = session(5000);
    const { client: jira } = client(meter, () => Response.json([], { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } }));
    await jira.fields();
    const stopped = await drain(jira.searchAll('x', ['id'])).catch((e: unknown) => e);
    expect(stopped).toBeInstanceOf(JiraLimitError);
    expect((stopped as JiraLimitError).resetAt?.toISOString()).toBe(reset);
    // A bare number could be seconds from now or since 1970: it is not trusted.
    expect(readReset('3600')).toBeUndefined();
    expect(readReset('not a time')).toBeUndefined();
    expect(readReset(null)).toBeUndefined();
  });

  it('B28 reserves again every time the grant runs out, and closes every step', async () => {
    let reserved = 0;
    const { meter, closed } = session(1001, {
      reserveAgain: async () => ({ id: 'r' + ++reserved, grant: 1001 }),
    });
    const { client: jira } = client(meter, () => Response.json({ issueChangeLogs: Array.from({ length: 900 }, (_, i) => ({ issueId: String(i + 1), changeHistories: [] })) }));
    for (let i = 0; i < 4; i++) await jira.changelogs(['1']);
    expect(reserved).toBe(3);
    await meter.finish();
    expect(closed).toEqual([901, 901, 901, 901]);
  });

  it('in a backfill step, stops before the request and reserves nothing itself', async () => {
    const { meter } = session(50, {
      reserveAgain: async () => {
        throw new Error('not here');
      },
    });
    meter.policy = 'stop';
    await expect(meter.beforeRequest('search', 1)).rejects.toBeInstanceOf(JiraStepFull);
  });

  it('B30 a changelog page with 3 issues holding 40 history entries: 3 items, plus the try', async () => {
    const { meter } = session(5000);
    const entries = [1, 2, 3].map((i) => ({ issueId: String(i), changeHistories: Array.from({ length: i === 3 ? 14 : 13 }, (_, n) => ({ id: String(n) })) }));
    const { client: jira } = client(meter, () => Response.json({ issueChangeLogs: entries }));
    await jira.changelogs(['1', '2', '3']);
    expect(meter.usedInStep).toBe(1 + 3);
  });

  it('counts the other rate-limit headers and acts on none', async () => {
    const { meter } = session(5000);
    const { client: jira } = client(meter, () => Response.json([], { headers: { 'x-ratelimit-nearlimit': 'true', 'ratelimit-reason': 'x' } }));
    await jira.fields();
    expect(meter.nearLimit).toBe(1);
  });

  it('lets nothing through before it is started or after it has finished', async () => {
    const meter = createRunMeter();
    await expect(meter.beforeRequest('fields', 1)).rejects.toThrow(/No points/);
    meter.start({ points, first: { id: 'a', grant: 10 }, reserveAgain: async () => null, close: async () => {} });
    await meter.finish();
    await expect(meter.beforeRequest('fields', 1)).rejects.toThrow(/No points/);
  });

  it('serves one run at a time: a second start before the first finishes is refused', async () => {
    const { meter } = session(2000);
    expect(() => meter.start({ points, first: { id: 'b', grant: 2000 }, reserveAgain: async () => null, close: async () => {} })).toThrow(/already serving/);
    await meter.finish();
    expect(() => meter.start({ points, first: { id: 'c', grant: 2000 }, reserveAgain: async () => null, close: async () => {} })).not.toThrow();
  });
});

describe('the ledger arithmetic', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60000);
  const row = (minutes: number, value: number, mode: LedgerRow['mode'] = 'backfill'): LedgerRow => ({ reservedAt: ago(minutes), mode, points: value });

  it('is free an hour after the oldest reservation that has to leave the window', () => {
    expect(poolFreeAt([row(30, 100)], 10010, 'hour', now, 1001)).toBeNull();
    expect(poolFreeAt([row(50, 9500)], 10010, 'hour', now, 1001)).toEqual(new Date(ago(50).getTime() + 3600000));
    // Dropping the oldest is not enough: the second has to go too.
    expect(poolFreeAt([row(50, 100), row(40, 9500)], 10010, 'hour', now, 1001)).toEqual(new Date(ago(40).getTime() + 3600000));
  });

  it('gives the background share 70% and leaves incrementals the hour', () => {
    const rows = [row(10, 7007)];
    expect(poolFreeAt(rows, 10010, 'background', now, 1001)).not.toBeNull();
    expect(poolFreeAt(rows, 10010, 'hour', now, 1001)).toBeNull();
  });
});

describe('JIRA_POINTS_PER_HOUR', () => {
  it.each([undefined, '', '0', '-1', '10009', 'lots', '1e5', '100000001'])('B11 refuses %s, naming the variable', (value) => {
    expect(() => readPointsPerHour({ JIRA_POINTS_PER_HOUR: value })).toThrow(/JIRA_POINTS_PER_HOUR/);
  });
  it('accepts 10,010 to 100,000,000', () => {
    expect([readPointsPerHour({ JIRA_POINTS_PER_HOUR: '10010' }), readPointsPerHour({ JIRA_POINTS_PER_HOUR: ' 100000000 ' })]).toEqual([10010, 100000000]);
  });
});

describe('the source', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(root + dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (['node_modules', '.next'].includes(e.name) ? [] : files(dir + e.name + '/')) : /\.(ts|tsx|mjs)$/.test(e.name) ? [dir + e.name] : [],
    );

  it('J01 the client may send exactly its six read requests', () => {
    expect(JIRA_ALLOWED_REQUESTS.map((r) => `${r.method} ${r.label}`)).toEqual([
      'GET /rest/api/3/field',
      'GET /rest/api/3/status',
      'POST /rest/api/3/search/jql',
      'POST /rest/api/3/changelog/bulkfetch',
      'GET /rest/agile/1.0/board/{id}/sprint',
      'GET /rest/api/3/user/bulk',
    ]);
    for (const method of ['PUT', 'PATCH', 'DELETE']) expect(() => assertAllowedRequest(method, '/rest/api/3/search/jql')).toThrow();
    expect(() => assertAllowedRequest('POST', '/rest/api/3/issue')).toThrow();
    expect(testMeter).toBeDefined();
  });

  it('J02 only tests import test-meter.ts, and only the client and sign-in call fetch( under lib/sync and lib/acceptance', () => {
    const all = [...files('lib/'), ...files('scripts/'), ...files('app/'), ...files('components/')];
    const importers = all.filter((f) => !/\.test\.tsx?$/.test(f) && /['"][./@\w-]*test-meter['"]/.test(readFileSync(root + f, 'utf8')));
    expect(importers).toEqual([]);
    const callers = all.filter((f) => /^lib\/(sync|acceptance)\//.test(f) && !/\.test\.tsx?$/.test(f) && !/test-fake/.test(f) && /\bfetch\(/.test(readFileSync(root + f, 'utf8')));
    expect(callers.filter((f) => !/\/(client|auth)\.ts$/.test(f))).toEqual([]);
  });

  it('P2 the sandbox check sends only searches, prints only ids and keys, and keeps the token off the command line', () => {
    // A fake fetch replaces the network before the script loads, and prints what was asked.
    const preload = `globalThis.fetch = async (url, init) => {
      console.log('REQ ' + init.method + ' ' + new URL(url).pathname.replace(/\\/ex\\/jira\\/[^/]+/, '') + ' ' + (init.headers.Authorization.startsWith('Basic ') ? 'basic' : 'none'));
      return Response.json({ issues: [{ id: '10001', key: 'DEMO-1', fields: { summary: 'SECRET-TITLE' } }] });
    };`;
    const done = spawnSync(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'), 'scripts/jira-p2-check.mjs', '--project', 'DEMO', '--after', '10'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, JIRA_CLOUD_ID: '00000000-0000-0000-0000-000000000001', JIRA_EMAIL: 'test@example.com', JIRA_API_TOKEN: 'example-only' },
    });
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout.split('\n').filter((l) => l.startsWith('REQ '))).toEqual(Array(3).fill('REQ POST /rest/api/3/search/jql basic'));
    expect(done.stdout).toContain('10001 DEMO-1');
    expect(done.stdout).not.toContain('SECRET-TITLE');
    expect(done.stdout + done.stderr).not.toContain('example-only');
    const source = readFileSync(root + 'scripts/jira-p2-check.mjs', 'utf8');
    expect(source).not.toMatch(/writeFile|appendFile|createWriteStream|\bPUT\b|\bDELETE\b|\bPATCH\b/);
  }, 60000);

  it('the Jira config stays a leaf: it imports the page sizes from a module with no imports, never the client (review 12.2, S4)', () => {
    const config = readFileSync(root + 'lib/config/jira.ts', 'utf8');
    expect(config).not.toMatch(/from ['"][^'"]*sync\/jira\/(client|transport)['"]/);
    expect(config).toMatch(/from ['"]@\/lib\/sync\/jira\/page-sizes['"]/);
    expect(readFileSync(root + 'lib/sync/jira/page-sizes.ts', 'utf8')).not.toMatch(/^\s*import\b/m);
  });
});
