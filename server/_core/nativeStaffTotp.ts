import { createHash, randomBytes } from "node:crypto";
import { parse as parseCookie } from "cookie";
import { and, eq, lt, sql } from "drizzle-orm";
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import { z } from "zod";
import { COOKIE_NAME } from "../../shared/const";
import { accountAuthState } from "../../drizzle/authSchema";
import { auditLog, users } from "../../drizzle/schema";
import { staffAuthenticators, staffSessions, staffTotpChallenges } from "../../drizzle/staffTotpSchema";
import { auditActorRole, getDb } from "../db";
import { isPlatformOwner } from "./ownerAuthority";
import { verifyPassword } from "./passwords";
import { consumeRateLimit, refundRateLimit } from "./requestLimits";
import { sdk } from "./sdk";
import { callerOf } from "./security";
import { isStaffAccount, sessionHash } from "./sessions";
import { decryptSeed, encryptSeed, factorBinding, lockAuthenticators, mailboxProven, matchCode, MAX_AUTHENTICATORS, sendSecurityNotice, spendCode } from "./staffFactors";
import { openSession, setSessionCookie } from "./staffSessions";

const CHALLENGE_MS = 5 * 60_000;
const ATTEMPT_WINDOW_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const code = z.string().regex(/^[0-9]{6}$/);
const challenge = z.string().regex(/^[a-f0-9]{64}$/);
const name = z.string().trim().min(1).max(80).refine(s => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s));
const request = z.discriminatedUnion("step", [
  // Sign in on this device: password, then a code. The first sign-in sets up the app.
  z.object({ step: z.literal("begin"), openId: z.string().min(1).max(64), password: z.string().min(1).max(200) }).strict(),
  z.object({ step: z.literal("verify"), challenge, code, name: name.optional() }).strict(),
  // Manage authenticators from a verified session. Each needs a fresh code.
  z.object({ step: z.literal("add"), name, code }).strict(),
  z.object({ step: z.literal("confirm"), challenge, code }).strict(),
  z.object({ step: z.literal("remove"), id: z.number().int().positive(), code }).strict(),
]);

/** Refusals the person can act on. Everything else is a plain refusal. */
type Refusal = "CODE_USED" | "ALREADY_SET_UP" | "NAME_TAKEN" | "TOO_MANY" | "LAST_ONE";
type Outcome =
  | { refused: Refusal | "WRONG_CODE" | "DENIED" }
  | { challenge: string; setup: string | null }
  | { session: { token: string; maxAge: number }; added: boolean }
  | { changed: "added" | "removed"; signedOut: boolean };

/** Password reauthentication starts a session-bound, short-lived attempt. Each
 * attempt has its own row, so people sharing an account can sign in at the same
 * time. Verification and revocation of the original cookie commit together. No
 * privilege is granted through these endpoints.
 */
