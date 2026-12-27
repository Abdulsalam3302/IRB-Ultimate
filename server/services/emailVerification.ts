import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { emailVerifications } from "../../drizzle/authSchema";
import { auditLog, users } from "../../drizzle/schema";
import { institutionMessages, type InstitutionMessage } from "../../shared/institutions";
import { auditActorRole, getDb, type DatabaseTransaction as Tx } from "../db";
import { ENV } from "../_core/env";
import { consumeRateLimit } from "../_core/requestLimits";
import { protectedProcedure, router, staffProcedure } from "../_core/trpc";
import { mailConfig } from "../email/config";
import { cancelVerificationMail, queueAccountMail } from "../email/accountMail";
import { mailboxSchema } from "../email/address";
import { wakeEmailOutboxWorker } from "../email/outbox";
import { humanAccount } from "./workControl";

const CODE_TTL_MS = 15 * 60_000;
const MAX_ATTEMPTS = 5;
const HOUR = 60 * 60_000;

export function refuse(key: InstitutionMessage, code: TRPCError["code"] = "CONFLICT") {
  return new TRPCError({ code, message: institutionMessages[key].en });
}
export async function limit(scope: string, identity: string | number, max: number, windowMs = HOUR) {
  const result = await consumeRateLimit(scope, String(identity), max, windowMs);
  if (!result.allowed) throw refuse("busy", result.unavailable ? "SERVICE_UNAVAILABLE" : "TOO_MANY_REQUESTS");
}

/** A typed address. Outer spaces are forgiven, line breaks and other control characters are not. */
export const typedEmail = z.string().max(400).regex(/^[^\x00-\x1f\x7f]*$/).trim().pipe(mailboxSchema);

const emailHash = (email: string) => createHash("sha256").update(`verified-email:${email.trim().toLowerCase()}`).digest("hex");
const codeHash = (userId: number, address: string, code: string) =>
  createHmac("sha256", ENV.cookieSecret || "isolated-test-email-code").update(`email-code:${userId}:${address}:${code}`).digest("hex");

/** True only for the address on the account now. A changed email starts again. */
export async function emailVerified(tx: Pick<Tx, "select">, userId: number) {
  const [row] = await tx.select({ email: users.email, hash: emailVerifications.verifiedEmailHash, at: emailVerifications.verifiedAt })
    .from(users).innerJoin(emailVerifications, eq(emailVerifications.userId, users.id)).where(eq(users.id, userId));
  return !!row?.email && !!row.at && row.hash === emailHash(row.email);
}

/** Exact address only. When an unproven copy of an address exists, the proven account wins. */
export async function accountByEmail(tx: Tx, email: string) {
  const rows = await tx.select().from(users)
    .where(and(sql`LOWER(TRIM(${users.email})) = ${email.trim().toLowerCase()}`, humanAccount))
    .orderBy(sql`${users.lastSignedIn} DESC`).limit(20);
  for (const row of rows) if (await emailVerified(tx, row.id)) return { user: row, verified: true };
  return rows[0] ? { user: rows[0], verified: false } : null;
}

/** Only the signed-in account can use the code. A link would let an impostor's
 * account be confirmed by the real owner of the mailbox clicking it. */
