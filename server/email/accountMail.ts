import { and, eq, inArray, sql } from "drizzle-orm";
import { emailOutbox, users } from "../../drizzle/schema";
import { getDb, type DatabaseTransaction } from "../db";
import { safeLogError } from "../_core/safeLog";
import { mailConfig, normalizedEmail } from "./config";
import { enqueueMail, type QueueResult } from "./outbox";
import { brandedMail } from "./templates";

type Copy = readonly [en: string, ar: string];
export type AccountMail = {
  userId: number;
  eventId: string;
  kind: "institution_update" | "committee_update" | "email_verification";
  subject: Copy;
  body: Copy;
  /** Same-origin path, for example /institution. */
  path: `/${string}`;
  link: Copy;
  expiresAt?: Date;
};

/** One short bilingual message to an account, through the durable outbox. */
export async function queueAccountMail(mail: AccountMail, tx?: DatabaseTransaction): Promise<QueueResult> {
  const config = mailConfig();
  if (!config) return { id: null, status: "disabled" };
  const reader = tx ?? await getDb();
  if (!reader) throw new Error("Email delivery storage unavailable");
  const [account] = await reader.select({ email: users.email, method: users.loginMethod }).from(users).where(eq(users.id, mail.userId));
  if (!account?.email || account.method === "deleted") return { id: null, status: "suppressed" };
  const payload = brandedMail({
    to: normalizedEmail(account.email),
    subjectEn: mail.subject[0], subjectAr: mail.subject[1],
    titleEn: mail.subject[0], titleAr: mail.subject[1],
    bodyEn: mail.body[0], bodyAr: mail.body[1],
    link: config.site + mail.path, linkEn: mail.link[0], linkAr: mail.link[1],
  }, config);
  return enqueueMail({ userId: mail.userId, eventId: mail.eventId, kind: mail.kind, category: "transactional", payload,
    expiresAt: mail.expiresAt }, tx);
}

/** The decision is already saved. A mail problem never undoes it. */
export async function sendAccountMails(mails: AccountMail[]) {
  for (const mail of mails) {
    try { await queueAccountMail(mail); }
    catch (error) { console.error("[Mail] Account notice was not queued", safeLogError(error)); }
  }
}

/** A newer code replaces an older one, so the older message must not go out. */
export async function cancelVerificationMail(tx: DatabaseTransaction, userId: number) {
  await tx.update(emailOutbox).set({
    status: sql`CASE WHEN ${emailOutbox.firstDispatchAt} IS NOT NULL THEN 'unknown' ELSE 'cancelled' END`,
    payload: null, leaseToken: null, lastCode: "verification_superseded",
  }).where(and(eq(emailOutbox.userId, userId), eq(emailOutbox.kind, "email_verification"),
    inArray(emailOutbox.status, ["queued", "sending"])));
}
