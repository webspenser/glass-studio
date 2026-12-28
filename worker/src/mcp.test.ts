import { describe, expect, it } from 'vitest';
import worker from './index.ts';
import { handleMcp } from './mcp.ts';
import { fakeEnv } from './testing.ts';
import { createToken, revokeToken } from './tokens.ts';

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const URL_ = 'https://glass-studio-staging.example.workers.dev/mcp';

const initialize = (headers: Record<string, string> = {}) =>
  new Request(URL_, {
    method: 'POST',
    headers: { Host: new URL(URL_).host, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }),
  });

/** The JSON-RPC message of a response, whether it came as JSON or as an event stream. */
async function rpc(res: Response): Promise<{ result?: { serverInfo?: { name: string; title?: string } } }> {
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
    const info = (await rpc(res)).result?.serverInfo;
    expect(info?.name).toBe('glass-studio');
    // The title is what a client shows a person; the name stays a plain id.
    expect(info?.title).toBe('Glass Studio');
  });
});

describe('access tokens on the Worker route', () => {
  it('a made token reaches the tools and a revoked one gets 401', async () => {
    const env = fakeEnv();
    const { token, record } = await createToken(env.KV, 'MediaPlex', new Date());
    expect((await worker.fetch(initialize(), env, ctx)).status).toBe(401);
    expect((await worker.fetch(initialize({ Authorization: 'Bearer gs_wrong' }), env, ctx)).status).toBe(401);
    const ok = await worker.fetch(initialize({ Authorization: `Bearer ${token}` }), env, ctx);
    expect(ok.status).toBe(200);
    expect((await rpc(ok)).result?.serverInfo?.name).toBe('glass-studio');
    await revokeToken(env.KV, record.id);
    expect((await worker.fetch(initialize({ Authorization: `Bearer ${token}` }), env, ctx)).status).toBe(401);
  });

  it('a token in the address is not read', async () => {
    const env = fakeEnv();
    const { token } = await createToken(env.KV, 'MediaPlex', new Date());
    const res = await worker.fetch(new Request(`${URL_}?token=${token}`, { method: 'POST', headers: { Host: new URL(URL_).host } }), env, ctx);
    expect(res.status).toBe(401);
  });
});
