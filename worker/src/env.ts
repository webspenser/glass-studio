/**
 * What the Worker is given. The storage interfaces name only the methods the
 * code uses, so the tests can stand in for them with small fakes.
 */

import type { CounterNamespace } from './limits.ts';
import type { LibraryNamespace } from './presets.ts';

export interface Kv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}

export interface Bucket {
  put(key: string, body: Uint8Array, opts: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
}

export interface Env {
  ASSETS: { fetch(r: Request): Promise<Response> };
  KV: Kv;
  FILES: Bucket;
  BROWSER: unknown;
  /** One design counter per token (a Durable Object). */
  COUNTER: CounterNamespace;
  /** The cloud preset library (one Durable Object). */
  LIBRARY: LibraryNamespace;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
