import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lte } from "drizzle-orm";
import type { Express } from "express";
import {
  accountAuthState,
  passwordResetTokens,
} from "../../drizzle/authSchema";
import { auditLog, users } from "../../drizzle/schema";
import { auditActorRole, getDb, getLocalUserByEmail } from "../db";
import { queuePasswordResetEmail } from "../email/events";
import {
  cancelPendingPasswordResetEmails,
  wakeEmailOutboxWorker,
} from "../email/outbox";
import { mailConfig } from "../email/config";
import { consumeRateLimit } from "./requestLimits";
import { clientIpKey } from "./security";
import { hashPassword } from "./passwords";
import { endAllSessions } from "./sessions";
import { clearAuthenticators, sendSecurityNotice } from "./staffFactors";

export const resetTokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const RESET_TTL_MS = 30 * 60_000;
// Links stay valid when another one is requested. Otherwise anyone who knows an
// email address could keep cancelling its owner's link. While this many are
// alive no further email is sent, so the mailbox cannot be flooded either.
const MAX_LIVE_LINKS = 2;
// After this many links in a day someone is probably pestering the account. Links
// then live longer and are sent one at a time, so the mailbox always holds one
// that works while the platform's small daily email allowance is protected.
const DAILY_QUICK_LINKS = 6;
const SLOW_RESET_TTL_MS = 3 * 60 * 60_000;
const GENERIC_RESPONSE = { ok: true };

export async function requestPasswordReset(email: string) {
  const config = mailConfig();
  if (!config) return;
  const user = await getLocalUserByEmail(email);
  if (!user?.passwordHash || user.loginMethod === "deleted") return;
  const database = await getDb();
  if (!database) throw new Error("Recovery database unavailable");
  const token = randomBytes(32).toString("hex");
  const tokenHash = resetTokenHash(token);
  // Serialize recovery requests per account, and retain no plaintext token.
  const queued = await database.transaction(async tx => {
    const [current] = await tx
      .select({
        loginMethod: users.loginMethod,
        email: users.email,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.id, user.id))
      .for("update");
    if (
      !current ||
      current.loginMethod === "deleted" ||
      current.email?.trim().toLowerCase() !== email.trim().toLowerCase() ||
      current.passwordHash !== user.passwordHash
    )
      return;
    await tx
      .delete(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          lte(passwordResetTokens.expiresAt, new Date())
        )
      );
    const live = await tx
      .select({ tokenHash: passwordResetTokens.tokenHash })
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, user.id));
    if (live.length >= MAX_LIVE_LINKS) return;
    const quick = await consumeRateLimit(
      "password-reset-day",
      String(user.id),
      DAILY_QUICK_LINKS,
      86_400_000
    );
    if (!quick.allowed && live.length) return;
    const expiresAt = new Date(
      Date.now() + (quick.allowed ? RESET_TTL_MS : SLOW_RESET_TTL_MS)
    );
    await tx
      .insert(passwordResetTokens)
      .values({ userId: user.id, tokenHash, expiresAt });
    // A failed encryption must also roll back the new link. Provider delivery
    // happens separately after commit.
    return queuePasswordResetEmail(
      {
        userId: user.id,
        eventId: `reset:${tokenHash}`,
        expiresAt,
        resetUrl: `${config.site}/reset-password#token=${token}`,
      },
      tx
    );
  });
  if (queued?.status === "queued") wakeEmailOutboxWorker();
}

export async function completePasswordReset(
  token: string,
  password: string
): Promise<boolean> {
  if (
    !/^[a-f0-9]{64}$/.test(token) ||
    password.length < 12 ||
    password.length > 200
  )
    return false;
  const database = await getDb();
  if (!database) throw new Error("Recovery database unavailable");
  const tokenHash = resetTokenHash(token);
  const [candidate] = await database
    .select()
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.tokenHash, tokenHash),
        isNull(passwordResetTokens.consumedAt),
        gt(passwordResetTokens.expiresAt, new Date())
      )
    )
    .limit(1);
  if (!candidate) return false;
  const passwordHash = await hashPassword(password);
  let cleared = false;
  const done = await database.transaction(async tx => {
    // Same lock order as request/deletion: account first, then token.
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, candidate.userId))
      .for("update");
    if (!user?.passwordHash || user.loginMethod === "deleted") return false;
    const [current] = await tx
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.consumedAt),
          gt(passwordResetTokens.expiresAt, new Date())
        )
      )
      .for("update");
    if (!current) return false;
    await tx.update(users).set({ passwordHash }).where(eq(users.id, user.id));
    // Signs out every device, including anyone who knew the old password.
    await endAllSessions(tx, user.id);
    await tx
      .update(accountAuthState)
      .set({ mailboxProvenAt: new Date() })
      .where(eq(accountAuthState.userId, user.id));
    // An authenticator set up before anyone proved control of this mailbox may
    // belong to a stranger who registered the address. The mailbox owner has now
    // proved it, so that authenticator goes. One set up after proof stays: a
    // stolen mailbox alone must never remove two-factor sign-in.
    const removed = await clearAuthenticators(tx, user.id, "untrusted");
    cleared = removed.length > 0;
    if (cleared)
      await tx.insert(auditLog).values({
        userId: user.id,
        actorRole: auditActorRole(user.id),
        action: "staff_totp_cleared_by_recovery",
        details: JSON.stringify({ authenticators: removed }),
      });
    await tx
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, user.id));
    await cancelPendingPasswordResetEmails(tx, user.id);
    return true;
  });
  if (done && cleared) await sendSecurityNotice(candidate.userId, "cleared", tokenHash);
  return done;
}

export function registerPasswordResetRoutes(app: Express) {
  app.get("/api/auth/recovery-status", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      res.json({ available: Boolean(mailConfig()) });
    } catch {
      res.json({ available: false });
    }
  });
  app.post("/api/auth/forgot-password", async (req, res) => {
    const email =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    try {
      if (!mailConfig()) {
        res
          .status(503)
          .json({
            error:
              "Email recovery is not available yet. Contact platform support.",
          });
        return;
      }
      if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.json(GENERIC_RESPONSE);
        return;
      }
      // Per email and network: a stranger's requests never use up the owner's.
      const network = clientIpKey(req);
      const source = await consumeRateLimit(
        "password-reset-source",
        `${email}|${network}`,
        3,
        60 * 60_000
      );
      const total =
        source.allowed &&
        (await consumeRateLimit(
          "password-reset-network",
          network,
          20,
          60 * 60_000
        ));
      if (total && total.allowed) await requestPasswordReset(email);
    } catch {
      console.warn("[Recovery] Email could not be queued");
    }
    // Includes unknown, provider-only, throttled and disabled accounts.
    res.json(GENERIC_RESPONSE);
  });
  app.post("/api/auth/reset-password", async (req, res) => {
    try {
      const allowed = await consumeRateLimit(
        "password-reset-completion",
        clientIpKey(req),
        8,
        15 * 60_000
      );
      if (!allowed.allowed) {
        res
          .status(429)
          .json({ error: "Too many attempts. Please try again later." });
        return;
      }
      const { token, password } = req.body ?? {};
      if (
        typeof token !== "string" ||
        typeof password !== "string" ||
        !(await completePasswordReset(token, password))
      ) {
        res.status(400).json({
          error:
            "Use a valid, unexpired recovery link and a password of 12–200 characters.",
        });
        return;
      }
      res.json(GENERIC_RESPONSE);
    } catch {
      res.status(503).json({
        error:
          "Password recovery is temporarily unavailable. Please try again.",
      });
    }
  });
}
