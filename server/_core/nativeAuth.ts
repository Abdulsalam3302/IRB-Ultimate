import type { Express, Request, Response } from "express";
import { queueWelcomeEmail } from "../email/events";
import { mailConfig, normalizedEmail } from "../email/config";
import { wakeEmailOutboxWorker } from "../email/outbox";
import { nanoid } from "nanoid";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { sdk } from "./sdk";
import { openSession, setSessionCookie } from "./staffSessions";
import { hashPassword, verifyPassword } from "./passwords";
import { clientIpKey } from "./security";
import { consumeRateLimit, refundRateLimit } from "./requestLimits";
import { boundedInt } from "./limits";

// ─── Validation ──────────────────────────────────────────────────────────────

// Pragmatic email shape check — we deliberately don't try to fully implement
// RFC 5322. Anything with a local part, an @, and a dotted domain passes; the
// 320-char cap matches the DB column.
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const MIN_PASSWORD = 12;
const MAX_PASSWORD = 200;
const MAX_NAME = 255;

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 320 || !EMAIL_RE.test(email)) return null;
  return email;
}

// New addresses must be usable by the configured mailer. Keep login and
// disabled-mail registration compatible with existing local credentials.
function registrationEmail(value: unknown): string | null {
  const email = normalizeEmail(value);
  if (!email || !mailConfig()) return email;
  try {
    return normalizedEmail(email);
  } catch {
    return null;
  }
}

function cleanName(value: unknown, fallbackEmail: string): string {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, MAX_NAME);
  return fallbackEmail.split("@")[0]!.slice(0, MAX_NAME);
}

// ─── Wrong-password throttle ─────────────────────────────────────────────────
//
// Only wrong passwords count, and they count against the email AND the network
// they came from. A stranger guessing from elsewhere can therefore never lock
// the real person, or a shared office account, out of signing in.
// Guesses spread over many networks hit the account ceiling. That never closes
// the account either: every network is slowed to a few tries per window, which
// still lets the right password in.
const FAILED_WINDOW_MS = 15 * 60_000; // 15 minutes
const FAILED_MAX = 8; // wrong passwords per account and network
const ACCOUNT_WINDOW_MS = 60 * 60_000; // 1 hour
const ACCOUNT_CEILING = 40; // wrong passwords per account, all networks together
const FAILED_MAX_UNDER_ATTACK = 3;
const REGISTER_WINDOW_MS = 60 * 60_000; // 1 hour
const REGISTER_MAX = 20; // new accounts per IP per window
// Per-IP keys are only as trustworthy as X-Forwarded-For, which a direct
// caller to the Railway origin can forge to rotate buckets. This global
// ceiling is IP-independent, so even unlimited IP spoofing cannot create
// more than GLOBAL_REGISTER_MAX accounts per hour platform-wide.
const GLOBAL_REGISTER_MAX = boundedInt(process.env.REGISTER_GLOBAL_HOURLY_MAX, 100, 1, 1000);
async function hit(scope: string, key: string, windowMs: number, max: number): Promise<boolean> {
  return (await consumeRateLimit(scope, key, max, windowMs)).allowed;
}

// A throwaway hash so a login attempt against a non-existent account spends
// roughly the same CPU as a real one — closes the timing side-channel that
// would otherwise let an attacker enumerate registered emails.
const DUMMY_HASH =
  "scrypt$32768$8$1$00000000000000000000000000000000$" + "0".repeat(128);

async function issueSession(req: Request, res: Response, user: Pick<User, "id" | "openId" | "role"> & { authVersion?: number }, name: string) {
  // A new sign-in replaces the one this browser held. Staff sessions do not lapse,
  // so the old one is ended instead of left open.
  await sdk.revokeRequestSession(req).catch(() => {});
  setSessionCookie(req, res, await openSession({ user, name, authVersion: user.authVersion ?? 0, authLevel: "aal1" }));
}

// ─── Routes ──────────────────────────────────────────────────────────────────

