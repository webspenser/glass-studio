# Glass Studio hosted MCP server: design

Date: 2026-12-24
Status: awaiting approval

## Intent and why

Andrew makes brand images in three places: by hand on the Glass Studio
site, through agents in MediaPlex (his own tool, similar to n8n, where AI
agents call tools), and in claude.ai projects. Today only the site and
Claude Code on his Mac can produce real Glass Studio images. Images made
in a claude.ai project come from somewhere else and do not match.

He wants one Glass Studio renderer behind every outlet, so the same
preset gives the same picture wherever it is asked for. MediaPlex agents
and claude.ai run on servers, so nothing on his Mac can be in the loop:
the pictures must be rendered in the cloud.

The local MCP server (design of 2026-12-20, shipped) stays as it is. This
adds a hosted way in.

## What was measured first

A throwaway test on 2026-12-24 rendered the live site's render page in a
Cloudflare Browser Run **lab session** (software WebGL2, 4 cores):

| Still | Supersample | Time |
|---|---|---|
| Link preview 1200×630 | 2 | 7.9 s |
| LinkedIn post 1200×1200 | 2 | 15.7 s |
| Web hero 1920×1080 | 2 | 22.5 to 24.2 s |
| Story 1080×1920 | 2 | 23.4 s |
| Cover 2550×1650 | 2 | 44.6 s |
| Web hero 1920×1080 | 1 | 6.4 s |

Browser start took about 1 s and page load 1 to 2 s. WebGL2 and
half-float render targets both worked, so the renderer ran unchanged.
Against a local GPU render of the same design, 96% of channel values were
equal and the rest differed by 1 level of 255. Standard (non-lab)
sessions return no WebGL context at all and cannot be used.

## Goals

- An agent in MediaPlex, claude.ai or Claude Code can render a Glass
  Studio still (PNG, WebP, JPEG) through one hosted MCP server, with no
  machine of Andrew's switched on.
- The same tools, the same design request and the same wording as the
  local server, so an agent that knows one knows the other.
- The agent sees what it rendered: a small preview comes back in the
  result.
- The full file comes back as a download link.
- Every render comes back with a link that opens the same design on the
  site. A link copied from the site can be a starting point.
- One preset library in the cloud that every outlet reads and can save
  into, and that Andrew can load from and save to on the site.
- A developer settings page on the site where Andrew creates, names and
  revokes access tokens. One token per outlet.
- Up to three designs in one call.

## Non-goals

- Video. Stills only. The hosted server does not offer
  `glass_render_video`.
- Accounts or sign-up. Andrew is the only person who creates tokens.
- OAuth sign-in for connectors. Tokens are plain bearer tokens.
- A GPU renderer. Possible later behind the same interface.
- Changing or replacing the local MCP server, or pointing it at the cloud
  preset library.
- A gallery or history of rendered files.
- Large batches.

## Anti-goals

These would make it a failure even if it technically works:

- A second implementation of the design logic or the renderer. The
  hosted server drives the same render page the local server drives.
- A token, or anything a token can be rebuilt from, readable after the
  moment it is created: in storage, in logs, in an error message or in
  the page.
- The developer page or its API reachable without passing Cloudflare
  Access.
- The public site breaking or slowing down because server code was added
  to its Worker.
- Megabytes of image data in the agent's context. Full files go to
  storage; only the small preview is returned inline.
- An unbounded bill. Anyone holding a token must hit a daily ceiling.

## Constraints

- Cloudflare only: Workers, Browser Run, KV, R2, Access. Account:
  webspenser. Site address: `https://glass-studio.webspenser.workers.dev`.
- Browser Run lab sessions are marked experimental and "do not use for
  production workloads"; Cloudflare may change them at any time. Andrew
  accepted this for now. The renderer must sit behind one small interface
  so it can be replaced.
- The account is on Workers Paid (Andrew, 2026-12-24). Browser Run on
  that plan: 10 browser-hours a month included (about 1,500 hero stills),
  then $0.09 an hour (Cloudflare docs, read 2026-12-24). The Free plan's
  limits (10 minutes a day, 60 s browser timeout, one new browser every
  20 s) do not apply and are not designed for.
- MediaPlex connects to MCP servers over HTTP and can send an
  `Authorization: Bearer` header (Andrew, 2026-12-24). No separate REST
  endpoint is needed. Not yet known: how long MediaPlex waits for one tool
  call, and whether its agents see an image block returned by a tool.
- claude.ai custom connectors accept a static bearer token in a request
  header (claude.com connector docs, read 2026-12-24). Not documented: how
  long claude.ai waits for one tool call, and whether it shows an image
  block returned by a tool.
