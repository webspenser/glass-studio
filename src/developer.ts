import './developer.css';
import { connectSnippets, tokenRows } from './developerView';
import type { TokenRecord } from './developerView';

/**
 * The developer settings page: make and revoke the access tokens that let
 * an agent use Glass Studio over MCP. The page is only served to someone
 * signed in through Cloudflare Access.
 *
 * A new token is shown once. It lives only in the page's text until the
 * next load or the next token: never in storage, the address or the console.
 */

const GENERIC = 'Something went wrong. Try again.';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const problem = $('problem');
const made = $('made');
const confirmBox = $('confirm');
const tokensBody = $('tokens');

function showProblem(text: string | null): void {
  problem.textContent = text ?? '';
  problem.hidden = text === null;
}

/** Call the admin API. Rejects with the server's own words when it gives any. */
async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['X-Glass-Studio'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new Error(GENERIC);
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const said = data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string' ? (data as { error: string }).error : null;
    throw new Error(said ?? GENERIC);
  }
  return data as T;
}

const messageOf = (e: unknown): string => (e instanceof Error && e.message ? e.message : GENERIC);

/** Copy text, and say so on the button for a moment. */
async function copy(button: HTMLButtonElement, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select and copy by hand';
  }
  setTimeout(() => (button.textContent = 'Copy'), 2000);
}

function hideMade(): void {
  made.hidden = true;
  $('made-token').textContent = '';
}

let pendingRevoke: { id: string; name: string; from: HTMLElement } | null = null;

function closeConfirm(): void {
  confirmBox.hidden = true;
  pendingRevoke?.from.focus();
  pendingRevoke = null;
}

function askRevoke(id: string, name: string, from: HTMLElement): void {
  pendingRevoke = { id, name, from };
  $('confirm-text').textContent = `Revoke "${name}"? Anything using it stops working within about a minute.`;
  confirmBox.hidden = false;
  $('confirm-no').focus();
}

function renderTokens(tokens: TokenRecord[]): void {
  tokensBody.replaceChildren(
    ...tokenRows(tokens, new Date()).map((row) => {
      const tr = document.createElement('tr');
      for (const value of [row.name, row.created, row.lastUsed]) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dev-danger';
      button.textContent = 'Revoke';
      button.setAttribute('aria-label', `Revoke ${row.name}`);
      button.addEventListener('click', () => askRevoke(row.id, row.name, button));
      const td = document.createElement('td');
      td.append(button);
      tr.append(td);
      return tr;
    }),
  );
  $('empty').hidden = tokens.length > 0;
}

async function refresh(): Promise<void> {
  const { tokens } = await api<{ tokens: TokenRecord[] }>('/api/admin/tokens');
  renderTokens(tokens);
}

async function start(): Promise<void> {
  const origin = window.location.origin;
  const snippets = connectSnippets(origin);
  $('address').textContent = `${origin}/mcp`;
  $('snippet-claude-code').textContent = snippets.claudeCode;
  $('snippet-claude-ai').textContent = snippets.claudeAi;
  $('snippet-generic').textContent = snippets.generic;

  $<HTMLButtonElement>('copy-address').addEventListener('click', (e) => void copy(e.currentTarget as HTMLButtonElement, `${origin}/mcp`));
  $<HTMLButtonElement>('copy-token').addEventListener('click', (e) => void copy(e.currentTarget as HTMLButtonElement, $('made-token').textContent ?? ''));

  const form = $<HTMLFormElement>('create');
  const nameInput = $<HTMLInputElement>('token-name');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = form.querySelector('button')!;
    submit.disabled = true;
    showProblem(null);
    hideMade();
    try {
      const { token } = await api<{ token: string }>('/api/admin/tokens', 'POST', { name: nameInput.value });
      $('made-token').textContent = token;
      made.hidden = false;
      nameInput.value = '';
      $('copy-token').focus();
      await refresh();
    } catch (err) {
      showProblem(messageOf(err));
    } finally {
      submit.disabled = false;
    }
  });

  $('confirm-no').addEventListener('click', closeConfirm);
  confirmBox.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeConfirm();
  });
  $('confirm-yes').addEventListener('click', async () => {
    if (!pendingRevoke) return;
    const { id } = pendingRevoke;
    showProblem(null);
    try {
      await api(`/api/admin/tokens/${encodeURIComponent(id)}`, 'DELETE');
      pendingRevoke = null;
      confirmBox.hidden = true;
      await refresh();
      nameInput.focus();
    } catch (err) {
      closeConfirm();
      showProblem(messageOf(err));
    }
  });

  try {
    const { email } = await api<{ email: string }>('/api/admin/me');
    $('who').textContent = `Signed in as ${email}.`;
    await refresh();
  } catch (err) {
    $('who').textContent = 'Not signed in.';
    showProblem(messageOf(err));
  }
}

void start();