export function registerNativeAuthRoutes(app: Express) {
  console.log("[NativeAuth] Email/password auth enabled at /api/auth/register and /api/auth/login");

  app.post("/api/auth/register", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = registrationEmail(body.email);
      if (!email) {
        res.status(400).json({ error: "Please enter a valid email address.", code: "INVALID_EMAIL" });
        return;
      }
      const password = typeof body.password === "string" ? body.password : "";
      if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
        res.status(400).json({
          error: `Password must be between ${MIN_PASSWORD} and ${MAX_PASSWORD} characters.`,
          code: "WEAK_PASSWORD",
        });
        return;
      }

      // Real client IP — behind the Vercel rewrite every visitor shares the
      // proxy's egress IP, so keying on req.ip would cap sign-ups for the
      // whole site at REGISTER_MAX/hour.
      const ip = clientIpKey(req);
      if (!await hit("registrations", ip, REGISTER_WINDOW_MS, REGISTER_MAX)) {
        res.status(429).json({ error: "Too many sign-ups from this network. Try again later.", code: "RATE_LIMITED" });
        return;
      }
      // IP-independent backstop against X-Forwarded-For rotation.
      if (!await hit("globalRegistrations", "global", REGISTER_WINDOW_MS, GLOBAL_REGISTER_MAX)) {
        res.status(429).json({ error: "Sign-ups are temporarily rate-limited. Please try again shortly.", code: "RATE_LIMITED" });
        return;
      }

      const existing = await db.getUserByEmail(email);
      if (existing) {
        res.status(409).json({
          error: "An account with this email already exists. Please sign in.",
          code: "EMAIL_EXISTS",
        });
        return;
      }

      const name = cleanName(body.name, email);
      const passwordHash = await hashPassword(password);
      const openId = `local:${nanoid()}`.slice(0, 64);
      let welcomeQueued = false;
      const user = await db.createLocalUser(
        { openId, name, email, passwordHash },
        async (tx, userId) => {
          const result = await queueWelcomeEmail({ userId, eventId: `welcome:${userId}` }, tx);
          welcomeQueued = result.status === "queued";
        }
      );
      if (welcomeQueued) wakeEmailOutboxWorker();
      await issueSession(req, res, user, name);
      res.json({ ok: true, openId: user.openId, role: user.role });
    } catch (error) {
      console.error("[NativeAuth] register failed");
      if (!res.headersSent) {
        res.status(500).json({ error: "Could not create account. Please try again.", code: "SERVER_ERROR" });
      }
    }
  });

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const password = typeof body.password === "string" ? body.password : "";

      // Generic response for every credential failure — never reveal whether
      // the email exists or the password was wrong.
      const reject = () =>
        res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });

      if (!email || !password || password.length > MAX_PASSWORD) {
        await verifyPassword("invalid", DUMMY_HASH); // equalise timing
        reject();
        return;
      }

      // Charge the attempt first and give it back when it was right. Checking first
      // would let parallel guesses through.
      const source = `${email}|${clientIpKey(req)}`;
      const account = await consumeRateLimit("login-account", email, ACCOUNT_CEILING, ACCOUNT_WINDOW_MS);
      const attempt = await consumeRateLimit("login-source", source,
        account.allowed ? FAILED_MAX : FAILED_MAX_UNDER_ATTACK, FAILED_WINDOW_MS);
      const refundAccount = () => account.allowed ? refundRateLimit("login-account", email, ACCOUNT_WINDOW_MS) : undefined;
      if (!attempt.allowed) {
        await refundAccount();
        res.setHeader("Retry-After", attempt.retryAfter);
        res.status(attempt.unavailable ? 503 : 429).json({
          error: "Too many wrong passwords. Wait a few minutes, or reset your password.",
          code: "RATE_LIMITED", retryAfter: attempt.retryAfter,
        });
        return;
      }

      const user = await db.getLocalUserByEmail(email);
      let ok = false;
      try {
        ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH) && !!user;
      } catch (error) {
        // The server was too busy to check, so nothing was guessed.
        await refundAccount();
        await refundRateLimit("login-source", source, FAILED_WINDOW_MS);
        throw error;
      }

      if (!user || !ok) {
        reject();
        return;
      }
      await refundAccount();
      await refundRateLimit("login-source", source, FAILED_WINDOW_MS, "all");

      await db.upsertUser({ openId: user.openId, lastSignedIn: new Date() });
      await issueSession(req, res, user, user.name ?? email.split("@")[0]!);
      res.json({ ok: true, openId: user.openId, role: user.role });
    } catch (error) {
      console.error("[NativeAuth] login failed");
      if (!res.headersSent) {
        res.status(500).json({ error: "Sign-in failed. Please try again.", code: "SERVER_ERROR" });
      }
    }
  });
}
