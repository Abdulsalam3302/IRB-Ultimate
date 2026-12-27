/**
 * Per-user daily LLM call budget (SA-03).
 *
 * The platform calls an external LLM provider on every Stage 1 / Stage 2
 * review and on every AI-assist mutation. Each call can burn the configured
 * LLM_MAX_TOKENS (default 24576). Without a per-user ceiling, a single
 * compromised cookie can run the platform into a four- or five-figure bill
 * before anyone notices.
 *
 * This module enforces TWO budgets:
 *  - per-user, per-day  (env LLM_USER_DAILY_LIMIT, default 40)
 *  - global, per-day    (env LLM_GLOBAL_DAILY_LIMIT, default 500)
 *
 * At least half of the global budget is held for screening submitted
 * applications (env LLM_SCREENING_RESERVE raises it). Drafting help stops at
 * the remainder, so free drafting traffic cannot stop a submission from being
 * screened. Screening does not use the applicant's own allowance. It has its
 * own per-applicant ceiling, so one account cannot use up the reserve.
 *
 * Counters are persisted in the `llm_usage_daily` MySQL table so they
 * survive deploys/restarts and are shared across horizontal replicas
 * (previously in-memory only — a redeploy reset every counter and each
 * replica kept its own budget, multiplying the real spend ceiling).
 * When the DB is unavailable (local dev without MySQL) the module falls
 * back to the old in-memory buckets so AI features still work.
 *
 * The counter rolls over at UTC midnight.
 */

import { sql } from "drizzle-orm";
import { ENV } from "./env";
import { TRPCError } from "@trpc/server";
import { getDb } from "../db";

const USER_DAILY_LIMIT = clampInt(
  process.env.LLM_USER_DAILY_LIMIT,
  40,
  { min: 1, max: 100_000 }
);
const GLOBAL_DAILY_LIMIT = clampInt(
  process.env.LLM_GLOBAL_DAILY_LIMIT,
  500,
  { min: 1, max: 10_000_000 }
);

const SCREENING_RESERVE = clampInt(
  process.env.LLM_SCREENING_RESERVE,
  Math.ceil(GLOBAL_DAILY_LIMIT / 2),
  { min: Math.ceil(GLOBAL_DAILY_LIMIT / 2), max: GLOBAL_DAILY_LIMIT }
);
const DRAFTING_LIMIT = GLOBAL_DAILY_LIMIT - SCREENING_RESERVE;
// Three full screenings a day for one applicant, more on larger budgets.
const APPLICANT_SCREENING_LIMIT = Math.max(15, Math.floor(SCREENING_RESERVE / 4));

/** "screening" is only for the automatic checks on a submitted application. */
export type BudgetPurpose = "drafting" | "screening";
/** Drafting has its own counter as well, so it can never eat into the reserve. */
function plan(userId: number, purpose: BudgetPurpose) {
  return purpose === "screening"
    ? [{ scope: `screening:${userId}`, limit: APPLICANT_SCREENING_LIMIT, reason: "user" as const },
       { scope: "global", limit: GLOBAL_DAILY_LIMIT, reason: "global" as const }]
    : [{ scope: `user:${userId}`, limit: USER_DAILY_LIMIT, reason: "user" as const },
       { scope: "drafting", limit: DRAFTING_LIMIT, reason: "global" as const },
       { scope: "global", limit: GLOBAL_DAILY_LIMIT, reason: "global" as const }];
}

function clampInt(raw: string | undefined, fallback: number, opts: { min: number; max: number }): number {
  const n = parseInt(raw ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(opts.min, Math.min(opts.max, n));
}

function utcDayKey(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10); // YYYY-MM-DD
}

// ─── In-memory fallback (dev without a DB) ─────────────────────────────────

let memory = { day: utcDayKey(), counts: new Map<string, number>() };
function memoryCounts() {
  const today = utcDayKey();
  if (memory.day !== today) memory = { day: today, counts: new Map() };
  return memory.counts;
}

// ─── DB-backed counters ─────────────────────────────────────────────────────

/**
 * Atomically reserve one call for `scope` ("user:<id>" | "global") on `day`,
 * bounded by `limit`. Returns the post-reservation count, or null when the
 * limit is already reached. Uses INSERT … ON DUPLICATE KEY UPDATE with a
 * conditional increment so two replicas can never both take the last slot.
 */