- Access can protect a single path on a `workers.dev` address by making a
  self-hosted Access application whose domain is that path (Cloudflare
  Workers docs, "Protect a specific hostname, Custom Domain, or path").
- Repository rules carry over: TypeScript, no framework, tests with
  Vitest. Unlike the local Node server, the Worker may import the app's
  pure modules from `src/` (design request, settings guide, links, state,
  looks, presets), because it is bundled from the same source and this is
  the same code, not a copy. It must not import anything that needs a
  page or WebGL.

## Approaches

Three were considered.

1. **Server code in the existing `glass-studio` Worker.** One deploy
   serves the site, the MCP endpoint and the developer page. The render
   page and the server always come from the same build. One plain bearer
   token works in every outlet. Cost: the site is no longer static-only,
   and a server bug could affect it.
2. **A separate `glass-studio-api` Worker.** Same parts, own deploy, site
   untouched. Cost: two deploys, cross-origin calls from the site for
   presets, and the render page can drift from the server.
3. **No token page; Cloudflare Access does all sign-in.** Access in front
   of the MCP endpoint, its managed OAuth for claude.ai, an Access service
   token for MediaPlex. Least code. Cost: tokens live in the Cloudflare
   dashboard, MediaPlex must send two Access headers, claude.ai through
   Access OAuth is untested, and it is harder to open to others later.

**Andrew picked 1**, with Cloudflare Access guarding only the developer
page.

## How it works

```
MediaPlex / claude.ai / Claude Code
        |  POST /mcp   Authorization: Bearer gs_...
        v
glass-studio Worker ── token check (KV) ── daily limit (KV)
        |
        |  lab browser session (Browser Run binding)
        v
   <site>/render  ── window.glassStudio.renderImage(...)
        |
        +── full file  -> R2  -> https://<site>/files/<id>/<name>.png
        +── preview    -> returned inline (JPEG, 768 px)
        +── link       -> https://<site>/#d=1....

Andrew ── Cloudflare Access ── /developer  (tokens)
                             └ /api/admin/* (tokens, presets)
```

### Routes on the Worker

| Path | Who | What |
|---|---|---|
| `/mcp` | token holders | MCP over Streamable HTTP, stateless |
| `/files/<id>/<name>` | anyone with the URL | a rendered file from R2 |
| `/developer` | Andrew, through Access | the developer settings page |
| `/api/admin/*` | Andrew, through Access | token and preset calls from the site |
| everything else | public | the static site, as today |

Server code runs only for the first four. All other requests are served
as static assets exactly as now.

### Tools

Same names, input shapes and wording as the local server where the tool
exists in both.

| Tool | Hosted behaviour |
|---|---|
| `glass_options` | Same. "Saved" presets are the cloud library. |
| `glass_render` | 1 to 3 designs. Each returns: file URL, size, format, the design link, notes, and a preview image. No `outputDir`. |
| `glass_link` | Same. |
| `glass_presets` | list / get / save, against the cloud library. Overwrite needs the flag, as locally. |
| `glass_render_video` | Not offered. |

A design request is unchanged: `start` (preset, link, look or state),
`format`, `changes`, `name`. The supersample stays whatever the design
says, so a hosted render is the picture the site would export.

Designs in one call render one after another in one browser session. If
one fails the others are still returned, and the failed one says why.

Only `glass_render` opens a browser. `glass_options`, `glass_link` and
`glass_presets` run the app's pure modules inside the Worker and answer
at once. (Author's call. If one of those modules turns out to need a
page, that tool goes through the browser instead and does not count
toward the daily limit.)

### Rendering

A `Renderer` with one method, the same shape as the local server's
`Studio.call(method, ...args)`: call `window.glassStudio[method]` in the
render page and return the result. The hosted one opens a lab browser
session through the Worker's browser binding, loads `/render` from the
same origin the request arrived on, checks `capabilities()`, runs the
call, and closes the session. Every other part of the server knows only
this interface.

When the lab browser cannot give a WebGL2 context, cannot start, or a
render passes its time limit, the tool returns a plain message that cloud
rendering is unavailable or took too long, and nothing is stored.

### Files

Full files go to an R2 bucket under a random id of at least 128 bits. The
URL is not guessable and needs no token, so an agent can hand it to a
person or to another tool. Files are deleted after 30 days by a bucket
lifecycle rule. File names follow the same pattern as the site's exports.

### Tokens

- Made on the developer page: Andrew types a name ("MediaPlex",
  "claude.ai"), the page shows the token once with a copy button, and says
  it will not be shown again.
