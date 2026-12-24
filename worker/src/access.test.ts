import { describe, expect, it } from 'vitest';
import { guardMutation } from './access.ts';

const ORIGIN = 'https://glass.test';
const make = (method: string, headers: Record<string, string>, body?: string) => new Request(`${ORIGIN}/api/admin/tokens`, { method, headers, body });
const PAGE = { 'X-Glass-Studio': '1', Origin: ORIGIN };

describe('guardMutation', () => {
  it('lets reads through with no extra headers', () => {
    expect(guardMutation(make('GET', {}))).toBeNull();
    expect(guardMutation(make('HEAD', {}))).toBeNull();
  });

  it('lets a change from the page through', () => {
    expect(guardMutation(make('POST', { ...PAGE, 'Content-Type': 'application/json; charset=utf-8' }, '{}'))).toBeNull();
    expect(guardMutation(make('DELETE', PAGE))).toBeNull();
  });

  it('refuses a change that a plain form or another site could send', () => {
    const refused = (r: Request) => expect(guardMutation(r)?.status).toBe(403);
    refused(make('POST', { 'Content-Type': 'application/json' }, '{}'));
    refused(make('POST', { ...PAGE, Origin: 'null', 'Content-Type': 'application/json' }, '{}'));
    refused(make('POST', { ...PAGE, Origin: 'https://glass.test.evil.example', 'Content-Type': 'application/json' }, '{}'));
    refused(make('POST', { ...PAGE, 'Content-Type': 'application/x-www-form-urlencoded' }, 'name=x'));
    refused(make('POST', PAGE, '{}'));
    refused(make('DELETE', { Origin: ORIGIN }));
    refused(make('PUT', { 'X-Glass-Studio': '1' }));
  });
});
