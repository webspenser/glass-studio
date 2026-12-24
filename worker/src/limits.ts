/**
 * A cap on designs per token per day, so a runaway agent cannot run up the
 * bill. Every design asked for counts, whether or not it renders.
 *
 * Each token has its own Durable Object holding its count. A Durable Object
 * is a single thread, and the check and the increment below happen with no
 * pause between them, so calls made at the same moment are all counted.
 * When the count cannot be read or reached, the answer is no.
 */

export const DAILY_DESIGNS = 200;

export type Spent = { ok: true } | { ok: false; message: string };

/** The part of a Durable Object's storage the counter uses. */
export interface CounterStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

/** The part of a Durable Object namespace binding the Worker uses. */
export interface CounterNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init: { method: string; body: string }): Promise<Response> };
}

const REFUSED: Spent = { ok: false, message: `This token has reached its limit of ${DAILY_DESIGNS} designs for today. The limit resets at 00:00 UTC.` };
const UNCHECKED: Spent = { ok: false, message: 'The daily limit could not be checked. Try again shortly.' };
const NOTHING: Spent = { ok: false, message: 'Nothing to render.' };

/** One token's count for the current UTC day. */
export class DesignCounter {
  private readonly storage: CounterStorage;
  private loading: Promise<void> | null = null;
  private day = '';
  private used = 0;
  /** The stored count for `day` could not be read as a number. */
  private damaged = false;

  constructor(state: { storage: CounterStorage }) {
    this.storage = state.storage;
  }

  private async load(): Promise<void> {
    const stored = (await this.storage.get('count')) as { day?: unknown; used?: unknown } | undefined;
    if (stored === undefined) return;
    this.day = typeof stored.day === 'string' ? stored.day : '';
    if (Number.isInteger(stored.used) && (stored.used as number) >= 0) this.used = stored.used as number;
    else this.damaged = true;
  }

  async fetch(request: Request): Promise<Response> {
    const { day, n } = (await request.json()) as { day: string; n: number };
    this.loading ??= this.load();
    await this.loading;
    // From here to the put there is no await: the check and the increment cannot interleave with another call's.
    if (this.day !== day) {
      this.day = day;
      this.used = 0;
      this.damaged = false;
    }
    if (this.damaged || this.used + n > DAILY_DESIGNS) return Response.json(REFUSED);
    this.used += n;
    await this.storage.put('count', { day: this.day, used: this.used });
    return Response.json({ ok: true } satisfies Spent);
  }
}

export async function spend(counters: CounterNamespace, tokenId: string, n: number, now: Date): Promise<Spent> {
  if (!Number.isInteger(n) || n < 1) return NOTHING;
  if (n > DAILY_DESIGNS) return REFUSED;
  try {
    const counter = counters.get(counters.idFromName(tokenId));
    const res = await counter.fetch('https://counter/spend', { method: 'POST', body: JSON.stringify({ day: now.toISOString().slice(0, 10), n }) });
    const answer = (await res.json()) as Spent;
    if (answer.ok === true) return { ok: true };
    return typeof answer.message === 'string' ? { ok: false, message: answer.message } : UNCHECKED;
  } catch (e) {
    console.error('The design counter could not be reached:', e);
    return UNCHECKED;
  }
}
