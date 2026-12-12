import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { parse as parseCookie } from "cookie";
import { and, eq, sql } from "drizzle-orm";
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import { z } from "zod";
import { COOKIE_NAME } from "../../shared/const";
import { accountAuthState } from "../../drizzle/authSchema";
import { auditLog, committeeMembers, users } from "../../drizzle/schema";
import { nativeStaffTotp } from "../../drizzle/staffTotpSchema";
import { auditActorRole, getDb } from "../db";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";
import { isPlatformOwner } from "./ownerAuthority";
import { verifyPassword } from "./passwords";
import { consumeRateLimit } from "./requestLimits";
import { sdk } from "./sdk";

const CHALLENGE_MS = 5 * 60_000;
const SESSION_MS = 30 * 60_000;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const request = z.discriminatedUnion("step", [
  z.object({ step: z.literal("begin"), openId: z.string().min(1).max(64), password: z.string().min(1).max(200) }).strict(),
  z.object({ step: z.literal("verify"), challenge: z.string().regex(/^[a-f0-9]{64}$/), code: z.string().regex(/^[0-9]{6}$/) }).strict(),
]);

function encryptionKey() {
  const raw = process.env.STAFF_TOTP_ENCRYPTION_KEY || "";
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64") !== raw || raw === ENV.cookieSecret) {
    throw new Error("Staff factor key unavailable");
  }
  return key;
}
function encrypt(secret: string, account: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(account));
  const bytes = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString("base64");
}
function decrypt(encrypted: string, account: string): string {
  const bytes = Buffer.from(encrypted, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(account));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("ascii");
}

/** Password reauthentication starts a session-bound, short-lived challenge.
 * Verification and revocation of the original cookie commit together. No
 * factor reset or privilege grant is available through these endpoints.
 */
