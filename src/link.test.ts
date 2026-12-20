import { describe, expect, it } from 'vitest';
import { LinkError, designLink, encodeDesign, hasDesignLink, readDesignLink, toBase64Url } from './link';
import { starterPresets } from './presets';
import { StudioState, normalizeState } from './state';

/** Shape ids are handed out fresh on every load, so they never compare equal. */
export function withoutIds(s: StudioState): unknown {
  return { ...s, shapes: s.shapes.map(({ id: _id, ...rest }) => rest) };
}

async function payloadOf(json: string): Promise<string> {
  const bytes = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  return '1.' + toBase64Url(bytes);
}

describe('design links', () => {
  it('carry every starter preset there and back', async () => {
    for (const s of starterPresets()) {
      const back = await readDesignLink(await designLink(s, 'https://x.test/'));
      expect(withoutIds(back)).toEqual(withoutIds(normalizeState(s)));
    }
  });

  it('use only URL-safe characters and stay short', async () => {
    const payload = await encodeDesign(starterPresets()[0]);
    expect(payload).toMatch(/^[A-Za-z0-9_.-]+$/);
    expect((await designLink(starterPresets()[0], 'https://x.test/')).length).toBeLessThan(4000);
  });

  it('replace an existing hash instead of adding a second one', async () => {
    const link = await designLink(starterPresets()[0], 'https://x.test/#old');
    expect(link.split('#')).toHaveLength(2);
    expect(link.startsWith('https://x.test/#d=1.')).toBe(true);
  });

  it('read a full link, a bare hash and a bare payload', async () => {
    const s = starterPresets()[1];
    const payload = await encodeDesign(s);
    for (const input of [`https://x.test/#d=${payload}`, `#d=${payload}`, payload]) {
      expect((await readDesignLink(input)).name).toBe(s.name);
    }
  });

  it('say so when the address holds no design', async () => {
    await expect(readDesignLink('https://x.test/')).rejects.toThrow(new LinkError('This is not a Glass Studio link.'));
  });

  it('say so when the link is from a newer version', async () => {
    await expect(readDesignLink('#d=2.abc')).rejects.toThrow('This link was made by a newer Glass Studio.');
  });

  it('say so when the link is damaged', async () => {
    const damaged = 'This link is damaged and cannot be read.';
    await expect(readDesignLink('#d=1.!!!')).rejects.toThrow(damaged);
    const payload = await encodeDesign(starterPresets()[0]);
    await expect(readDesignLink('#d=' + payload.slice(0, payload.length / 2))).rejects.toThrow(damaged);
    await expect(readDesignLink('#d=' + (await payloadOf('5')))).rejects.toThrow(damaged);
    await expect(readDesignLink('#d=' + (await payloadOf('{bad')))).rejects.toThrow(damaged);
    await expect(readDesignLink('#d=1.')).rejects.toThrow(damaged);
  });

  it('refuse a link that unpacks to something far larger than a design', async () => {
    const damaged = 'This link is damaged and cannot be read.';
    // 8 MB of spaces around a valid object deflates to a few kilobytes.
    const bomb = await payloadOf('{"name":"x"' + ' '.repeat(8_000_000) + '}');
    expect(bomb.length).toBeLessThan(50_000);
    await expect(readDesignLink('#d=' + bomb)).rejects.toThrow(damaged);
    await expect(readDesignLink('#d=1.' + 'A'.repeat(300_000))).rejects.toThrow(damaged);
  });

  it('recognise a design hash', () => {
    expect(hasDesignLink('#d=1.abc')).toBe(true);
    expect(hasDesignLink('#other')).toBe(false);
    expect(hasDesignLink('')).toBe(false);
  });
});
