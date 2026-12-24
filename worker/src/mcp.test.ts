import { describe, expect, it } from 'vitest';
import worker from './index.ts';
import { handleMcp, stagingAuthorize } from './mcp.ts';
import { fakeEnv } from './testing.ts';

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const URL_ = 'https://glass-studio-staging.example.workers.dev/mcp';

const initialize = (headers: Record<string, string> = {}) =>
  new Request(URL_, {
    method: 'POST',
    headers: { Host: new URL(URL_).host, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }),
  });

/** The JSON-RPC message of a response, whether it came as JSON or as an event stream. */
async function rpc(res: Response): Promise<{ result?: { serverInfo?: { name: string } } }> {
  const body = await res.text();
  if (res.headers.get('Content-Type')?.includes('text/event-stream')) {
    const data = body.split('\n').find((l) => l.startsWith('data: '))!;
    return JSON.parse(data.slice(6));
  }
  return JSON.parse(body);
}

describe('/mcp', () => {
  it('no token, 401 and nothing else', async () => {
    const res = await handleMcp(initialize(), fakeEnv(), ctx, async () => null);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('Unauthorized');
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('an authorized initialize answers with the server name glass-studio', async () => {
    const res = await handleMcp(initialize(), fakeEnv(), ctx, async () => ({ tokenId: 't' }));
    expect(res.status).toBe(200);
    expect((await rpc(res)).result?.serverInfo?.name).toBe('glass-studio');
  });
});

describe('the staging token', () => {
  const env = fakeEnv({ STAGING_TOKEN: 'right-token' });
  const withToken = (value: string) => new Request(URL_, { headers: { Authorization: value } });

  it('accepts the configured token', async () => {
    expect(await stagingAuthorize(env)(withToken('Bearer right-token'))).toEqual({ tokenId: 'staging' });
  });

  it('refuses a wrong token, a missing header and another scheme', async () => {
    expect(await stagingAuthorize(env)(withToken('Bearer wrong-token'))).toBeNull();
    expect(await stagingAuthorize(env)(new Request(URL_))).toBeNull();
    expect(await stagingAuthorize(env)(withToken('Basic right-token'))).toBeNull();
  });

  it('accepts nothing when no token is configured', async () => {
    expect(await stagingAuthorize(fakeEnv())(withToken('Bearer '))).toBeNull();
    expect(await stagingAuthorize(fakeEnv())(withToken('Bearer undefined'))).toBeNull();
    expect(await stagingAuthorize(fakeEnv({ STAGING_TOKEN: '' }))(withToken('Bearer '))).toBeNull();
  });

  it('the Worker route uses it', async () => {
    expect((await worker.fetch(initialize(), env, ctx)).status).toBe(401);
    const ok = await worker.fetch(initialize({ Authorization: 'Bearer right-token' }), env, ctx);
    expect(ok.status).toBe(200);
  });
});
