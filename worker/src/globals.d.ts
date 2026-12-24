/**
 * The Worker shares design code with the site, which is typed against the
 * browser's DOM. Cloudflare's own type package clashes with the DOM types,
 * so the one Workers-only type used here is declared by hand.
 */
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