export function registerNativeStaffTotp(app: Express) {
  // Limit each source (including IPv6 subnets) before cookie verification
  // or account lookup. Keep the durable cross-instance IP and account limits.
  app.post("/api/auth/staff-totp", rateLimit({
    windowMs: 60_000,
    limit: 8,
    ipv6Subnet: 56,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      res.status(429).json({ ok: false });
    },
  }), async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const deny = (status = 403) => { res.status(status).json({ ok: false }); };
    try {
      const input = request.safeParse(req.body);
      if (!input.success || !req.is("application/json")) return deny(400);
      const data = input.data;
      const session = await sdk.verifySession(parseCookie(req.headers.cookie || "")[COOKIE_NAME]);
      if (!session || session.authLevel !== "aal1" || !session.openId.startsWith("local:")) return deny();
      if (data.step === "begin" && data.openId !== session.openId) return deny();
      const db = await getDb();
      if (!db) return deny(503);
      const [candidate] = await db.select({ id: users.id, passwordHash: users.passwordHash, role: users.role, openId: users.openId })
        .from(users).where(and(eq(users.openId, session.openId), eq(users.loginMethod, "password"))).limit(1);
      if (!candidate?.passwordHash || candidate.openId !== session.openId || isPlatformOwner(candidate)) return deny();
      const userId = candidate.id;
      const limit = await consumeRateLimit(`staff-totp-${data.step}`, String(userId), 5, 15 * 60_000);
      if (!limit.allowed) {
        res.setHeader("Retry-After", limit.retryAfter);
        return deny(limit.unavailable ? 503 : 429);
      }
      if (data.step === "begin" && !await verifyPassword(data.password, candidate.passwordHash)) return deny();
      const binding = `irb-staff-v1:${userId}:${session.openId}`;
      const challengeHash = (nonce: string) => sha(`${binding}:${session.authVersion}:${session.jti}:${nonce}`);
      const outcome = await db.transaction(async tx => {
        // Same account-first serialization as password reset and erasure.
        const [account] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
        if (!account || account.openId !== session.openId || account.loginMethod !== "password"
          || account.passwordHash !== candidate.passwordHash || isPlatformOwner(account)) return null;
        const [state] = await tx.select().from(accountAuthState).where(eq(accountAuthState.userId, userId)).for("update");
        if ((state?.version ?? 0) !== session.authVersion) return null;
        if (account.role !== "admin") {
          const [member] = await tx.select({ id: committeeMembers.id }).from(committeeMembers)
            .where(and(eq(committeeMembers.userId, userId), eq(committeeMembers.isActive, true),
              sql`${committeeMembers.appointedAt} IS NOT NULL AND CHAR_LENGTH(TRIM(${committeeMembers.qualificationReference})) >= 10`))
            .limit(1).for("update");
          if (!member) return null;
        }
        const [factor] = await tx.select().from(nativeStaffTotp).where(eq(nativeStaffTotp.userId, userId)).for("update");
        const now = Date.now();
        if (session.exp * 1000 <= now) return null;
        if (data.step === "begin") {
          const challenge = randomBytes(32).toString("hex");
          const pending = { challengeHash: challengeHash(challenge), challengeUntil: new Date(now + CHALLENGE_MS) };
          if (factor?.verifiedAt) {
            await tx.update(nativeStaffTotp).set(pending).where(eq(nativeStaffTotp.userId, userId));
            return { challenge, setup: null };
          }
          // Replace an unfinished setup only. An enrolled seed is never disclosed.
          const setup = new Secret({ size: 20 }).base32;
          const values = { ...pending, encryptedSecret: encrypt(setup, binding) };
          if (factor) await tx.update(nativeStaffTotp).set(values).where(eq(nativeStaffTotp.userId, userId));
          else await tx.insert(nativeStaffTotp).values({ userId, ...values });
          return { challenge, setup };
        }
        if (!factor?.challengeUntil || factor.challengeUntil.getTime() <= now || factor.challengeHash !== challengeHash(data.challenge)) return null;
        const delta = TOTP.validate({ token: data.code, secret: decrypt(factor.encryptedSecret, binding),
          window: 1, timestamp: now, afterCounter: factor.lastCounter });
        if (delta === null) return null;
        const counter = TOTP.counter({ timestamp: now }) + delta;
        if (factor.lastCounter !== null && counter <= factor.lastCounter) return null;
        await tx.update(nativeStaffTotp).set({
          lastCounter: counter, challengeHash: null, challengeUntil: null, verifiedAt: factor.verifiedAt ?? new Date(now),
        }).where(eq(nativeStaffTotp.userId, userId));
        // A concurrent logout or earlier step-up must prevent a new session.
        // A duplicate primary key rolls back the entire verification.
        await tx.execute(sql`INSERT INTO session_revocations (tokenHash, expiresAt) VALUES (${sha(session.jti)}, ${session.exp * 1000})`);
        await tx.insert(auditLog).values({ userId, actorRole: auditActorRole(userId),
          action: factor.verifiedAt ? "staff_totp_verified" : "staff_totp_enrolled" });
        return { verified: true };
      });
      if (!outcome) return deny();
      if ("challenge" in outcome) {
        const { challenge, setup } = outcome;
        const qr = setup ? await QRCode.toDataURL(new TOTP({
          issuer: "IRB Saudi Arabia", label: `Staff ${userId}`, secret: setup,
        }).toString(), { width: 260, margin: 4 }) : null;
        res.json({ challenge, setup, qr });
        return;
      }
      const maxAge = Math.min(SESSION_MS, session.exp * 1000 - Date.now());
      if (maxAge < 1000) return deny();
      const token = await sdk.signSession({
        openId: session.openId, name: session.name, appId: session.appId, authVersion: session.authVersion, authLevel: "aal2",
      }, { expiresInMs: maxAge });
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge });
      res.json({ ok: true });
    } catch {
      // Suppress raw database, cryptography, password and challenge diagnostics.
      if (!res.headersSent) deny(503);
    }
  });
}
