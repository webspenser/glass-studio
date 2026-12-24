import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';

/** The commit this build came from, so the MCP server can say which build it renders with. */
function buildId(): string {
  try {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '');
  } catch {
    return 'unknown';
  }
}

// Relative base so the build works from any static host sub-path
// (GitHub Pages, S3, Netlify, Cloudflare Pages, a plain folder...).
export default defineConfig({
  base: './',
  define: { __BUILD_ID__: JSON.stringify(buildId()) },
  build: {
    target: 'es2022',
    sourcemap: true,
    // Three pages: the studio, the no-UI render page the MCP servers drive,
    // and the developer settings page (served only behind Cloudflare Access).
    rollupOptions: { input: { main: 'index.html', render: 'render.html', developer: 'developer.html' } },
  },
});