async function dbReserve(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  scope: string,
  day: string,
  limit: number,
): Promise<number | null> {
  // Ensure the row exists (count starts at 0 so the UPDATE below is the
  // single authoritative increment).
  await db.execute(sql`
    INSERT INTO llm_usage_daily (scope, day, count)
    VALUES (${scope}, ${day}, 0)
    ON DUPLICATE KEY UPDATE count = count
  `);
  const result: any = await db.execute(sql`
    UPDATE llm_usage_daily
    SET count = count + 1
    WHERE scope = ${scope} AND day = ${day} AND count < ${limit}
  `);
  const affected = Number(result?.[0]?.affectedRows ?? result?.affectedRows ?? 0);
  if (affected === 0) return null;
  const rows: any = await db.execute(sql`
    SELECT count FROM llm_usage_daily WHERE scope = ${scope} AND day = ${day} LIMIT 1
  `);
  const row = rows?.[0]?.[0] ?? rows?.[0];
  return Number(row?.count ?? limit);
}

async function dbRefund(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  scope: string,
  day: string,
): Promise<void> {
  await db.execute(sql`
    UPDATE llm_usage_daily SET count = GREATEST(count - 1, 0)
    WHERE scope = ${scope} AND day = ${day}
  `);
}

async function dbCount(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  scope: string,
  day: string,
): Promise<number> {
  const rows: any = await db.execute(sql`
    SELECT count FROM llm_usage_daily WHERE scope = ${scope} AND day = ${day} LIMIT 1
  `);
  const row = rows?.[0]?.[0] ?? rows?.[0];
  return Number(row?.count ?? 0);
}

export type BudgetCheck =
  | { ok: true; userRemaining: number; globalRemaining: number }
  | { ok: false; reason: "user" | "global"; resetAt: string };

/**
 * Reserve one LLM call against the user + global budget. Caller MUST call
 * this BEFORE invoking the LLM. If `ok: false`, abort with a TRPCError
 * `TOO_MANY_REQUESTS`. The reservation is permanent for the day — there's
 * no refund on LLM failure, because retry pressure is exactly what we're
 * trying to bound.
 */
export async function reserveLlmCall(userId: number, purpose: BudgetPurpose = "drafting"): Promise<BudgetCheck> {
  const day = utcDayKey();
  const steps = plan(userId, purpose);
  const remaining = (counts: number[]) => ({
    ok: true as const,
    userRemaining: Math.max(0, steps[0].limit - counts[0]),
    globalRemaining: Math.max(0, Math.min(...steps.slice(1).map((step, i) => step.limit - counts[i + 1]))),
  });
  let db: Awaited<ReturnType<typeof getDb>> = null;
  try {
    db = await getDb();
  } catch { /* fall through to memory */ }

  if (db) {
    try {
      const counts: number[] = [];
      for (const [index, step] of steps.entries()) {
        const count = await dbReserve(db, step.scope, day, step.limit);
        if (count === null) {
          // Give back what this call already took. It will not run.
          for (const taken of steps.slice(0, index)) await dbRefund(db, taken.scope, day).catch(() => {});
          return { ok: false, reason: step.reason, resetAt: nextMidnightISO() };
        }
        counts.push(count);
      }
      return remaining(counts);
    } catch (err) {
      console.warn("[Budget] Persistent reservation unavailable");
    }
  }

  if (ENV.isProduction) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "AI budget accounting is temporarily unavailable. Please try again later." });

  // In-memory fallback is restricted to local development.
  const counts = memoryCounts();
  const full = steps.find(step => (counts.get(step.scope) ?? 0) >= step.limit);
  if (full) return { ok: false, reason: full.reason, resetAt: nextMidnightISO() };
  for (const step of steps) counts.set(step.scope, (counts.get(step.scope) ?? 0) + 1);
  return remaining(steps.map(step => counts.get(step.scope)!));
}

function nextMidnightISO(): string {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d.toISOString();
}

/**
 * Inspect remaining drafting budget without consuming. Used by the dashboard to
 * surface "you've used 42/200 AI calls today" hints.
 */
export async function inspectLlmBudget(userId: number) {
  const day = utcDayKey();
  let db: Awaited<ReturnType<typeof getDb>> = null;
  try {
    db = await getDb();
  } catch { /* fall through */ }

  if (db) {
    try {
      const [userUsed, globalUsed] = await Promise.all([
        dbCount(db, `user:${userId}`, day),
        dbCount(db, "drafting", day),
      ]);
      return {
        userUsed,
        userLimit: USER_DAILY_LIMIT,
        globalUsed,
        globalLimit: DRAFTING_LIMIT,
        resetAt: nextMidnightISO(),
      };
    } catch (err) {
      console.warn("[Budget] Persistent accounting unavailable");
    }
  }

  if (ENV.isProduction) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "AI budget accounting is temporarily unavailable." });

  const counts = memoryCounts();
  return {
    userUsed: counts.get(`user:${userId}`) ?? 0,
    userLimit: USER_DAILY_LIMIT,
    globalUsed: counts.get("drafting") ?? 0,
    globalLimit: DRAFTING_LIMIT,
    resetAt: nextMidnightISO(),
  };
}
