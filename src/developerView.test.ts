import { describe, expect, it } from 'vitest';
import { connectSnippets, tokenRows } from './developerView';

const NOW = new Date('2026-12-24T12:00:00Z');

describe('tokenRows', () => {
  it('rows show Never for an unused token and plain dates otherwise', () => {
    const rows = tokenRows(
      [
        { id: 'aaaaaaaaaaaa', name: 'MediaPlex', created: '2026-12-24T09:15:00.000Z', lastUsed: null },
        { id: 'bbbbbbbbbbbb', name: 'claude.ai', created: '2026-01-05T09:15:00.000Z', lastUsed: '2026-12-23T23:59:00.000Z' },
      ],
      NOW,
    );
    expect(rows).toEqual([
      { id: 'aaaaaaaaaaaa', name: 'MediaPlex', created: '24 Dec 2026', lastUsed: 'Never' },
      { id: 'bbbbbbbbbbbb', name: 'claude.ai', created: '5 Jan 2026', lastUsed: '23 Dec 2026' },
    ]);
  });

  it('a token used today says Today, and a date that cannot be read says Unknown', () => {
    const rows = tokenRows([{ id: 'aaaaaaaaaaaa', name: 'x', created: 'nonsense', lastUsed: '2026-12-24T01:00:00.000Z' }], NOW);
    expect(rows[0]).toMatchObject({ created: 'Unknown', lastUsed: 'Today' });
  });
});

describe('connectSnippets', () => {
  it('the Claude Code line carries the address and a placeholder, never a real token', () => {
    const { claudeCode } = connectSnippets('https://glass.example');
    expect(claudeCode).toBe('claude mcp add --transport http glass-studio https://glass.example/mcp --header "Authorization: Bearer <token>"');
  });

  it('snippets use the page’s own origin', () => {
    const s = connectSnippets('https://staging.example/');
    for (const text of [s.claudeCode, s.claudeAi, s.generic]) {
      expect(text).toContain('https://staging.example/mcp');
      expect(text).not.toContain('//mcp');
      expect(text).toContain('<token>');
      expect(text).not.toMatch(/gs_[A-Za-z0-9_-]{10}/);
    }
  });
});
