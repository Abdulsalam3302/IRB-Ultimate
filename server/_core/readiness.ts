import { sql } from "drizzle-orm";
import type { getDb } from "../db";

type DatabaseProbe = Pick<
  NonNullable<Awaited<ReturnType<typeof getDb>>>,
  "execute"
>;

/** Read-only schema checks. Empty data tables are valid; the quota singleton
 * is required to serialize admissions and must actually exist.
 */
export async function verifyDatabaseReadiness(
  database: DatabaseProbe | null | undefined
): Promise<void> {
  if (!database) throw new Error("Database unavailable");
  await database.execute(sql`SELECT bucketKey FROM request_limits LIMIT 1`);
  await database.execute(
    sql`SELECT tokenHash FROM session_revocations LIMIT 1`
  );
  await database.execute(
    sql`SELECT isSenior, appointedAt FROM committee_members LIMIT 1`
  );
  await database.execute(sql`SELECT humanDecisionAt, retractedByUserId FROM applications LIMIT 1`);
  await database.execute(sql`SELECT actorRole FROM audit_log LIMIT 1`);
  await database.execute(sql`SELECT outcome FROM application_appeals LIMIT 1`);
  await database.execute(sql`SELECT memberNumber FROM account_directory LIMIT 1`);
  await database.execute(sql`SELECT encryptedSecret, verifiedAt, lastCounter, challengeHash, challengeUntil FROM native_staff_totp LIMIT 0`);
  await database.execute(sql`SELECT encryptedSecret, mailboxTrusted FROM staff_authenticators LIMIT 0`);
  await database.execute(sql`SELECT expiresAt FROM staff_totp_challenges LIMIT 0`);
  await database.execute(sql`SELECT lastSeenAt FROM staff_sessions LIMIT 0`);
  await database.execute(sql`SELECT identityIssuer FROM users LIMIT 1`);
  await database.execute(sql`SELECT version FROM account_auth_state LIMIT 1`);
  await database.execute(sql`SELECT tokenHash FROM password_reset_tokens LIMIT 1`);
  await database.execute(sql`SELECT id FROM email_outbox LIMIT 1`);
  await database.execute(sql`SELECT verifiedAt FROM email_verifications LIMIT 1`);
  await database.execute(sql`SELECT institutionStatus FROM institutions LIMIT 1`);
  await database.execute(sql`SELECT revision, status, startedAt, allowAiScreening, feedback FROM advisory_submissions LIMIT 1`);
  await database.execute(sql`SELECT id FROM application_screening_jobs LIMIT 1`);
  await database.execute(
    sql`SELECT storageProvider, storageOrigin, storageBucket, fileSize FROM file_uploads LIMIT 1`
  );
  await database.execute(
    sql`SELECT reason, status, attempts, nextAttemptAt, storageProvider, storageOrigin, storageBucket, fileSize FROM storage_deletion_jobs LIMIT 1`
  );
  const [rows] = await database.execute(
    sql`SELECT id FROM storage_quota_lock WHERE id = 1 LIMIT 1`
  );
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    Number((rows[0] as { id?: unknown }).id) !== 1
  ) {
    throw new Error("Storage quota lock is unavailable");
  }
}

/** One cheap round trip; used between full schema verifications. */
export async function pingDatabase(database: DatabaseProbe | null | undefined): Promise<void> {
  if (!database) throw new Error("Database unavailable");
  await database.execute(sql`SELECT 1`);
}
