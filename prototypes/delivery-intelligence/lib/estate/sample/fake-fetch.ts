/**
 * A fetch that answers from the sample estate and from nothing else. It never opens a socket.
 * It records every call, refuses (throws) anything outside section 2 of packet 08, can be told to
 * fail a given request, and can change the estate between scans. It answers at the sample site's own
 * address and at the gateway address the real clients call.
 */
import { JIRA_BASE_URL } from '@/lib/sync/jira/transport';
import { buildSite, type Site } from './build';
import { answer, DEFAULT_LIMITS, FakeJiraRefusal, type RouteLimits } from './routes';
import { SAMPLE_CLOUD_ID, SAMPLE_ORIGIN, type BuildOptions, type Estate, type FaultRule } from './model';

export interface FakeCall {
  /** 1 for the first call. */
  index: number;
  method: string;
  path: string;
  query: Record<string, string[]>;
  body: string | null;
  /** The HTTP status sent back, or `refused` when the fake threw. */
  status: number | 'refused';
}

export interface FakeJiraOptions {
  limits?: Partial<RouteLimits>;
  build?: BuildOptions;
  /** Answer 401 to a request with no Authorization header. */
  requireAuth?: boolean;
}

export interface FakeJira {
  fetch: typeof fetch;
  readonly calls: readonly FakeCall[];
  /** The raw records the replies are made from. */
  site(): Site;
  /** Fail matching requests from now on. The same rule can fire `times` times, or for ever. */
  fail(rule: FaultRule): void;
  clearFaults(): void;
  /** Replace the estate, as if someone edited Jira between two scans. */
  change(edit: (estate: Estate) => Estate): void;
  callsTo(path: string | RegExp): FakeCall[];
  /**
   * Throws when any call was refused. A test that goes through the real transport must end with this:
   * the transport reports a refusal as a network error, which a scan may record and carry on from.
   */
  assertNoneRefused(): void;
  /** Forget the recorded calls. Faults and the estate stay. */
  resetCalls(): void;
}

function matches(rule: FaultRule, method: string, path: string, query: URLSearchParams, body: string | null): boolean {
  if (rule.method && rule.method !== method) return false;
  if (rule.path !== path) return false;
  for (const [k, v] of Object.entries(rule.query ?? {})) if (!query.getAll(k).includes(v)) return false;
  if (rule.bodyIncludes !== undefined && !(body ?? '').includes(rule.bodyIncludes)) return false;
  return true;
}

const REASONS: Record<number, string> = {
  401: 'Client must be authenticated to access this resource.',
  403: 'You do not have permission to read this.',
  404: 'The requested resource was not found.',
  429: 'Rate limit exceeded.',
  500: 'Internal server error.',
  503: 'Service unavailable.',
};

const GATEWAY = `${JIRA_BASE_URL}/${SAMPLE_CLOUD_ID}`;

export function createFakeJira(initial: Estate, options: FakeJiraOptions = {}): FakeJira {
  const limits: RouteLimits = { ...DEFAULT_LIMITS, ...options.limits };
  let site = buildSite(initial, options.build);
  const calls: FakeCall[] = [];
  const userFaults: Array<{ rule: FaultRule; left: number }> = [];

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : null;
    const address = request ? request.url : String(input);
    const url = new URL(address.startsWith(`${GATEWAY}/`) ? address.replace(GATEWAY, SAMPLE_ORIGIN) : address);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const rawBody = init?.body ?? null;
    const body = rawBody === null ? null : typeof rawBody === 'string' ? rawBody : request ? await request.clone().text() : String(rawBody);
    const query: Record<string, string[]> = {};
    for (const k of new Set(url.searchParams.keys())) query[k] = url.searchParams.getAll(k);
    const record: FakeCall = { index: calls.length + 1, method, path: url.pathname, query, body, status: 'refused' };
    calls.push(record);

    if (url.origin !== SAMPLE_ORIGIN) throw new FakeJiraRefusal(`${url.origin} is not the sample site. Nothing leaves this process.`);
    const headers = new Headers(init?.headers ?? request?.headers);
    const json = (status: number, payload: unknown, extra: Record<string, string> = {}) => {
      record.status = status;
      return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json', ...extra } });
    };
    if (options.requireAuth && !headers.has('authorization')) return json(401, { errorMessages: [REASONS[401]], errors: {} });

    // The request must be one the scanner is allowed to send, whatever faults are set.
    const reply = answer(site, { method, path: url.pathname, query: url.searchParams, body }, limits);

    for (const rule of site.standingFaults) {
      if (matches(rule, method, url.pathname, url.searchParams, body)) return fault(rule);
    }
    for (const entry of userFaults) {
      if (entry.left > 0 && matches(entry.rule, method, url.pathname, url.searchParams, body)) {
        entry.left -= 1;
        return fault(entry.rule);
      }
    }
    return json(reply.status, reply.body);

    function fault(rule: FaultRule): Response {
      return json(rule.status, { errorMessages: [REASONS[rule.status]], errors: {} }, rule.status === 429 ? { 'retry-after': String(rule.retryAfter ?? 1) } : {});
    }
  };

  return {
    fetch: fakeFetch as typeof fetch,
    calls,
    site: () => site,
    fail: (rule) => {
      userFaults.push({ rule, left: rule.times ?? Number.POSITIVE_INFINITY });
    },
    clearFaults: () => {
      userFaults.length = 0;
    },
    change: (edit) => {
      site = buildSite(edit(structuredClone(site.estate)), options.build);
    },
    assertNoneRefused: () => {
      const refused = calls.filter((c) => c.status === 'refused');
      if (refused.length > 0) throw new FakeJiraRefusal(`${refused.length} in all, the first ${refused[0]!.method} ${refused[0]!.path}`);
    },
    callsTo: (path) => calls.filter((c) => (typeof path === 'string' ? c.path === path : path.test(c.path))),
    resetCalls: () => {
      calls.length = 0;
    },
  };
}