export async function sendVerification(userId: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  if (await emailVerified(db, userId)) return { status: "verified" as const };
  if (!mailConfig()) throw refuse("mailUnavailable", "PRECONDITION_FAILED");
  await limit("email-verify-send", userId, 4);
  await limit("email-verify-send-day", userId, 10, 24 * HOUR);
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  const queued = await db.transaction(async tx => {
    const [account] = await tx.select().from(users).where(and(eq(users.id, userId), humanAccount)).for("update");
    if (!account?.email) throw refuse("noEmail", "BAD_REQUEST");
    const address = emailHash(account.email);
    const next = { codeHash: codeHash(userId, address, code), codeEmailHash: address, codeExpiresAt: expiresAt, attempts: 0 };
    await tx.insert(emailVerifications).values({ userId, ...next }).onDuplicateKeyUpdate({ set: next });
    await cancelVerificationMail(tx, userId);
    // Another sender cannot learn the code, and it is not stored in readable form.
    return queueAccountMail({
      userId, kind: "email_verification", eventId: `verify:${next.codeHash}`, expiresAt, path: "/profile#verify-email",
      subject: ["Your verification code", "رمز تأكيد البريد"],
      body: [
        `Your code is ${code}\n\nSign in, open your profile and enter it within 15 minutes. If you do not have an account here, ignore this email. Never share this code.`,
        `رمزك هو ${code}\n\nسجّل الدخول وافتح ملفك الشخصي وأدخل الرمز خلال ١٥ دقيقة. إن لم يكن لديك حساب هنا فتجاهل الرسالة. لا تشارك الرمز مع أحد.`,
      ],
      link: ["Open your profile", "فتح الملف الشخصي"],
    }, tx);
  });
  if (queued.status !== "queued") throw refuse("mailUnavailable", "PRECONDITION_FAILED");
  wakeEmailOutboxWorker();
  return { status: "sent" as const };
}

export async function confirmVerification(userId: number, code: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  await limit("email-verify-confirm", userId, 12);
  await limit("email-verify-confirm-day", userId, 30, 24 * HOUR);
  const verified = await db.transaction(async tx => {
    const [account] = await tx.select({ email: users.email }).from(users).where(and(eq(users.id, userId), humanAccount)).for("update");
    const [row] = await tx.select().from(emailVerifications).where(eq(emailVerifications.userId, userId)).for("update");
    if (!account?.email || !row) return false;
    const address = emailHash(account.email);
    if (row.verifiedAt && row.verifiedEmailHash === address) return true;
    if (!row.codeHash || !row.codeExpiresAt || row.codeExpiresAt.getTime() <= Date.now()
      || row.codeEmailHash !== address || row.attempts >= MAX_ATTEMPTS) return false;
    if (!timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(codeHash(userId, address, code)))) {
      await tx.update(emailVerifications).set({ attempts: row.attempts + 1 }).where(eq(emailVerifications.userId, userId));
      return false;
    }
    await tx.update(emailVerifications).set({ verifiedEmailHash: address, verifiedAt: new Date(),
      codeHash: null, codeEmailHash: null, codeExpiresAt: null, attempts: 0 }).where(eq(emailVerifications.userId, userId));
    await tx.insert(auditLog).values({ userId, actorRole: auditActorRole(userId), action: "email_verified" });
    return true;
  });
  if (!verified) throw refuse("codeWrong", "BAD_REQUEST");
  return { verified: true as const };
}

export const accountRouter = router({
  verifyEmailStatus: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
    return { email: ctx.user.email, verified: await emailVerified(db, ctx.user.id) };
  }),
  verifyEmailSend: protectedProcedure.mutation(({ ctx }) => sendVerification(ctx.user.id)),
  verifyEmailConfirm: protectedProcedure
    .input(z.object({ code: z.string().trim().regex(/^\d{6}$/) }).strict())
    .mutation(({ ctx, input }) => confirmVerification(ctx.user.id, input.code)),
  /** Staff who are about to appoint someone can send that person their code. */
  verifyEmailInvite: staffProcedure
    .input(z.object({ email: typedEmail }).strict())
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
      const { appointingSeat } = await import("./institutions");
      if (ctx.user.role !== "admin" && !await appointingSeat(db, ctx.user.id)) throw refuse("notSenior", "FORBIDDEN");
      await limit("email-verify-invite", ctx.user.id, 20);
      const account = await db.transaction(tx => accountByEmail(tx, input.email));
      if (!account) throw refuse("notFound", "NOT_FOUND");
      return sendVerification(account.user.id);
    }),
});
