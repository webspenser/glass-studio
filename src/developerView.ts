/**
 * What the developer page shows, worked out apart from the page so it can
 * be tested: the rows of the token table and the "how to connect" texts.
 */

export interface TokenRecord {
  id: string;
  name: string;
  created: string;
  lastUsed: string | null;
}

export interface TokenRow {
  id: string;
  name: string;
  created: string;
  lastUsed: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A date as "24 Dec 2026", in UTC so it matches the daily limit's day. */
function plainDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function tokenRows(tokens: TokenRecord[], now: Date): TokenRow[] {
  const today = plainDate(now.toISOString());
  return tokens.map((t) => {
    const used = t.lastUsed === null ? 'Never' : plainDate(t.lastUsed);
    return { id: t.id, name: t.name, created: plainDate(t.created), lastUsed: used === today ? 'Today' : used };
  });
}

export interface ConnectSnippets {
  claudeCode: string;
  claudeAi: string;
  generic: string;
}

/** The texts never hold a real token: the reader pastes their own over <token>. */
export function connectSnippets(origin: string): ConnectSnippets {
  const address = `${origin.replace(/\/+$/, '')}/mcp`;
  return {
    claudeCode: `claude mcp add --transport http glass-studio ${address} --header "Authorization: Bearer <token>"`,
    claudeAi: [
      '1. In claude.ai, open Settings, then Connectors, then Add custom connector.',
      '2. Name: Glass Studio',
      `3. Address: ${address}`,
      '4. Under the advanced settings, add a request header:',
      '   Authorization: Bearer <token>',
    ].join('\n'),
    generic: [`URL: ${address}`, 'Transport: Streamable HTTP', 'Header: Authorization: Bearer <token>'].join('\n'),
  };
}