- Form: `gs_` followed by 32 random bytes in base64url.
- Stored: only the SHA-256 of the token, with the name, the created date
  and the last-used date. Lookup is by hash.
- The page lists tokens by name with created and last-used dates and a
  revoke button. Tokens are looked up in KV, so a revoked token can keep
  working for up to about a minute. The page says so. (Author's call.)
- Last-used is written at most once an hour per token.
- Each token may render 200 designs a day. A design that fails still
  counts, because it used browser time. Past the limit, the tool says the
  daily limit is reached and when it resets. (Author's call.)
- A missing, malformed or revoked token gets HTTP 401 with no detail
  about which.

### Developer page and Access

- `/developer` is a page in the same Vite build, in the site's visual
  style. It also shows the MCP address and a short "how to connect" for
  Claude Code, claude.ai and a generic client.
- One self-hosted Access application covers `/developer` and
  `/api/admin/*` on the site's address, with a policy allowing only
  Andrew's email. Andrew creates it in the Cloudflare dashboard; the
  README gives the steps.
- The Worker does not trust the path alone. For every `/developer` and
  `/api/admin/*` request it verifies the Access token on the request
  against the team domain and the application's audience tag, both held
  in Worker configuration. If either setting is missing, or verification
  fails, the answer is 403. So a mistake in the Access setup fails closed.
- Admin calls that change something must be JSON, carry a custom header,
  and come from the site's own origin.

### Preset library

- Cloud presets live in KV, one entry per preset, holding the same JSON
  the site already exports.
- Agents use `glass_presets` and `start: { preset }`.
- On the site, the Presets panel gains a "Cloud library" part: list, load,
  save, delete. It talks to `/api/admin/presets`, so it works only when
  Andrew is signed in through Access. The panel makes one small call when
  it opens; any failure (signed out, the browser sees only a blocked
  redirect) means signed out, and it shows a single "Sign in to use the
  cloud library" link to `/developer`.
- Starter presets stay built in. A cloud preset with the same name as a
  starter wins, as a saved preset does locally.
- Everything read from KV goes through `normalizeState`, like any other
  untrusted design.

## Order of work

The two undocumented claude.ai behaviours decide details of the result,
so the build starts with a walking skeleton and a live check:

1. `/mcp` with one hard-coded token held as a Worker secret,
   `glass_options` and `glass_render`, files to R2. Deployed to a second
   Worker, `glass-studio-staging`, with its own KV and R2, because the
   cloud browser cannot reach a local dev server and the live site should
   not carry unfinished server code. (Author's call.) Production deploys
   happen only when Andrew asks.
2. Andrew adds it to claude.ai as a custom connector, to MediaPlex and to
   Claude Code, and renders a hero in each. Recorded for claude.ai and
   MediaPlex: does it wait about 25 s for one call, about 70 s for three,
   and does the agent see the preview image?
3. Adjust if needed (see "Left to the builder"), then build tokens,
   Access, the developer page and the preset library.

## Left to the builder

- Folder layout for the Worker code, and how the tool schema and result
  wording are shared with `mcp/src/tools.ts` so they cannot drift. One
  shared module is preferred over a copy.
- Which MCP library version the Worker uses (Cloudflare's
  `createMcpHandler` needs a specific `@modelcontextprotocol/server`
  version; the local server is on 2.6).
- Whether to reuse a warm browser session between calls or open one per
  call. Open-per-call is the default; reuse only if step 2 shows the
  start-up time matters or the plan's new-browser rate requires it.
- If claude.ai or MediaPlex does not show image blocks from tools: return
  the preview as a second, small file URL as well, for every client.
- If either gives up before three stills finish: lower the per-call
  maximum to what fits, and say so in the tool description. If either
  gives up before one hero still finishes (about 25 s), stop and bring it
  back to Andrew: that needs a start-then-check pair of tools, which is a
  change to this design.
- KV key layout, exact error wording, the per-render time limit (start
  from 120 s).
- How the daily limit is counted. An approximate count is acceptable; it
  is a cost ceiling, not a billing meter.

## Risks

- **Lab sessions change or go away.** The tools would report that cloud
  rendering is unavailable. Fallback is a GPU or CPU container behind the
  same `Renderer` interface; not built now.
- **Software rendering is slow.** A cover takes about 45 s. Agents are
  told the expected time per format in the tool description.
- **Pixel values differ slightly from the site** (1 level of 255 on about
  4% of values). Accepted.
- **The Worker now has server code.** Static requests must not pass
  through it; a test asserts the site still loads with the server routes
  failing.
