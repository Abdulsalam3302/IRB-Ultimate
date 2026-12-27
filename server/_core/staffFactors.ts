import { emailVerified } from "../services/emailVerification";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { TOTP } from "otpauth";
import { accountAuthState } from "../../drizzle/authSchema";
import { nativeStaffTotp, staffAuthenticators, staffTotpChallenges } from "../../drizzle/staffTotpSchema";
import type { DatabaseTransaction as Tx } from "../db";
import { enqueueAdministrativeEmail } from "../email/events";
import { ENV } from "./env";
import { safeLogError } from "./safeLog";

export const MAX_AUTHENTICATORS = 8;

function encryptionKey() {
  const raw = process.env.STAFF_TOTP_ENCRYPTION_KEY || "";
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64") !== raw || raw === ENV.cookieSecret) {
    throw new Error("Staff factor key unavailable");
  }
  return key;
}
/** Unchanged since 0027, so authenticators set up before 0036 still decrypt. */
export const factorBinding = (userId: number, openId: string) => `irb-staff-v1:${userId}:${openId}`;
export function encryptSeed(secret: string, account: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(account));
  const bytes = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString("base64");
}
export function decryptSeed(encrypted: string, account: string): string {
  const bytes = Buffer.from(encrypted, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(account));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("ascii");
}

/** The counter this code belongs to, "used" when it was already spent, or null. */
export function matchCode(secret: string, code: string, lastCounter: number | null, now: number): number | "used" | null {
  const at = { token: code, secret, window: 1, timestamp: now };
  const current = TOTP.counter({ timestamp: now });
  const fresh = TOTP.validate({ ...at, afterCounter: lastCounter });
  if (fresh !== null && (lastCounter === null || current + fresh > lastCounter)) return current + fresh;
  return TOTP.validate(at) === null ? null : "used";
}

export const lockAuthenticators = (tx: Tx, userId: number) =>
  tx.select().from(staffAuthenticators).where(eq(staffAuthenticators.userId, userId))
    .orderBy(asc(staffAuthenticators.id)).for("update");

/** Spend one code against any authenticator of the account. */
export async function spendCode(tx: Tx, authenticators: Awaited<ReturnType<typeof lockAuthenticators>>, binding: string, code: string, now: number) {
  let used = false;
  for (const authenticator of authenticators) {
    const counter = matchCode(decryptSeed(authenticator.encryptedSecret, binding), code, authenticator.lastCounter, now);
    if (typeof counter === "number") {
      await tx.update(staffAuthenticators).set({ lastCounter: counter, lastUsedAt: new Date(now) })
        .where(eq(staffAuthenticators.id, authenticator.id));
      return authenticator;
    }
    used ||= counter === "used";
  }
  return used ? "used" as const : null;
}

/** True once the holder has shown they can read the account's mailbox.
 * A completed password reset or an entered email code both prove it. */
export async function mailboxProven(tx: Tx, userId: number): Promise<boolean> {
  const [state] = await tx.select({ at: accountAuthState.mailboxProvenAt }).from(accountAuthState)
    .where(eq(accountAuthState.userId, userId));
  return !!state?.at || emailVerified(tx, userId);
}

/** Remove authenticators and unfinished attempts. The caller holds the account lock. */
export async function clearAuthenticators(tx: Tx, userId: number, only?: "untrusted") {
  const removed = await tx.select({ id: staffAuthenticators.id, name: staffAuthenticators.name }).from(staffAuthenticators)
    .where(and(eq(staffAuthenticators.userId, userId), only ? eq(staffAuthenticators.mailboxTrusted, false) : undefined))
    .orderBy(asc(staffAuthenticators.id)).for("update");
  for (const { id } of removed) await tx.delete(staffAuthenticators).where(eq(staffAuthenticators.id, id));
  await tx.delete(staffTotpChallenges).where(eq(staffTotpChallenges.userId, userId));
  if (!only) await tx.delete(nativeStaffTotp).where(eq(nativeStaffTotp.userId, userId));
  return removed;
}

const notices = {
  added: {
    subjectEn: "New authenticator added", subjectAr: "أُضيف تطبيق مصادقة جديد",
    bodyEn: "An authenticator app was added to your staff account. If you did not expect this, reset your password now and tell an administrator.",
    bodyAr: "أُضيف تطبيق مصادقة إلى حسابك في اللجنة. إذا لم تتوقع ذلك، فأعد تعيين كلمة المرور الآن وأبلغ أحد المسؤولين.",
  },
  removed: {
    subjectEn: "Authenticator removed", subjectAr: "أُزيل تطبيق مصادقة",
    bodyEn: "An authenticator app was removed from your staff account. If you did not expect this, reset your password now and tell an administrator.",
    bodyAr: "أُزيل تطبيق مصادقة من حسابك في اللجنة. إذا لم تتوقع ذلك، فأعد تعيين كلمة المرور الآن وأبلغ أحد المسؤولين.",
  },
  reset: {
    subjectEn: "Your two-factor sign-in was reset", subjectAr: "أُعيد ضبط تسجيل الدخول بخطوتين",
    bodyEn: "An administrator reset the two-factor sign-in on your account and signed out all devices. Sign in with your password and set up your authenticator again. If you did not ask for this, reset your password first.",
    bodyAr: "أعاد أحد المسؤولين ضبط تسجيل الدخول بخطوتين في حسابك، وسُجّل الخروج من كل الأجهزة. سجّل الدخول بكلمة المرور ثم أعد إعداد تطبيق المصادقة. إذا لم تطلب ذلك، فأعد تعيين كلمة المرور أولاً.",
  },
  cleared: {
    subjectEn: "Set up two-factor sign-in again", subjectAr: "أعد إعداد تسجيل الدخول بخطوتين",
    bodyEn: "You reset your password. We removed the authenticator that was set up before this mailbox was confirmed. Set up your own the next time you open the staff tools.",
    bodyAr: "أعدت تعيين كلمة المرور. أزلنا تطبيق المصادقة الذي أُعدّ قبل تأكيد هذا البريد. أعد إعداد تطبيقك عند فتح أدوات اللجنة في المرة القادمة.",
  },
} as const;

/** Tell the account holder. Called after commit; a mail problem never undoes a security change. */
export async function sendSecurityNotice(userId: number, kind: keyof typeof notices, eventId: string) {
  try {
    await enqueueAdministrativeEmail({ userId, eventId: `security:${kind}:${eventId}`, category: "transactional", ...notices[kind] });
  } catch (error) {
    console.warn("[Security] Notice could not be queued", safeLogError(error));
  }
}
