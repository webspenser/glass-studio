/**
 * The paths the Worker answers itself. Every other path is the static site.
 * wrangler.jsonc repeats this list as assets.run_worker_first, and a test
 * keeps the two the same.
 */
export const SERVER_PATHS = ['/mcp', '/files/*', '/api/*', '/developer', '/developer/*', '/developer.html'];

export function isServerPath(pathname: string): boolean {
  return SERVER_PATHS.some((pattern) => (pattern.endsWith('/*') ? pathname.startsWith(pattern.slice(0, -1)) : pathname === pattern));
}
