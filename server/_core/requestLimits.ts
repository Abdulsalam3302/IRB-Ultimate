import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { ENV } from "./env";

export type LimitResult = { allowed: boolean; retryAfter: number; unavailable?: boolean };
const memory = new Map<string, { count: number; expires: number }>();
let cleanupAfter = 0;

function bucket(scope: string, identity: string, windowMs: number) {
  const now = Date.now();
  const window = Math.floor(now / windowMs);
  const expires = (window + 1) * windowMs;
  const key = createHmac("sha256", ENV.cookieSecret || "isolated-test-rate-limit")
    .update(`${scope}:${identity}:${window}`).digest("hex");
  return { now, expires, key, retryAfter: Math.max(1, Math.ceil((expires - now) / 1000)) };
}

/** Shared, atomic counters. Only pseudonymous bucket keys are stored; no raw IP/email.
 * `cost` lets one batched request pay for every procedure it carries. */
export async function consumeRateLimit(scope: string, identity: string, limit: number, windowMs: number, cost = 1): Promise<LimitResult> {
  const { now, expires, key, retryAfter } = bucket(scope, identity, windowMs);
  try {
    const database = await getDb();
    if (!database) throw new Error("Rate limit storage unavailable");
    await database.execute(sql`INSERT INTO request_limits (bucketKey, count, expiresAt)
      VALUES (${key}, 0, ${expires}) ON DUPLICATE KEY UPDATE bucketKey = bucketKey`);
    const result: any = await database.execute(sql`UPDATE request_limits SET count = count + ${cost}
      WHERE bucketKey = ${key} AND count <= ${limit - cost}`);
    if (now >= cleanupAfter) {
      cleanupAfter = now + 60_000;
      // A bounded maintenance operation, never scan/delete the whole active table.
      void database.execute(sql`DELETE FROM request_limits WHERE expiresAt < ${now} LIMIT 5000`).catch(() => {});
    }
    return { allowed: Number(result?.[0]?.affectedRows ?? result?.affectedRows ?? 0) === 1, retryAfter };
  } catch {
    if (ENV.isProduction) return { allowed: false, retryAfter: 60, unavailable: true };
    // Explicitly a local development fallback, never a production spend/abuse bypass.
    for (const [k, v] of memory) if (v.expires <= now) memory.delete(k);
    const saved = memory.get(key);
    if (!saved && memory.size >= 10_000) return { allowed: false, retryAfter };
    if ((saved?.count ?? 0) + cost > limit) return { allowed: false, retryAfter };
    memory.set(key, { count: (saved?.count ?? 0) + cost, expires });
    return { allowed: true, retryAfter };
  }
}

/** Give back an attempt that turned out to be legitimate. Attempts are charged
 * first, so parallel guesses can never slip past the limit. `all` clears the bucket. */
export async function refundRateLimit(scope: string, identity: string, windowMs: number, amount: number | "all" = 1): Promise<void> {
  const { key } = bucket(scope, identity, windowMs);
  try {
    const database = await getDb();
    if (!database) throw new Error("Rate limit storage unavailable");
    await database.execute(amount === "all"
      ? sql`UPDATE request_limits SET count = 0 WHERE bucketKey = ${key}`
      : sql`UPDATE request_limits SET count = GREATEST(count - ${amount}, 0) WHERE bucketKey = ${key}`);
  } catch {
    // Keeping the charge is the safe outcome.
    const saved = memory.get(key);
    if (saved) saved.count = amount === "all" ? 0 : Math.max(0, saved.count - amount);
  }
}
