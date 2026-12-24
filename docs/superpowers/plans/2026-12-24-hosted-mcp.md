# Glass Studio Hosted MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve the Glass Studio tools from the `glass-studio` Cloudflare Worker over MCP, rendering stills in a Browser Run lab session, with access tokens made on an Access-protected developer page and a cloud preset library.

**Architecture:** A new `worker/` package is the Worker's server code. It handles only `/mcp`, `/files/*`, `/api/*` and `/developer`; everything else stays static. Design logic is imported from the app's pure modules in `src/`; pixels come from the site's own `/render` page driven through the browser binding. Tokens, counters and presets live in KV, rendered files in R2. Every binding is reached through a small interface so tests run in plain Vitest with fakes.

**Tech Stack:** TypeScript, Cloudflare Workers (static assets + `main`), `agents` (`createMcpHandler`) with the `@modelcontextprotocol/server` version it requires, `@cloudflare/playwright`, `zod` v4, `jose`, KV, R2, Cloudflare Access, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-hosted-mcp-design.md`

## Global Constraints

- Stills only. No `glass_render_video` on the hosted server.
- Tool names, input shapes and wording match the local server (`mcp/src/tools.ts`) wherever a tool exists in both.
- `glass_render` takes 1 to 3 designs. Supersample stays whatever the design says.
- Only `glass_render` opens a browser. Browser sessions are opened with `lab: true`.
- Token form: `gs_` + 32 random bytes in base64url. Only its SHA-256 is stored. A token is never logged, never put in an error message, never returned after creation.
- Missing, malformed or revoked token: HTTP 401, body `Unauthorized`, no other detail.
- 200 designs per token per UTC day; failed designs count.
- File ids: at least 128 random bits. Files kept 30 days (R2 lifecycle rule).
- `/developer` and `/api/admin/*`: the Worker verifies the `Cf-Access-Jwt-Assertion` header itself with `jose` against `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. Missing setting or failed check: 403. (`ctx.access` is not available to Workers with static assets.)
- Admin calls that change something: JSON body, header `X-Glass-Studio: 1`, `Origin` equal to the request's own origin.
- Everything read from KV or a request goes through `normalizeState` / `resolveRequest`.
- The Worker may import only page-free modules from `src/`. `mcp/` still never imports `src/`.
- Work on branch `hosted-mcp`. Deploy only to the `staging` environment (`glass-studio-staging`). Production deploy and production resources happen only when Andrew asks (Task 11).
- Never print a token or secret. Generate secrets into a file or pipe, not onto the terminal.
- Look up `agents`, `@cloudflare/playwright`, `jose` and Wrangler specifics in current docs (`npx ctx7@latest`, or the Cloudflare docs search) before using an API you have not verified.

## Review Focus

1. **Odd `Authorization` headers.** `bearer gs_…` in lower case, extra spaces, an empty value, a token in the query string. Expected: only `Bearer <token>` (scheme case-insensitive, one or more spaces) is accepted; everything else is a plain 401. Test in Task 6.
2. **A browser that dies partway through a batch.** Design 2 of 3 times out. Expected: design 1's file and link are still returned, designs 2 and 3 say why they failed, the session is closed, all three count toward the limit. Test in Task 4.
3. **Preset names that collide after slugging.** "Hero / v2" and "hero-v2". Expected: saving the second without `overwrite` is refused and the message names the existing preset. Test in Task 9.
4. **Access not configured.** `ACCESS_AUD` or `ACCESS_TEAM_DOMAIN` unset. Expected: 403 on `/developer` and on every `/api/admin/*` method, including GET. Test in Task 7.
5. **File paths that try to escape.** `/files/<id>/../x`, an unknown id, a right id with a wrong name, an encoded slash. Expected: 404, and the content type comes from what was stored, never from the URL. Test in Task 3.

---

## File Structure

```
shared/toolText.ts            wording and result formatters used by both servers (no imports)
shared/design.schema.json     JSON Schema of one design request; both servers are tested against it
src/agent/options.ts          options() and Options, moved out of api.ts (page-free)
src/cloud.ts                  site-side client for /api/admin/presets
src/developer.ts              developer page script
developer.html                developer page
worker/package.json, tsconfig.json, vitest.config.ts
worker/src/index.ts           fetch entry: route, hand everything else to ASSETS
worker/src/routes.ts          SERVER_PATHS and isServerPath()
worker/src/env.ts             Env type and the Kv / Bucket interfaces
worker/src/files.ts           store a file in R2, serve /files/<id>/<name>
worker/src/renderer.ts        Renderer / RenderSession interfaces and the lab-browser implementation
worker/src/tools.ts           registerHostedTools()
worker/src/mcp.ts             /mcp handler: auth, then createMcpHandler
worker/src/tokens.ts          create / check / list / revoke
worker/src/limits.ts          daily design counter
worker/src/access.ts          Access JWT check and the mutation guard
worker/src/admin.ts           /api/admin/* and /developer
worker/src/presets.ts         cloud preset library in KV
worker/src/testing.ts         in-memory Kv, Bucket and Renderer fakes (test-only)
worker/scripts/acceptance.ts  end-to-end check against a deployed environment
```

---

### Task 1: Shared wording and a page-free options module

**Files:**
- Create: `shared/toolText.ts`, `shared/design.schema.json`, `src/agent/options.ts`, `src/agent/options.test.ts`
- Modify: `src/agent/api.ts`, `mcp/src/tools.ts`, `mcp/src/tools.test.ts`, `mcp/tsconfig.json` (include `../shared`)

**Interfaces:**
- Produces, from `shared/toolText.ts` (no imports of any kind):
  - `TEXT`: an object of every tool title, description and field description now inline in `mcp/src/tools.ts`, keyed `options`, `render`, `link`, `presets`, `design.start`, `design.format`, `design.changes`, `design.name`, `preview`, `fileType`.
  - `kb(bytes: number): string`
  - `renderLines(i: number, where: string, r: { w: number; h: number; link: string; notes: string[] }, bytes: number): string` (the text block for one rendered design; `where` is a path locally, a URL when hosted)
  - `optionsLines(o: Options-shaped object, savedLabel: string, outputLine: string): string`
- Produces, from `src/agent/options.ts`: `export interface Options` and `export function options(savedNames: string[]): Options`, exactly as they are in `api.ts` today. `api.ts` re-exports both.

- [ ] **Step 1: Write the failing tests**
  - `src/agent/options.test.ts`: `options(['Mine'])` returns 6 formats, 8 starters, `saved` equal to `['Mine']`, and a non-empty `guide`.
  - `mcp/src/tools.test.ts`: new test `the design input matches the shared schema`: list tools through the in-memory client, take `glass_render`'s `inputSchema.properties.designs.items`, and expect it to deep-equal the parsed `shared/design.schema.json`.
- [ ] **Step 2: Run to verify failure**
  Run: `npm test -- src/agent/options.test.ts` and `npm --prefix mcp test`
  Expected: FAIL, `options.ts` not found; FAIL, `design.schema.json` not found.
- [ ] **Step 3: Implement**
  Move `options`/`Options` to `src/agent/options.ts`. Create `shared/toolText.ts` by lifting the strings and the two formatters out of `mcp/src/tools.ts` unchanged, and make `mcp/src/tools.ts` use them (import with the `.ts` extension). Generate `shared/design.schema.json` once from the local server's actual output and commit it.
- [ ] **Step 4: Run to verify pass**
  Run: `npm test && npm run typecheck && npm --prefix mcp test && npm --prefix mcp run typecheck`
  Expected: all pass; the local server's existing tests pass with no wording changes.
- [ ] **Step 5: Commit** `Share tool wording and move options out of the page-only module`

---

### Task 2: Worker scaffold that leaves the site alone

**Files:**
- Create: `worker/package.json`, `worker/tsconfig.json`, `worker/vitest.config.ts`, `worker/src/index.ts`, `worker/src/routes.ts`, `worker/src/env.ts`, `worker/src/testing.ts`, `worker/src/index.test.ts`
- Modify: `wrangler.jsonc`, root `package.json` (scripts), `.gitignore` (`worker/node_modules`)

**Interfaces:**
- Produces:
  - `routes.ts`: `export const SERVER_PATHS = ['/mcp', '/files/*', '/api/*', '/developer', '/developer/*', '/developer.html']` and `export function isServerPath(pathname: string): boolean`.
  - `env.ts`: `interface Kv { get(key: string): Promise<string | null>; put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>; delete(key: string): Promise<void>; list(opts: { prefix: string }): Promise<{ keys: { name: string }[] }> }`; `interface Bucket { put(key: string, body: Uint8Array, opts: { httpMetadata: { contentType: string } }): Promise<unknown>; get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null> }`; `interface Env { ASSETS: { fetch(r: Request): Promise<Response> }; KV: Kv; FILES: Bucket; BROWSER: unknown; ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; STAGING_TOKEN?: string }`.
  - `testing.ts`: `fakeKv(): Kv`, `fakeBucket(): Bucket & { keys(): string[] }`, `fakeEnv(over?: Partial<Env>): Env` (its `ASSETS.fetch` returns `new Response('site')`).
  - `index.ts`: `export default { fetch(request, env, ctx) }`. Non-server paths return `env.ASSETS.fetch(request)`. Server paths with no handler yet return 404.

**Config (`wrangler.jsonc`):** add `"main": "worker/src/index.ts"`, `"compatibility_flags": ["nodejs_compat"]`, `assets.binding: "ASSETS"`, `assets.run_worker_first` equal to `SERVER_PATHS`, `"browser": { "binding": "BROWSER" }`, and an `env.staging` block with `"name": "glass-studio-staging"` that repeats `assets`, `browser`, and its own `kv_namespaces` (`KV`) and `r2_buckets` (`FILES`, bucket `glass-studio-staging-files`). Top-level (production) KV and R2 bindings are added in Task 11. Root scripts: `"deploy:staging": "npm run build && wrangler deploy --env staging"`, `"worker:test": "npm --prefix worker test"`.

- [ ] **Step 1: Write the failing tests** (`worker/src/index.test.ts`)
  - `a site path is handed to the static assets untouched`: `GET /` and `GET /render` with `fakeEnv()` return body `site`.
  - `a site path still works when every server binding is broken`: same, with `KV`, `FILES` and `BROWSER` replaced by objects whose every method throws.
  - `wrangler sends exactly the server paths to the Worker`: read `../wrangler.jsonc`, strip comments, and expect `assets.run_worker_first` and `env.staging.assets.run_worker_first` to equal `SERVER_PATHS`.
  - `isServerPath`: true for `/mcp`, `/files/a/b.png`, `/api/admin/me`, `/developer`, `/developer.html`; false for `/`, `/render`, `/assets/main.js`, `/mcpx`, `/developers`.
- [ ] **Step 2: Run to verify failure** — `npm --prefix worker test`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** the files above. `worker/package.json` scripts: `test` (`vitest run`), `typecheck` (`tsc --noEmit`). `worker/tsconfig.json`: `Bundler` resolution, `allowImportingTsExtensions`, `noEmit`, `strict`, types `@cloudflare/workers-types`, include `src`, `scripts`, `../shared`.
- [ ] **Step 4: Run to verify pass** — `npm --prefix worker test && npm --prefix worker run typecheck && npm run build && npx wrangler deploy --dry-run --env staging`. Expected: tests pass; dry run bundles with no error.
- [ ] **Step 5: Commit** `Add the Worker scaffold; the site stays static`

---

### Task 3: Rendered files in R2

**Files:**
- Create: `worker/src/files.ts`, `worker/src/files.test.ts`
- Modify: `worker/src/index.ts` (route `/files/*`)

**Interfaces:**
- Consumes: `Bucket`, `fakeBucket` (Task 2).
- Produces:
  - `storeFile(bucket: Bucket, name: string, bytes: Uint8Array, mime: string): Promise<{ path: string; bytes: number }>` where `path` is `/files/<id>/<safeName>`, `<id>` is 16 random bytes in base64url, and `safeName` keeps only `[A-Za-z0-9._-]`, must end in `.png`, `.jpg` or `.webp`, else throws `Glass Studio could not name the file "<name>".`
  - `serveFile(bucket: Bucket, pathname: string): Promise<Response>`: 200 with the stored content type, `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`; otherwise 404.

- [ ] **Step 1: Write the failing tests**
  - `a stored file comes back byte for byte with its stored type`.
  - `two files with the same name get different paths`.
  - `the id carries at least 128 bits` (22 base64url characters).
  - `paths that do not name a stored file are 404`: unknown id; right id with another name; `/files/<id>/../x`; `/files/<id>/a%2Fb.png`; `/files/<id>`; `/files/`.
  - `the content type is the stored one`: store as `image/png`, request the same key; type is `image/png` whatever the URL's extension handling.
  - `a name with no allowed extension is refused`: `x.svg`, `x`, `x.png.html`.
- [ ] **Step 2: Run to verify failure** — `npm --prefix worker test -- files`. Expected: FAIL, `files.ts` not found.
- [ ] **Step 3: Implement** `storeFile` and `serveFile`; `index.ts` sends `GET /files/*` to `serveFile` and other methods to 405.
- [ ] **Step 4: Run to verify pass** — `npm --prefix worker test && npm --prefix worker run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Store rendered files in R2 behind unguessable links`

---

### Task 4: Walking skeleton on staging: `/mcp`, options, render, link

**Files:**
- Create: `worker/src/renderer.ts`, `worker/src/tools.ts`, `worker/src/mcp.ts`, `worker/src/tools.test.ts`, `worker/src/mcp.test.ts`, `worker/scripts/acceptance.ts`
- Modify: `worker/src/index.ts`, `worker/src/testing.ts`, `worker/package.json` (script `acceptance`)

**Interfaces:**
- Consumes: `shared/toolText.ts`, `shared/design.schema.json`, `src/agent/options.ts`, `resolveRequest` from `src/agent/request.ts`, `designLink`/`readDesignLink` from `src/link.ts`, `storeFile` (Task 3).
- Produces:
  - `renderer.ts`:
    `interface Rendered { name: string; mime: string; w: number; h: number; base64: string; previewBase64: string | null; link: string; notes: string[] }`
    `interface RenderSession { render(req: unknown, saved: Record<string, unknown>, opts: { siteUrl: string; fileType?: 'png' | 'webp' | 'jpeg'; preview: 'none' | 'small' | 'normal' }): Promise<Rendered>; close(): Promise<void> }`
    `interface Renderer { open(origin: string): Promise<RenderSession> }`
    `labRenderer(browser: unknown, timeoutMs = 120_000): Renderer`: `launch(browser, { lab: true })` from `@cloudflare/playwright`, new page, `goto(origin + '/render')`, wait for `glassStudio` or `glassStudioError` on `window`, check `capabilities().webgl2`, then each `render` is one `page.evaluate` of `window.glassStudio.renderImage(...)` raced against `timeoutMs`. Messages: `Cloud rendering is unavailable right now.` (no browser, no page, no WebGL2) and `This design took longer than <n> seconds to render in the cloud. Try a smaller size or a lower supersample.`
  - `testing.ts`: `fakeRenderer(script?: (req: unknown, n: number) => Rendered | Error): Renderer & { opened: number; closed: number }`.
  - `tools.ts`: `registerHostedTools(server: McpServer, deps: { origin: string; renderer: Renderer; bucket: Bucket; saved(): Promise<Record<string, unknown>>; spend(n: number): Promise<{ ok: true } | { ok: false; message: string }> }): void`. Registers `glass_options`, `glass_render`, `glass_link` in this task. In this task `saved` returns `{}` and `spend` returns `{ ok: true }`.
  - `mcp.ts`: `handleMcp(request: Request, env: Env, ctx: ExecutionContext, authorize: (request: Request) => Promise<{ tokenId: string } | null>): Promise<Response>`. `authorize` returning null gives 401 `Unauthorized`. Uses `createMcpHandler` with `route: '/mcp'`.
- Skeleton auth (replaced in Task 6): `authorize` accepts a bearer token whose SHA-256 equals the SHA-256 of `env.STAGING_TOKEN`; with `STAGING_TOKEN` unset it accepts nothing.

**Hosted wording** (differs from local only where the place differs):
- `glass_render` description: the local text with "one to three designs", "Each full-size file is stored for 30 days; the result gives its download link, …", plus `Rendering runs in the cloud without a GPU: allow about 10 seconds for a link preview, 25 for a web hero or story, 45 for cover art.`
- Options: saved label `Saved presets (cloud library)`, output line `Images are returned as download links, kept for 30 days.`
- No `outputDir` input.

- [ ] **Step 1: Write the failing tests**
  `tools.test.ts` (in-memory MCP client, `fakeRenderer`, `fakeBucket`):
  - `the tool list is options, render, link` (presets is added in Task 9; no video).
  - `the design input matches the shared schema` (same assertion as Task 1).
  - `glass_options answers without opening a browser`: `opened` stays 0; text lists 6 formats and 8 starters.
  - `glass_link gives a link without opening a browser`, and `glass_link reads a link back to the same design`.
  - `glass_render returns a download link, the site link and a preview per design`: 2 designs; 2 text blocks each holding `https://example.test/files/`, 2 image blocks; `fakeBucket().keys()` has 2 entries; one session opened and closed.
  - `more than three designs is refused` by the schema.
  - `a browser that fails partway still returns what finished` (Review Focus 2): script makes design 2 throw the timeout error; expect design 1's link present, designs 2 and 3 marked failed with the reason, `closed` is 1, `isError` not set; with all three failing, `isError` is true.
  - `nothing is stored for a failed design`.
  - `spend refusing stops the call before a browser opens`: `spend` returns `{ ok: false, message: 'x' }`; result is that message, `opened` is 0.
  `mcp.test.ts`:
  - `no token, 401 and nothing else` (body exactly `Unauthorized`, no `WWW-Authenticate` detail naming a reason).
  - `an authorized initialize answers with the server name glass-studio`.
- [ ] **Step 2: Run to verify failure** — `npm --prefix worker test`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** `renderer.ts`, `tools.ts`, `mcp.ts`, wire `/mcp` in `index.ts`. After a render, decode `base64` to bytes, `storeFile`, and build the text with `renderLines(i, origin + path, …)`. Install the `@modelcontextprotocol/server` version `agents` requires (`npm view agents peerDependencies`).
- [ ] **Step 4: Run to verify pass** — `npm --prefix worker test && npm --prefix worker run typecheck`. Expected: PASS.
- [ ] **Step 5: Write `worker/scripts/acceptance.ts`**
  Reads `GLASS_URL` and `GLASS_TOKEN` from the environment, connects with the MCP client's Streamable HTTP transport and a bearer header, and checks, printing `PASS`/`FAIL` per line and exiting non-zero on any failure:
  1. without a token the endpoint answers 401;
  2. `glass_options` lists 6 formats and 8 starters;
  3. `glass_render` of the `og` format returns a link, and fetching it gives a PNG of 1200 × 630;
  4. the returned site link, read back with `glass_link`, gives the same design;
  5. `GET /` still returns the site's HTML.
  It prints each call's duration.
- [ ] **Step 6: Create staging resources and deploy**
  Create the staging KV namespace and R2 bucket, put their ids in `env.staging`, add the 30-day lifecycle rule (`wrangler r2 bucket lifecycle add glass-studio-staging-files --expire-days 30`). Generate the staging token into `.superpowers/staging-token` (mode 600, never printed) and pipe it to `wrangler secret put STAGING_TOKEN --env staging`. Run `npm run deploy:staging`.
- [ ] **Step 7: Run the acceptance script against staging**
  Run: `GLASS_URL=https://glass-studio-staging.webspenser.workers.dev GLASS_TOKEN="$(cat .superpowers/staging-token)" npm --prefix worker run acceptance`
  Expected: 5 of 5 PASS; the `og` render under 20 s.
- [ ] **Step 8: Commit** `Serve Glass Studio tools over MCP from a staging Worker`

---

### Task 5: Live check with Andrew (stop here and ask)

This task is a human checkpoint. It is one of the four reasons an executor stops.

- [ ] **Step 1: Hand over.** Tell Andrew the staging MCP address (`https://glass-studio-staging.webspenser.workers.dev/mcp`), where the staging token is (`.superpowers/staging-token`), and ask him to add it to claude.ai (custom connector, bearer token header), MediaPlex and Claude Code, then in each: call `glass_options`, render one hero, render three heroes in one call.
- [ ] **Step 2: Record** in the ledger, for claude.ai and for MediaPlex: did one hero (about 25 s) come back; did three (about 70 s); did the agent see the preview image.
- [ ] **Step 3: Apply the spec's rulings.**
  - Preview not seen in either client: also store the preview with `storeFile` (name `<name>-preview.jpg`) and add a `Preview: <url>` line to `renderLines` for every client. Test first: `glass_render` text holds a `Preview:` link and the bucket holds two entries per design.
  - Three stills too slow in either client: lower `designs` max to what fit and say so in `TEXT.render` for the hosted server. Test first: the schema refuses one more than the new maximum.
  - One hero too slow in either client: **stop**. This needs a start-then-check pair of tools, which changes the design. Bring it to Andrew.
- [ ] **Step 4: Run** `npm --prefix worker test`, redeploy staging if anything changed, rerun the acceptance script. Commit `Adjust the hosted result to what the clients can show`.

---

### Task 6: Tokens and the daily limit

**Files:**
- Create: `worker/src/tokens.ts`, `worker/src/tokens.test.ts`, `worker/src/limits.ts`, `worker/src/limits.test.ts`
- Modify: `worker/src/index.ts` (authorize from KV; drop `STAGING_TOKEN`), `worker/src/env.ts`, `worker/src/mcp.test.ts`

**Interfaces:**
- Consumes: `Kv`, `fakeKv`.
- Produces:
  - `interface TokenRecord { id: string; name: string; created: string; lastUsed: string | null }` (`id` is 12 hex characters taken from the hash; ISO dates).
  - `createToken(kv: Kv, name: string, now: Date): Promise<{ token: string; record: TokenRecord }>`. Name trimmed, 1 to 60 characters, else throws `Give the token a name of 1 to 60 characters.` At most 20 tokens, else throws `There are already 20 tokens. Revoke one first.` KV key `token:<sha256 hex>`.
  - `bearerOf(request: Request): string | null`.
  - `checkToken(kv: Kv, bearer: string | null, now: Date): Promise<TokenRecord | null>`. Writes `lastUsed` only when it is missing or more than an hour old.
  - `listTokens(kv: Kv): Promise<TokenRecord[]>` (newest first), `revokeToken(kv: Kv, id: string): Promise<boolean>`.
  - `DAILY_DESIGNS = 200`; `spend(kv: Kv, tokenId: string, n: number, now: Date): Promise<{ ok: true } | { ok: false; message: string }>`. Key `count:<tokenId>:<YYYY-MM-DD>` (UTC), `expirationTtl` 172800. Refuses when the count plus `n` would pass 200, with `This token has reached its limit of 200 designs for today. The limit resets at 00:00 UTC.` Refusing spends nothing.

- [ ] **Step 1: Write the failing tests**
  `tokens.test.ts`:
  - `a new token starts with gs_ and carries 32 random bytes`.
  - `the store never holds the token`: after `createToken`, no KV key or value contains the token string.
  - `a made token checks out; anything else does not`: wrong token, `gs_` alone, empty string, null.
  - Review Focus 1, `only a Bearer header is read`: `bearerOf` returns the token for `Bearer x`, `bearer x`, `Bearer   x`; null for `x`, `Basic x`, `Bearer`, an empty header, and a request with `?token=x` and no header.
  - `a revoked token stops checking out`, and `revoking an unknown id returns false`.
  - `last used is written at most once an hour`: two checks 10 minutes apart write once; a third 61 minutes later writes again.
  - `names are trimmed and bounded`; `the 21st token is refused`.
  `limits.test.ts`:
  - `200 designs pass and the 201st is refused`, `a call that would pass the limit spends nothing`, `the count starts again on the next UTC day`, `tokens count separately`.
  `mcp.test.ts`: `a made token reaches the tools and a revoked one gets 401`.
- [ ] **Step 2: Run to verify failure** — `npm --prefix worker test`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement**; in `index.ts`, `authorize` becomes `checkToken(env.KV, bearerOf(request), new Date())` and the tools' `spend` becomes `spend(env.KV, tokenId, n, new Date())`. Remove `STAGING_TOKEN` from `Env` and code.
- [ ] **Step 4: Run to verify pass** — `npm --prefix worker test && npm --prefix worker run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Check access tokens and cap designs per token per day`

(Staging has no way to make a token until Task 7 is deployed; it is redeployed there.)

---

### Task 7: Access check and the admin API for tokens

**Files:**
- Create: `worker/src/access.ts`, `worker/src/access.test.ts`, `worker/src/admin.ts`, `worker/src/admin.test.ts`
- Modify: `worker/src/index.ts` (route `/api/admin/*`, `/developer*`)

**Interfaces:**
- Consumes: tokens (Task 6).
- Produces:
  - `type VerifyJwt = (jwt: string, teamDomain: string, aud: string) => Promise<{ email?: string }>`; `joseVerify: VerifyJwt` (`createRemoteJWKSet(new URL(teamDomain + '/cdn-cgi/access/certs'))`, `jwtVerify` with `issuer: teamDomain`, `audience: aud`).
  - `requireAccess(request: Request, env: Env, verify?: VerifyJwt): Promise<{ email: string } | Response>`. The `Response` is always 403 with body `Forbidden`.
  - `guardMutation(request: Request): Response | null`: for methods other than GET and HEAD, requires `X-Glass-Studio: 1`, an `Origin` equal to the request URL's origin, and for requests with a body `Content-Type: application/json`; else 403.
  - `handleAdmin(request: Request, env: Env, verify?: VerifyJwt): Promise<Response>`:
    `GET /api/admin/me` → `{ email }`;
    `GET /api/admin/tokens` → `{ tokens: TokenRecord[] }`;
    `POST /api/admin/tokens` with `{ name }` → 201 `{ token, record }`;
    `DELETE /api/admin/tokens/<id>` → 204, or 404;
    `/developer`, `/developer/`, `/developer.html` → after `requireAccess`, `env.ASSETS.fetch` of `/developer`;
    anything else under `/api/` → 404. Errors thrown by `createToken` become 400 `{ error: message }`. All JSON answers carry `Cache-Control: no-store`.

- [ ] **Step 1: Write the failing tests** (a fake `verify` that accepts the JWT `good` and throws otherwise)
  - Review Focus 4, `with Access not configured everything is 403`: `ACCESS_AUD` unset, then `ACCESS_TEAM_DOMAIN` unset; `GET /developer`, `GET /api/admin/me`, `GET /api/admin/tokens`, `POST /api/admin/tokens`, `DELETE /api/admin/tokens/x` all 403, and the fake `verify` is never called.
  - `no Access header is 403`, `a header that fails the check is 403`, `the check is given the configured team domain and audience`.
  - `me returns the signed-in email`.
  - `creating a token returns it once`: POST returns the token; a following GET list holds its name and id and no field containing the token.
  - `a change without the custom header, from another origin, or without JSON is 403` and creates nothing.
  - `revoking removes it from the list`; `revoking an unknown id is 404`.
  - `the developer page is served only after the check`.
  - `admin answers are never cached`.
- [ ] **Step 2: Run to verify failure** — `npm --prefix worker test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass** — `npm --prefix worker test && npm --prefix worker run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Guard the developer page and token API with Cloudflare Access`

---

### Task 8: Developer settings page

**Files:**
- Create: `developer.html`, `src/developer.ts`, `src/developerView.ts`, `src/developerView.test.ts`
- Modify: `vite.config.ts` (third input `developer`), `src/style.css`, `index.html` (a small "Developer" link in the page footer or panel foot)

**Interfaces:**
- Consumes: the admin API (Task 7).
- Produces: `src/developerView.ts`, page-free and tested: `tokenRows(tokens: TokenRecord[], now: Date): { id: string; name: string; created: string; lastUsed: string }[]` (dates as `24 Dec 2026`; `lastUsed` is `Never` when null) and `connectSnippets(origin: string): { claudeCode: string; claudeAi: string; generic: string }` (the `claude mcp add --transport http glass-studio <origin>/mcp --header "Authorization: Bearer <token>"` line; the claude.ai steps; the plain URL and header).

**Page behaviour (exact copy):**
- Heading `Developer settings`. Line: `Signed in as <email>.`
- Section `MCP address` showing `<origin>/mcp` with a copy button.
- Section `Access tokens`: a name field with placeholder `Where will this token be used? e.g. MediaPlex`, button `Create token`.
- After creating: a box with the token, a `Copy` button, and `Copy this token now. It will not be shown again.` The box goes away on the next page load or when another token is created.
- Table: Name, Created, Last used, and a `Revoke` button per row. Revoke asks in-page (not a browser dialog): `Revoke "<name>"? Anything using it stops working within about a minute.` with `Revoke` and `Cancel`.
- Under the table: `Each token can render 200 designs a day.`
- Section `How to connect` with the three snippets.
- A failed call shows the server's `error` text, or `Something went wrong. Try again.`
- The token is held only in a variable for the life of that box: never in `localStorage`, the URL or the console.

- [ ] **Step 1: Write the failing tests** (`src/developerView.test.ts`): `rows show Never for an unused token and plain dates otherwise`; `the Claude Code line carries the address and a placeholder, never a real token`; `snippets use the page's own origin`.
- [ ] **Step 2: Run to verify failure** — `npm test -- developerView`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the view module, then `developer.html` and `src/developer.ts` in the site's existing visual style (reuse `src/style.css` tokens; no framework).
- [ ] **Step 4: Run to verify pass** — `npm test && npm run typecheck && npm run build`. Expected: PASS; `dist/developer.html` exists.
- [ ] **Step 5: Check the page in a browser.** Run the Worker locally (`npx wrangler dev --env staging`) with a local-only Access stand-in: start it with `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` unset and confirm `/developer` is 403; then drive the page against a small local stub of the admin API (or a dev-only verify) to confirm create, copy-once, list and revoke, in light and dark, at 390 px and 1280 px wide. Record what was seen in the ledger.
- [ ] **Step 6: Commit** `Add the developer settings page`

---

### Task 9: Cloud preset library and `glass_presets`

**Files:**
- Create: `worker/src/presets.ts`, `worker/src/presets.test.ts`
- Modify: `worker/src/tools.ts`, `worker/src/tools.test.ts`, `worker/src/admin.ts`, `worker/src/admin.test.ts`, `worker/src/index.ts`

**Interfaces:**
- Consumes: `Kv`; `normalizeState` from `src/state.ts`; `resolveRequest`.
- Produces:
  - `slugName(name: string): string` (lower case, runs of anything outside `a-z0-9` become `-`, trimmed of `-`; empty result throws `Give the preset a name with at least one letter or number.`).
  - `loadPresets(kv: Kv): Promise<Record<string, unknown>>` (preset name → state; entries that fail to parse are skipped).
  - `getPreset(kv: Kv, name: string): Promise<unknown | null>`.
  - `savePreset(kv: Kv, state: { name: string }, overwrite: boolean): Promise<void>`. Key `preset:<slug>`. An existing key without `overwrite` throws `A preset named "<existing name>" already exists. Pass overwrite to replace it.` More than 200 presets throws `The cloud library is full (200 presets). Delete one first.` A state over 200,000 characters of JSON throws `This design is too large to save.`
  - `deletePreset(kv: Kv, name: string): Promise<boolean>`.
  - Tool `glass_presets` (list / get / save) registered by `registerHostedTools`, with `deps.presets: { load(): Promise<Record<string, unknown>>; save(state: { name: string }, overwrite: boolean): Promise<void> }` added; `deps.saved` now loads from KV.
  - Admin: `GET /api/admin/presets` → `{ names: string[] }`; `GET /api/admin/presets/<slug>` → the state or 404; `PUT /api/admin/presets/<slug>` with `{ state, overwrite }` → 204 (the body's state is normalized and its name decides the key; a slug in the URL that does not match is 400); `DELETE /api/admin/presets/<slug>` → 204 or 404.

- [ ] **Step 1: Write the failing tests**
  `presets.test.ts`:
  - `a saved preset loads back under its name`.
  - Review Focus 3, `names that slug the same collide`: save `Hero / v2`, then `hero-v2` without overwrite; the error names `Hero / v2`; with overwrite it replaces it.
  - `a name with nothing usable is refused` (`"///"`, `""`).
  - `what is stored is the normalized design`: save a state with an unknown key and 40 shapes; the loaded one has no unknown key and 16 shapes.
  - `a broken entry is skipped, not fatal`; `the 201st preset is refused`; `an oversized design is refused`.
  `tools.test.ts`:
  - `the tool list now has presets`.
  - `a design can start from a cloud preset`; `glass_options lists cloud presets as saved`.
  - `glass_presets save then get returns the same design`; `save without overwrite onto an existing name fails with the reason`.
  `admin.test.ts`: `presets list, read, write and delete behind Access`; `a write without the custom header changes nothing`.
- [ ] **Step 2: Run to verify failure** — `npm --prefix worker test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass** — `npm --prefix worker test && npm --prefix worker run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Add the cloud preset library and the presets tool`

---

### Task 10: Cloud library in the site's Presets panel

**Files:**
- Create: `src/cloud.ts`, `src/cloud.test.ts`
- Modify: `src/ui/panel.ts`

**Interfaces:**
- Consumes: the admin preset API (Task 9).
- Produces (`src/cloud.ts`, taking `fetch` as a parameter so it is testable):
  - `cloudSignedIn(f?: typeof fetch): Promise<boolean>`: `GET /api/admin/me` with `redirect: 'manual'`; true only for a 200 with JSON. Any other outcome, including a thrown error or an opaque redirect, is false.
  - `cloudList(f?): Promise<string[]>`, `cloudGet(name: string, f?): Promise<StudioState>` (through `normalizeState`), `cloudSave(state: StudioState, overwrite: boolean, f?): Promise<void>`, `cloudDelete(name: string, f?): Promise<void>`. Failures throw `Error` with the server's `error` text, or `The cloud library could not be reached.`

**Panel behaviour (exact copy):** inside the Presets folder, a sub-folder `Cloud library`.
- Signed out: one button, `Sign in to use the cloud library`, which opens `/developer` in a new tab. Nothing else.
- Signed in: a list of cloud presets; `Load from cloud`, `Save to cloud`, `Delete from cloud`. Saving onto an existing name asks in the banner area: `"<name>" is already in the cloud library. Save again to replace it.` and the second click within 10 seconds passes `overwrite`. Success messages: `Saved "<name>" to the cloud library.`, `Deleted "<name>" from the cloud library.`
- The sign-in check runs once when the panel is first built and again when the window regains focus. It must not delay or block the panel.

- [ ] **Step 1: Write the failing tests** (`src/cloud.test.ts`, fake `fetch`): `signed in only on a 200 JSON answer` (200 JSON true; 403, opaque redirect, HTML 200, thrown error all false); `a loaded preset is normalized`; `a save sends the custom header and JSON`; `the server's reason is the error message`; `an unreachable server gives the plain message`.
- [ ] **Step 2: Run to verify failure** — `npm test -- cloud`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `src/cloud.ts`, then the panel folder.
- [ ] **Step 4: Run to verify pass** — `npm test && npm run typecheck && npm run build`. Expected: PASS.
- [ ] **Step 5: Check in a browser** with `npm run preview` (no Worker): the Presets panel shows only the sign-in button, the rest of the studio works, and the console has no errors. Record in the ledger.
- [ ] **Step 6: Commit** `Add the cloud library to the Presets panel`

---

### Task 11: Staging end to end, README, and production rollout (stop and ask before production)

**Files:**
- Modify: `README.md`, `worker/scripts/acceptance.ts`, `wrangler.jsonc`

- [ ] **Step 1: Extend the acceptance script.** Add: 6. a made token works and, after revoke, stops within 90 s; 7. `glass_presets` save, list, get round trip, then a render starting from that preset; 8. three designs in one call return three links (or the maximum settled in Task 5); 9. `/developer` and `/api/admin/me` without Access are not served (403 or an Access redirect); 10. `/files/<id>/nope.png` is 404. Checks 6 and 7 need a token: the script reads it from `GLASS_TOKEN`.
- [ ] **Step 2: Write the README section** "Hosted MCP server": what it is; the address; connecting from Claude Code, claude.ai and a generic client; tokens and the daily limit; files kept 30 days; expected render times per format; cloud presets; the lab-session caveat; **Access setup** as numbered dashboard steps (Zero Trust → Access → Applications → Add self-hosted; application domains `<site>/developer` and `<site>/api/admin`; policy: allow one email; copy the audience tag and team domain into the Worker's `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` variables); the build command for dashboard auto-deploys (`npm ci && npm --prefix worker ci && npm run build`); how to run the tests and the acceptance script.
- [ ] **Step 3: Ask Andrew to set up Access for staging** (README steps, with the staging address), then set `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` in `env.staging.vars`, deploy staging, and have him create a token on the staging developer page and put it in `.superpowers/staging-token` himself.
- [ ] **Step 4: Run everything.**
  Run: `npm test && npm run typecheck && npm --prefix mcp test && npm --prefix mcp run typecheck && npm --prefix worker test && npm --prefix worker run typecheck`, then the acceptance script against staging.
  Expected: all suites pass; acceptance 10 of 10.
- [ ] **Step 5: Commit** `Document the hosted server and finish the staging checks`
- [ ] **Step 6: Stop. Ask Andrew before production.** Production rollout, only on his word: create the production KV namespace and the `glass-studio-files` bucket with its 30-day lifecycle rule; add the top-level bindings and vars to `wrangler.jsonc`; Andrew creates the production Access application; `npm run deploy`; run the acceptance script against production with a token he creates; confirm the site still loads and exports. Then offer to delete the staging Worker, namespace and bucket.
