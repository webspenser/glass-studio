// End-to-end checks for the hosted Glass Studio MCP server, run against a
// deployed Worker. It renders for real, so it uses cloud browser time.
//
//   GLASS_URL=https://<worker address> GLASS_TOKEN=<token> npm --prefix worker run acceptance
//
// The token is read from the environment and never printed.
//
// Optional: GLASS_REVOKED_TOKEN=<a token you made on the developer page and
// then revoked, at least 90 seconds ago> adds the check that it is refused.
// Check 7 leaves a preset named "Acceptance preset" in the cloud library.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const base = (process.env.GLASS_URL ?? '').replace(/\/+$/, '');
const token = process.env.GLASS_TOKEN ?? '';
if (!base || !token) {
  console.error('Set GLASS_URL and GLASS_TOKEN.');
  process.exit(2);
}

type Block = { type: string; text?: string; data?: string };
type Result = { content: Block[]; isError?: boolean };

let failures = 0;
/** A check that cannot run here says why and counts as skipped, not failed. */
class Skip extends Error {}
async function check(name: string, fn: () => Promise<string | void>): Promise<void> {
  const started = Date.now();
  try {
    const detail = (await fn()) ?? '';
    console.log(`PASS  ${name}  (${((Date.now() - started) / 1000).toFixed(1)} s${detail ? '; ' + detail : ''})`);
  } catch (e) {
    if (e instanceof Skip) {
      console.log(`SKIP  ${name}: ${e.message}`);
      return;
    }
    failures++;
    console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const texts = (r: Result) => r.content.filter((b) => b.type === 'text').map((b) => b.text ?? '');
const lineAfter = (body: string, label: string) => body.split('\n').find((l) => l.startsWith(label))?.slice(label.length) ?? '';

/** Width and height from a PNG's header. */
function pngSize(bytes: Uint8Array): { w: number; h: number } {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  expect(signature.every((b, i) => bytes[i] === b), 'the file is not a PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { w: view.getUint32(16), h: view.getUint32(20) };
}

const client = new Client({ name: 'glass-studio-acceptance', version: '1' });
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args }, { timeout: 300_000 })) as unknown as Result;

await check('1 without a token the endpoint answers 401', async () => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const none = await fetch(`${base}/mcp`, { method: 'POST', headers, body });
  expect(none.status === 401, `no token gave ${none.status}`);
  const wrong = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...headers, Authorization: 'Bearer not-the-token' }, body });
  expect(wrong.status === 401, `a wrong token gave ${wrong.status}`);
});

await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: { token: async () => token } }));

await check('2 glass_options lists 6 formats and 8 starters', async () => {
  const r = await call('glass_options');
  expect(!r.isError, texts(r).join(' '));
  const body = texts(r).join('\n');
  const formats = (lineAfter(body, 'Formats: ').match(/\d+ × \d+\)/g) ?? []).length;
  const starters = lineAfter(body, 'Starter presets: ').split('; ').length;
  expect(formats === 6, `${formats} formats`);
  expect(starters === 8, `${starters} starters`);
});

let siteLink = '';
await check('3 glass_render of the og format returns a link to a 1200 × 630 PNG', async () => {
  const r = await call('glass_render', { designs: [{ format: 'og', name: 'Acceptance', changes: { glass: { slatWidth: 33 } } }], preview: 'small' });
  expect(!r.isError, texts(r).join(' '));
  const body = texts(r)[0];
  const fileUrl = lineAfter(body, 'Design 1: ');
  siteLink = lineAfter(body, 'Open on the site: ');
  expect(fileUrl.startsWith(`${base}/files/`), `no download link in: ${body}`);
  expect(r.content.some((b) => b.type === 'image'), 'no preview image');
  const file = await fetch(fileUrl);
  expect(file.status === 200, `the download link gave ${file.status}`);
  expect(file.headers.get('Content-Type') === 'image/png', `type ${file.headers.get('Content-Type')}`);
  const { w, h } = pngSize(new Uint8Array(await file.arrayBuffer()));
  expect(w === 1200 && h === 630, `${w} × ${h}`);
  return `${w} × ${h}`;
});

