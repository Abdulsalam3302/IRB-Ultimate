import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { COOKIE_NAME, SESSION_TTL_MS, STAFF_SESSION_MS } from "../../shared/const";
import type { User } from "../../drizzle/schema";
import { getDb, type DatabaseTransaction as Tx } from "../db";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";
import { isPlatformOwner } from "./ownerAuthority";
import { safeLogError } from "./safeLog";
import { sdk } from "./sdk";
import { callerOf, type Caller } from "./security";
import { hasAuthenticator, isStaffAccount, recordStaffSession, touchStaffSession } from "./sessions";
import { staffMfaRequired } from "./staffAuth";

const RENEW_AFTER_MS = 24 * 60 * 60_000;
const CLASS_TTL_MS = 10_000;

type Verified = Awaited<ReturnType<typeof sdk.verifySession>>;
type Session = NonNullable<Verified>;
type Seen = { caller: Caller; session: Session | null };
const seen = new WeakMap<Request, Seen>();
const recent = new Map<string, { until: number; seen: Promise<Seen> }>();

function cookieToken(req: Request) {
  return new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1];
}

async function identify(req: Request): Promise<Seen> {
  try {
    const { user, session } = await sdk.authenticateSession(req);
    const staff = await isStaffAccount(user.id);
    return { caller: { kind: staff ? "staff" : "user", id: user.id }, session };
  } catch {
    return { caller: { kind: "anonymous" }, session: null };
  }
}

/** For counting requests only, never for access. Remembering the answer for a few
 * seconds spares the database one lookup for every parallel request of a page. */
export async function classifyCaller(req: Request): Promise<Caller> {
  const token = cookieToken(req);
  if (!token || token.length > 4096) return { kind: "anonymous" };
  const now = Date.now();
  let entry = recent.get(token);
  if (!entry || entry.until <= now) {
    if (recent.size >= 5000) recent.clear();
    entry = { until: now + CLASS_TTL_MS, seen: identify(req) };
    recent.set(token, entry);
  }
  const result = await entry.seen;
  // Never remember a refusal: a forged cookie must not fill the memory.
  if (result.caller.kind === "anonymous") recent.delete(token);
  seen.set(req, result);
  return result.caller;
}

type Issue = {
  user: Pick<User, "id" | "openId" | "role">; name: string; authVersion: number;
  authLevel: "aal1" | "aal2"; authenticatorId?: number;
};

/** Staff who have met the sign-in policy get a session without an end date.
 * Everybody else keeps the ordinary one. Returns the token to put in the cookie. */
export async function openSession(input: Issue, tx?: Tx): Promise<{ token: string; maxAge: number }> {
  const satisfied = input.authLevel === "aal2" || !staffMfaRequired({ ...input.user,
    factorEnrolled: isPlatformOwner(input.user) && await hasAuthenticator(input.user.id) });
  const db = tx ?? await getDb();
  if (satisfied && db && await isStaffAccount(input.user.id, tx)) {
    const id = randomUUID();
    await recordStaffSession(db as Tx, { id, userId: input.user.id, authenticatorId: input.authenticatorId });
    return { token: await sdk.signSession({ openId: input.user.openId, name: input.name, appId: ENV.appId,
      authVersion: input.authVersion, authLevel: input.authLevel }, { staffSessionId: id }), maxAge: STAFF_SESSION_MS };
  }
  return { token: await sdk.createSessionToken(input.user.openId, { name: input.name, expiresInMs: SESSION_TTL_MS,
    authLevel: input.authLevel, authVersion: input.authVersion }), maxAge: SESSION_TTL_MS };
}

export function setSessionCookie(req: Request, res: Response, session: { token: string; maxAge: number }) {
  res.cookie(COOKIE_NAME, session.token, { ...getSessionCookieOptions(req), maxAge: session.maxAge });
}

/** Roll a staff session forward about once a day while it is in use. */
export async function renewStaffSession(req: Request, res: Response, next: NextFunction) {
  try {
    const session = callerOf(req).kind === "staff" ? seen.get(req)?.session : null;
    if (session?.staff && Date.now() - session.iat * 1000 > RENEW_AFTER_MS && await touchStaffSession(session.jti)) {
      const token = await sdk.signSession(session, { staffSessionId: session.jti });
      setSessionCookie(req, res, { token, maxAge: STAFF_SESSION_MS });
    }
  } catch (error) {
    // The current cookie stays valid; the next request tries again.
    console.warn("[Session] Renewal deferred", safeLogError(error));
  }
  next();
}
