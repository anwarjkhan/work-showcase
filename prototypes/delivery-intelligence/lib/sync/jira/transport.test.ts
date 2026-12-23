import { describe, expect, it } from 'vitest';
import { JiraAuthError, JiraError } from './errors';
import { createJiraTransport, type AllowedRequest, type JiraTransportOptions } from './transport';

const ALLOWED: AllowedRequest[] = [{ method: 'GET', label: '/a', pattern: /^\/a$/ }];
function setup(replies: Array<number | Error>, options: Partial<JiraTransportOptions> = {}) {
  const sent: string[] = [];
  const transport = createJiraTransport(
    {
      cloudId: '00000000-0000-0000-0000-000000000001',
      auth: { kind: 'api-token', authorization: async () => 'Basic example', invalidate: () => false },
      fetch: async (url) => {
        sent.push(String(url));
        const reply = replies.shift() ?? 200;
        if (reply instanceof Error) throw reply;
        return new Response(reply === 200 ? '{"ok":true}' : '', { status: reply });
      },
      sleep: async () => {},
      ...options,
    },
    ALLOWED,
  );
  return { transport, sent };
}
const get = { method: 'GET', path: '/a' } as const;

describe('the shared Jira transport', () => {
  it('sends only what the client it belongs to allows', async () => {
    const { transport, sent } = setup([]);
    await expect(transport.request(get)).resolves.toEqual({ ok: true });
    for (const spec of [{ method: 'POST', path: '/a' }, { method: 'GET', path: '/rest/api/3/field' }, { method: 'GET', path: '/a/b' }, { method: 'GET', path: '/a?x=1' }] as const)
      await expect(transport.request(spec)).rejects.toThrow('not on the client');
    expect(sent).toHaveLength(1);
  });

  it('calls beforeRequest for every request that goes out, retries included, and not for a refused one', async () => {
    let calls = 0;
    const { transport, sent } = setup([429, new Error('cut'), 503, 200], { beforeRequest: () => void calls++ });
    await transport.request(get);
    await expect(transport.request({ method: 'GET', path: '/b' })).rejects.toThrow(JiraError);
    expect([calls, sent.length, transport.requestCount]).toEqual([4, 4, 4]);
    // Nor when sign-in fails: nothing went to Jira, so nothing comes off the budget.
    let spent = 0;
    const failed = setup([], { beforeRequest: () => void spent++, auth: { kind: 'api-token', authorization: async () => Promise.reject(new Error('no')), invalidate: () => false } });
    await expect(failed.transport.request(get)).rejects.toThrow('sign-in failed');
    expect(spent).toBe(0);
  });

  it('sends nothing once beforeRequest throws, in the middle of retries too, and passes that error on', async () => {
    class Spent extends Error {}
    let left = 2;
    const { transport, sent } = setup([429, 429, 200], {
      beforeRequest: () => {
        if (left-- === 0) throw new Spent();
      },
    });
    await expect(transport.request(get)).rejects.toBeInstanceOf(Spent);
    expect([sent.length, transport.requestCount]).toEqual([2, 2]);
    await expect(setup([], { beforeRequest: () => { throw new Spent(); } }).transport.request(get)).rejects.toBeInstanceOf(Spent);
  });

  it('carries on with the next request after one has failed', async () => {
    const { transport } = setup([403, 200]);
    const [first, second] = await Promise.allSettled([transport.request(get), transport.request(get)]);
    expect([first.status, second.status]).toEqual(['rejected', 'fulfilled']);
  });

  it('tells 401 from 403, and gives no status when sign-in failed first', async () => {
    for (const status of [401, 403] as const) await expect(setup([status]).transport.request(get)).rejects.toMatchObject({ name: 'JiraAuthError', status });
    const failed = setup([], { auth: { kind: 'api-token', authorization: async () => Promise.reject(new Error('secret')), invalidate: () => false } });
    const error = await failed.transport.request(get).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraAuthError);
    expect('status' in (error as object)).toBe(false);
  });
});