await check('4 the site link reads back as the same design', async () => {
  expect(siteLink.startsWith(`${base}/#d=1.`), `no site link: ${siteLink}`);
  const r = await call('glass_link', { link: siteLink });
  expect(!r.isError, texts(r).join(' '));
  const design = JSON.parse(texts(r)[0]);
  expect(design.name === 'Acceptance', `name ${design.name}`);
  expect(design.glass.slatWidth === 33, `slatWidth ${design.glass.slatWidth}`);
  expect(design.export.width === 1200 && design.crop.target === 'og', `width ${design.export.width}, format ${design.crop.target}`);
});

await check('5 the site itself is still served', async () => {
  const res = await fetch(`${base}/`);
  expect(res.status === 200, `status ${res.status}`);
  expect((res.headers.get('Content-Type') ?? '').includes('text/html'), 'not HTML');
  expect((await res.text()).includes('<canvas'), 'the page has no canvas');
});

await check('6 a revoked token is refused', async () => {
  const revoked = process.env.GLASS_REVOKED_TOKEN;
  if (!revoked) throw new Skip('set GLASS_REVOKED_TOKEN to a token revoked at least 90 seconds ago');
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${revoked}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  expect(res.status === 401, `the revoked token gave ${res.status}`);
});

await check('7 a preset saves, lists, reads back, and a render can start from it', async () => {
  const name = 'Acceptance preset';
  const saved = await call('glass_presets', { action: 'save', name, overwrite: true, design: { format: 'og', changes: { glass: { slatWidth: 27 } } } });
  expect(!saved.isError, texts(saved).join(' '));
  expect(texts(await call('glass_presets', { action: 'list' }))[0].includes(name), 'the preset is not listed');
  const got = JSON.parse(texts(await call('glass_presets', { action: 'get', name }))[0]);
  expect(got.name === name && got.glass.slatWidth === 27, `read back ${got.name}, slatWidth ${got.glass?.slatWidth}`);
  const r = await call('glass_render', { designs: [{ start: { preset: name } }], preview: 'none' });
  expect(!r.isError, texts(r).join(' '));
  const link = lineAfter(texts(r)[0], 'Open on the site: ');
  const design = JSON.parse(texts(await call('glass_link', { link }))[0]);
  expect(design.glass.slatWidth === 27, `the render used slatWidth ${design.glass.slatWidth}`);
});

await check('8 three designs in one call return three links', async () => {
  const designs = [1, 2, 3].map((n) => ({ format: 'og', name: `Acceptance ${n}` }));
  const r = await call('glass_render', { designs, preview: 'small' });
  expect(!r.isError, texts(r).join(' '));
  const links = texts(r).map((t) => lineAfter(t, `Design ${texts(r).indexOf(t) + 1}: `));
  expect(links.length === 3 && links.every((l) => l.startsWith(`${base}/files/`)), `links: ${links.join(', ')}`);
  expect(new Set(links).size === 3, 'the links are not distinct');
  expect(r.content.filter((b) => b.type === 'image').length === 3, 'not three previews');
  const four = await call('glass_render', { designs: [...designs, { format: 'og' }] }).catch((e: unknown) => ({ isError: true, content: [{ type: 'text', text: String(e) }] }) as Result);
  expect(four.isError === true, 'four designs were accepted');
});

await check('9 the developer page and its API are not served without Access', async () => {
  for (const path of ['/developer', '/developer.html', '/api/admin/me', '/api/admin/tokens', '/api/admin/presets']) {
    const res = await fetch(`${base}${path}`, { redirect: 'manual' });
    // 403 from the Worker, or a redirect to the Access sign-in page.
    expect(res.status === 403 || (res.status >= 300 && res.status < 400), `${path} gave ${res.status}`);
  }
  const post = await fetch(`${base}/api/admin/tokens`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Glass-Studio': '1', Origin: base }, body: '{"name":"x"}' });
  expect(post.status === 403 || (post.status >= 300 && post.status < 400), `creating a token gave ${post.status}`);
});

await check('10 a file link that names nothing is 404', async () => {
  for (const path of ['/files/AAAAAAAAAAAAAAAAAAAAAA/nope.png', '/files/x', '/files/']) {
    const res = await fetch(`${base}${path}`);
    expect(res.status === 404, `${path} gave ${res.status}`);
  }
});

await client.close();
console.log(failures ? `${failures} failed` : 'All passed');
process.exit(failures ? 1 : 0);