export function registerNativeStaffTotp(app: Express) {
  // Limit each source (including IPv6 subnets) before cookie verification or
  // account lookup. A verified session is already limited per account.
  app.post("/api/auth/staff-totp", rateLimit({
    windowMs: 60_000,
    limit: 8,
    ipv6Subnet: 56,
    skip: req => callerOf(req).kind !== "anonymous",
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      res.status(429).json({ ok: false });
    },
  }), async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const deny = (status = 403, reason?: Refusal) => { res.status(status).json({ ok: false, ...(reason ? { code: reason } : {}) }); };
    try {
      const input = request.safeParse(req.body);
      if (!input.success || !req.is("application/json")) return deny(400);
      const data = input.data;
      const signingIn = data.step === "begin" || data.step === "verify";
      const session = await sdk.verifySession(parseCookie(req.headers.cookie || "")[COOKIE_NAME]);
      if (!session || session.authLevel !== (signingIn ? "aal1" : "aal2") || !session.openId.startsWith("local:")) return deny();
      if (data.step === "begin" && data.openId !== session.openId) return deny();
      const db = await getDb();
      if (!db) return deny(503);
      const [candidate] = await db.select({ id: users.id, passwordHash: users.passwordHash, openId: users.openId })
        .from(users).where(and(eq(users.openId, session.openId), eq(users.loginMethod, "password"))).limit(1);
      if (!candidate?.passwordHash || candidate.openId !== session.openId) return deny();
      const userId = candidate.id;

      // Only wrong answers count. The key follows the session version, so a password
      // reset also clears a block caused by someone who knew the old password.
      const attempts = [
        { scope: data.step === "begin" ? "staff-password" : "staff-code", limit: 10, windowMs: ATTEMPT_WINDOW_MS },
        { scope: data.step === "begin" ? "staff-password-day" : "staff-code-day", limit: 40, windowMs: DAY_MS },
      ];
      const attemptKey = `${userId}:${session.authVersion}`;
      const charged: typeof attempts = [];
      const refund = () => Promise.all(charged.map(a => refundRateLimit(a.scope, attemptKey, a.windowMs)));
      for (const attempt of attempts) {
        const limit = await consumeRateLimit(attempt.scope, attemptKey, attempt.limit, attempt.windowMs);
        if (!limit.allowed) {
          await refund();
          res.setHeader("Retry-After", limit.retryAfter);
          return deny(limit.unavailable ? 503 : 429);
        }
        charged.push(attempt);
      }
      if (data.step === "begin") {
        let correct: boolean;
        try { correct = await verifyPassword(data.password, candidate.passwordHash); }
        catch (error) { await refund(); throw error; }
        if (!correct) return deny();
      }

      const binding = factorBinding(userId, session.openId);
      const hashChallenge = (nonce: string) => sha(`${binding}:${session.authVersion}:${session.jti}:${nonce}`);
      let outcome: Outcome;
      try {
        outcome = await db.transaction(async (tx): Promise<Outcome> => {
          const denied = { refused: "DENIED" } as const;
          // Same account-first serialization as password reset and erasure.
          const [account] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
          if (!account || account.openId !== session.openId || account.loginMethod !== "password"
            || account.passwordHash !== candidate.passwordHash) return denied;
          const [state] = await tx.select().from(accountAuthState).where(eq(accountAuthState.userId, userId)).for("update");
          if ((state?.version ?? 0) !== session.authVersion || !await isStaffAccount(userId, tx)) return denied;
          const now = Date.now();
          if (session.exp * 1000 <= now) return denied;
          const authenticators = await lockAuthenticators(tx, userId);
          const log = (action: string, authenticator: { id: number; name: string }) => tx.insert(auditLog).values({
            userId, actorRole: auditActorRole(userId), action,
            details: JSON.stringify({ authenticatorId: authenticator.id, authenticator: authenticator.name }) });
          const openAttempt = async (pending: { setup?: string; name?: string; approvedBy?: number }): Promise<Outcome> => {
            const nonce = randomBytes(32).toString("hex");
            await tx.delete(staffTotpChallenges).where(and(eq(staffTotpChallenges.userId, userId), lt(staffTotpChallenges.expiresAt, new Date(now))));
            await tx.insert(staffTotpChallenges).values({ challengeHash: hashChallenge(nonce), userId,
              encryptedSecret: pending.setup ? encryptSeed(pending.setup, binding) : null, name: pending.name ?? null,
              approvedByAuthenticatorId: pending.approvedBy ?? null, expiresAt: new Date(now + CHALLENGE_MS) });
            return { challenge: nonce, setup: pending.setup ?? null };
          };
          const newSetup = () => new Secret({ size: 20 }).base32;

          if (data.step === "begin") // An enrolled seed is never disclosed.
            return openAttempt(authenticators.length ? {} : { setup: newSetup() });

          if (data.step === "add" || data.step === "remove") {
            const approver = await spendCode(tx, authenticators, binding, data.code, now);
            if (!approver) return { refused: "WRONG_CODE" };
            if (approver === "used") return { refused: "CODE_USED" };
            if (data.step === "add") {
              if (authenticators.length >= MAX_AUTHENTICATORS) return { refused: "TOO_MANY" };
              if (authenticators.some(a => a.name.toLowerCase() === data.name.toLowerCase())) return { refused: "NAME_TAKEN" };
              return openAttempt({ setup: newSetup(), name: data.name, approvedBy: approver.id });
            }
            const target = authenticators.find(a => a.id === data.id);
            if (!target) return denied;
            // Otherwise a password alone could set up the next one. The owner may return to password sign-in.
            if (authenticators.length === 1 && !isPlatformOwner(account)) return { refused: "LAST_ONE" };
            await tx.delete(staffAuthenticators).where(eq(staffAuthenticators.id, target.id));
            await tx.delete(staffTotpChallenges).where(and(eq(staffTotpChallenges.userId, userId), eq(staffTotpChallenges.approvedByAuthenticatorId, target.id)));
            // Devices that signed in with it are signed out. Colleagues stay signed in.
            const [own] = await tx.select({ id: staffSessions.authenticatorId }).from(staffSessions)
              .where(eq(staffSessions.tokenHash, sessionHash(session.jti)));
            await tx.delete(staffSessions).where(and(eq(staffSessions.userId, userId), eq(staffSessions.authenticatorId, target.id)));
            await log("staff_totp_removed", target);
            return { changed: "removed", signedOut: own?.id === target.id };
          }

          const [attempt] = await tx.select().from(staffTotpChallenges)
            .where(eq(staffTotpChallenges.challengeHash, hashChallenge(data.challenge))).for("update");
          if (!attempt || attempt.userId !== userId || attempt.expiresAt.getTime() <= now) return denied;
          const close = () => tx.delete(staffTotpChallenges).where(eq(staffTotpChallenges.challengeHash, attempt.challengeHash));

          let signedInWith: { id: number; name: string };
          let added = false;
          if (attempt.encryptedSecret) {
            // A colleague may have finished the first setup meanwhile. A password alone
            // must not add a second one.
            const approver = authenticators.find(a => a.id === attempt.approvedByAuthenticatorId);
            if (data.step === "verify" ? authenticators.length > 0 : !approver) return { refused: "ALREADY_SET_UP" };
            if (authenticators.length >= MAX_AUTHENTICATORS) return { refused: "TOO_MANY" };
            const counter = matchCode(decryptSeed(attempt.encryptedSecret, binding), data.code, null, now);
            if (typeof counter !== "number") return { refused: "WRONG_CODE" };
            const label = attempt.name ?? (data.step === "verify" ? data.name : undefined) ?? "Authenticator 1";
            if (authenticators.some(a => a.name.toLowerCase() === label.toLowerCase())) return { refused: "NAME_TAKEN" };
            const [{ insertId }] = await tx.insert(staffAuthenticators).values({ userId, name: label,
              encryptedSecret: attempt.encryptedSecret, lastCounter: counter, lastUsedAt: new Date(now),
              mailboxTrusted: approver ? approver.mailboxTrusted : await mailboxProven(tx, userId) });
            signedInWith = { id: insertId, name: label };
            added = true;
            await log("staff_totp_enrolled", signedInWith);
          } else {
            if (data.step !== "verify") return denied;
            const match = await spendCode(tx, authenticators, binding, data.code, now);
            if (!match) return { refused: "WRONG_CODE" };
            if (match === "used") return { refused: "CODE_USED" };
            signedInWith = match;
            await log("staff_totp_verified", signedInWith);
          }
          await close();
          if (data.step === "confirm") return { changed: "added", signedOut: false };
          // A concurrent logout or earlier step-up must prevent a new session.
          // A duplicate primary key rolls back the entire verification.
          await tx.execute(sql`INSERT INTO session_revocations (tokenHash, expiresAt) VALUES (${sha(session.jti)}, ${session.exp * 1000})`);
          await tx.delete(staffSessions).where(eq(staffSessions.tokenHash, sessionHash(session.jti)));
          return { added, session: await openSession({ user: account, name: session.name, authVersion: session.authVersion,
            authLevel: "aal2", authenticatorId: signedInWith.id }, tx) };
        });
      } catch (error) {
        await refund();
        throw error;
      }

      if ("refused" in outcome) {
        // An attempt that no longer exists still counts, or it could be guessed for free.
        if (outcome.refused === "WRONG_CODE" || outcome.refused === "DENIED") return deny();
        await refund();
        return deny(409, outcome.refused);
      }
      await refund();
      if ("challenge" in outcome) {
        const { challenge: nonce, setup } = outcome;
        const qr = setup ? await QRCode.toDataURL(new TOTP({
          issuer: "IRB Saudi Arabia", label: `Staff ${userId}`, secret: setup,
        }).toString(), { width: 260, margin: 4 }) : null;
        res.json({ challenge: nonce, setup, qr });
        return;
      }
      if ("changed" in outcome) {
        await sendSecurityNotice(userId, outcome.changed, randomBytes(8).toString("hex"));
        res.json({ ok: true, signedOut: outcome.signedOut });
        return;
      }
      if (outcome.added) await sendSecurityNotice(userId, "added", randomBytes(8).toString("hex"));
      setSessionCookie(req, res, outcome.session);
      res.json({ ok: true });
    } catch {
      // Suppress raw database, cryptography, password and challenge diagnostics.
      if (!res.headersSent) deny(503);
    }
  });
}
