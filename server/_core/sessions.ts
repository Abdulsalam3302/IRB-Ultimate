import { createHash } from "node:crypto";
import { STAFF_SESSION_MS } from "../../shared/const";
import { and, eq, sql } from "drizzle-orm";
import { staffAuthenticators, staffSessions } from "../../drizzle/staffTotpSchema";
import { getDb, type DatabaseTransaction as Tx } from "../db";
import { ENV } from "./env";

const localRevocations = new Map<string, number>();
export const sessionHash = (id: string) => createHash("sha256").update(id).digest("hex");
export async function isSessionRevoked(id: string): Promise<boolean> {
  const database = await getDb();
  if (database) {
    const rows: any = await database.execute(sql`SELECT tokenHash FROM session_revocations WHERE tokenHash = ${sessionHash(id)} LIMIT 1`);
    return Boolean(rows?.[0]?.[0]);
  }
  if (ENV.isProduction) throw new Error("Session verification unavailable");
  for (const [key, expiry] of localRevocations) if (expiry <= Date.now()) localRevocations.delete(key);
  return localRevocations.has(sessionHash(id));
}

export async function revokeSession(id: string, expiresAt: number): Promise<void> {
  const database = await getDb();
  if (database) {
    await database.delete(staffSessions).where(eq(staffSessions.tokenHash, sessionHash(id)));
    await database.execute(sql`INSERT INTO session_revocations (tokenHash, expiresAt) VALUES (${sessionHash(id)}, ${expiresAt})
      ON DUPLICATE KEY UPDATE tokenHash = tokenHash`);
    await database.execute(sql`DELETE FROM session_revocations WHERE expiresAt < ${Date.now()} LIMIT 1000`);
    return;
  }
  if (ENV.isProduction) throw new Error("Session revocation unavailable");
  localRevocations.set(sessionHash(id), expiresAt);
}

// ─── Staff sessions ──────────────────────────────────────────────────────────
// Nothing here lapses by itself, so every check reads the database. The signed
// token only names a row: when the row is gone, the session is over everywhere.

export async function staffSessionOpen(id: string): Promise<boolean> {
  const database = await getDb();
  if (!database) {
    if (ENV.isProduction) throw new Error("Session verification unavailable");
    return false;
  }
  const [row] = await database.select({ userId: staffSessions.userId }).from(staffSessions)
    .where(eq(staffSessions.tokenHash, sessionHash(id))).limit(1);
  return !!row;
}

/** Holds staff authority right now: an administrator, or a properly appointed
 * seat on the main committee or on an institution that is active. */
export async function isStaffAccount(userId: number, tx?: Tx): Promise<boolean> {
  const database = tx ?? await getDb();
  if (!database) return false;
  const rows: any = await database.execute(sql`SELECT u.id FROM users u WHERE u.id = ${userId}
    AND COALESCE(u.loginMethod, '') NOT IN ('deleted','digital_reviewer') AND (u.role = 'admin' OR EXISTS (
      SELECT 1 FROM committee_members m LEFT JOIN institutions i ON i.id = m.institutionId
      WHERE m.userId = u.id AND m.isActive = 1 AND m.appointedAt IS NOT NULL
        AND CHAR_LENGTH(TRIM(COALESCE(m.qualificationReference, ''))) >= 10
        AND (m.institutionId IS NULL OR i.institutionStatus = 'active'))) LIMIT 1`);
  return Boolean(rows?.[0]?.[0]);
}

export async function hasAuthenticator(userId: number): Promise<boolean> {
  const database = await getDb();
  if (!database) {
    if (ENV.isProduction) throw new Error("Session verification unavailable");
    return false;
  }
  const [row] = await database.select({ id: staffAuthenticators.id }).from(staffAuthenticators)
    .where(eq(staffAuthenticators.userId, userId)).limit(1);
  return !!row;
}

export async function recordStaffSession(tx: Tx, input: { id: string; userId: number; authenticatorId?: number }) {
  // Rows whose cookie no browser can still hold.
  await tx.delete(staffSessions).where(and(eq(staffSessions.userId, input.userId),
    sql`${staffSessions.lastSeenAt} < ${new Date(Date.now() - STAFF_SESSION_MS)}`));
  await tx.insert(staffSessions).values({ tokenHash: sessionHash(input.id), userId: input.userId,
    authenticatorId: input.authenticatorId ?? null });
}

/** False when the session was ended in the meantime. */
export async function touchStaffSession(id: string): Promise<boolean> {
  const database = await getDb();
  if (!database) return false;
  const [result]: any = await database.update(staffSessions).set({ lastSeenAt: new Date() })
    .where(eq(staffSessions.tokenHash, sessionHash(id)));
  return Number(result?.affectedRows ?? 0) === 1;
}

/** End every session of one account, on every device. The caller holds the account lock. */
export async function endAllSessions(tx: Tx, userId: number) {
  await tx.execute(sql`INSERT INTO account_auth_state (userId, version) VALUES (${userId}, 1)
    ON DUPLICATE KEY UPDATE version = version + 1`);
  await tx.delete(staffSessions).where(eq(staffSessions.userId, userId));
}
