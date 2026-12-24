import type { Kv } from './env.ts';

/**
 * A cap on designs per token per day, so a runaway agent cannot run up the
 * bill. Every design asked for counts, whether or not it renders. The count
 * is read then written, so two calls at the same moment can both pass by a
 * few designs; the cap bounds spending, it is not an exact meter.
 */

export const DAILY_DESIGNS = 200;
const TWO_DAYS_SECONDS = 172_800;

export type Spent = { ok: true } | { ok: false; message: string };

export async function spend(kv: Kv, tokenId: string, n: number, now: Date): Promise<Spent> {
  const refused: Spent = { ok: false, message: `This token has reached its limit of ${DAILY_DESIGNS} designs for today. The limit resets at 00:00 UTC.` };
  if (!Number.isInteger(n) || n < 1) return { ok: false, message: 'Nothing to render.' };
  const key = `count:${tokenId}:${now.toISOString().slice(0, 10)}`;
  const raw = await kv.get(key);
  const used = raw === null ? 0 : Number(raw);
  // A count that cannot be read is treated as spent, never as zero.
  if (!Number.isInteger(used) || used < 0) return refused;
  if (used + n > DAILY_DESIGNS) return refused;
  await kv.put(key, String(used + n), { expirationTtl: TWO_DAYS_SECONDS });
  return { ok: true };
}
