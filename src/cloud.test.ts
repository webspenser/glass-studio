import { describe, expect, it } from 'vitest';
import { cloudDelete, cloudGet, cloudList, cloudSave, cloudSignedIn } from './cloud';
import { SHAPE_LIMIT, defaultState, makeShape } from './state';

type Call = { url: string; init: RequestInit };

/** A fetch that answers from a function and remembers what it was asked. */
function fakeFetch(answer: (call: Call) => Response | Promise<Response>): typeof fetch & { calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const call = { url, init };
    calls.push(call);
    return answer(call);
  }) as unknown as typeof fetch & { calls: Call[] };
  f.calls = calls;
  return f;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

describe('cloudSignedIn', () => {
  it('signed in only on a 200 JSON answer', async () => {
    const f = fakeFetch(() => json({ email: 'owner@example.test' }));
    expect(await cloudSignedIn(f)).toBe(true);
    expect(f.calls[0].url).toBe('/api/admin/me');
    expect(f.calls[0].init.redirect).toBe('manual');

    expect(await cloudSignedIn(fakeFetch(() => new Response('Forbidden', { status: 403 })))).toBe(false);
    // What a redirect to the Access sign-in page looks like with redirect: 'manual'.
    expect(await cloudSignedIn(fakeFetch(() => ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() }) as unknown as Response))).toBe(false);
    // The studio's own page, as a static host without the Worker would answer.
    expect(await cloudSignedIn(fakeFetch(() => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } })))).toBe(false);
    expect(await cloudSignedIn(fakeFetch(() => json({ nothing: true })))).toBe(false);
    expect(
      await cloudSignedIn(
        fakeFetch(() => {
          throw new TypeError('Failed to fetch');
        }),
      ),
    ).toBe(false);
  });
});

describe('the cloud library calls', () => {
  it('lists the names', async () => {
    const f = fakeFetch(() => json({ names: ['A', 'B', 7] }));
    expect(await cloudList(f)).toEqual(['A', 'B']);
    expect(f.calls[0].url).toBe('/api/admin/presets');
  });

  it('a loaded preset is normalized', async () => {
    const shapes = Array.from({ length: 40 }, () => makeShape());
    const f = fakeFetch(() => json({ ...defaultState(), name: 'Big', shapes, extra: '<script>' }));
    const state = await cloudGet('Hero / v2', f);
    expect(f.calls[0].url).toBe('/api/admin/presets/Hero%20%2F%20v2');
    expect(state.name).toBe('Big');
    expect(state.shapes).toHaveLength(SHAPE_LIMIT);
    expect((state as unknown as { extra?: unknown }).extra).toBeUndefined();
  });

  it('a save sends the custom header and JSON', async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    await cloudSave({ ...defaultState(), name: 'Blog Cover' }, true, f);
    const [call] = f.calls;
    expect(call.url).toBe('/api/admin/presets/Blog%20Cover');
    expect(call.init.method).toBe('PUT');
    expect(header(call, 'X-Glass-Studio')).toBe('1');
    expect(header(call, 'Content-Type')).toBe('application/json');
    const body = JSON.parse(call.init.body as string);
    expect(body.overwrite).toBe(true);
    expect(body.state.name).toBe('Blog Cover');
  });

  it('a delete sends the custom header', async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    await cloudDelete('Blog Cover', f);
    expect(f.calls[0].init.method).toBe('DELETE');
    expect(header(f.calls[0], 'X-Glass-Studio')).toBe('1');
  });

  it('the server’s reason is the error message', async () => {
    const f = fakeFetch(() => json({ error: 'A preset named "A" already exists. Pass overwrite to replace it.' }, 400));
    await expect(cloudSave({ ...defaultState(), name: 'A' }, false, f)).rejects.toThrow('A preset named "A" already exists. Pass overwrite to replace it.');
  });

  it('an unreachable server gives the plain message', async () => {
    const down = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(cloudList(down)).rejects.toThrow('The cloud library could not be reached.');
    await expect(cloudGet('A', fakeFetch(() => new Response('Forbidden', { status: 403 })))).rejects.toThrow('The cloud library could not be reached.');
    await expect(cloudList(fakeFetch(() => new Response('<!doctype html>', { status: 200 })))).rejects.toThrow('The cloud library could not be reached.');
    await expect(cloudDelete('A', fakeFetch(() => new Response('Not found', { status: 404 })))).rejects.toThrow('The cloud library could not be reached.');
  });
});
