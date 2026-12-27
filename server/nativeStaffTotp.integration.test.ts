import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { eq, inArray, sql } from "drizzle-orm";
import { parse as parseCookie } from "cookie";
import express from "express";
import { Secret, TOTP } from "otpauth";
import { readFileSync } from "node:fs";
import { accountAuthState } from "../drizzle/authSchema";
import { auditLog, committeeMembers, users } from "../drizzle/schema";
import { nativeStaffTotp, staffAuthenticators, staffTotpChallenges } from "../drizzle/staffTotpSchema";
import { COOKIE_NAME, STAFF_SESSION_MS } from "../shared/const";
import { createLocalUser, getDb } from "./db";
import { registerNativeStaffTotp } from "./_core/nativeStaffTotp";
import { hashPassword } from "./_core/passwords";
import { encryptSeed, factorBinding } from "./_core/staffFactors";
import { sdk } from "./_core/sdk";

// vitest.config.ts accepts only loopback *_test databases.
describe.skipIf(!process.env.DATABASE_URL)("native staff authenticator exchange", () => {
  const password = randomUUID();
  const key = randomBytes(32).toString("base64");
  const ids: number[] = [];
  const revocations: string[] = [];
  let database: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  let server: Server;
  let url: string;
  let passwordHash: string;

  beforeAll(async () => {
    database = (await getDb())!;
    passwordHash = await hashPassword(password);
  });
  beforeEach(() => listen());
  async function listen() {
    if (server?.listening) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    const app = express();
    app.use(express.json());
    registerNativeStaffTotp(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test listener unavailable");
    url = `http://127.0.0.1:${address.port}/api/auth/staff-totp`;
  }
  afterEach(async () => {
    vi.unstubAllEnvs();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });
  afterAll(async () => {
    if (!ids.length) return;
    await database.delete(auditLog).where(inArray(auditLog.userId, ids));
    await database.delete(committeeMembers).where(inArray(committeeMembers.userId, ids));
    await database.delete(accountAuthState).where(inArray(accountAuthState.userId, ids));
    await database.delete(users).where(inArray(users.id, ids));
    for (const hash of revocations) await database.execute(sql`DELETE FROM session_revocations WHERE tokenHash = ${hash}`);
  });

  async function fixture(role: "admin" | "committee" | "user") {
    vi.stubEnv("STAFF_TOTP_ENCRYPTION_KEY", key);
    const openId = `local:${randomUUID()}`;
    const { id } = (await createLocalUser({
      openId, name: "Synthetic native staff", email: `${randomUUID()}@example.test`, passwordHash,
    }))!;
    ids.push(id);
    if (role === "admin") await database.update(users).set({ role }).where(eq(users.id, id));
    if (role === "committee") await database.insert(committeeMembers).values({
      userId: id, isActive: true, qualificationReference: "Synthetic appointment", appointedAt: new Date(),
      totalAssignments: 999999, // stay out of parallel workflow tests' reviewer pool
    });
    const token = await sdk.createSessionToken(openId);
    const { jti } = (await sdk.verifySession(token))!;
    revocations.push(createHash("sha256").update(jti).digest("hex"));
    return { id, token, openId, begin: { step: "begin", openId, password } };
  }
  async function post(token: string, data: object) {
    const res = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: `${COOKIE_NAME}=${token}` },
      body: JSON.stringify(data),
    });
    expect(res.headers.get("cache-control")).toContain("no-store");
    const cookie = res.headers.get("set-cookie");
    const body = await res.json();
    if (!res.ok) {
      expect(body).toEqual(res.status === 409 ? { ok: false, code: expect.any(String) } : { ok: false });
      expect(cookie).toBeNull();
    }
    return { status: res.status, body, cookie, retryAfter: res.headers.get("retry-after") };
  }

  it("also limits unauthenticated traffic before looking up an account", async () => {
    for (let i = 0; i < 8; i++) expect((await post("", {})).status).toBe(400);
    const limited = await post("", {});
    expect(limited.status).toBe(429);
    expect(Number(limited.retryAfter)).toBeGreaterThan(0);
  });

  it("requires staff authority and a matching local session before any enrollment", async () => {
    const { token, begin, id } = await fixture("user");
    expect((await post("", begin)).status).toBe(403);
    expect((await post(token, begin)).status).toBe(403);
    expect((await post(token, { ...begin, role: "admin" })).status).toBe(400);
    expect(await database.select().from(staffTotpChallenges).where(eq(staffTotpChallenges.userId, id))).toHaveLength(0);
    expect(await database.select().from(staffAuthenticators).where(eq(staffAuthenticators.userId, id))).toHaveLength(0);
  });

  it("binds enrollment to the initiating session, encrypts the seed, consumes a code once and replaces the old cookie", async () => {
    const { token, begin, openId, id } = await fixture("committee");
    expect((await post(token, { ...begin, openId: "local:another-session" })).status).toBe(403);
    expect((await post(token, { ...begin, password: "incorrect" })).status).toBe(403);
    const { body: enrollment } = await post(token, begin);
    expect(enrollment.qr).toMatch(/^data:image\/png;base64,/);
    expect(enrollment.setup).toMatch(/^[A-Z2-7]{32}$/);
    const [stored] = await database.select().from(staffTotpChallenges).where(eq(staffTotpChallenges.userId, id));
    expect(stored.encryptedSecret).not.toContain(enrollment.setup);
    expect(stored.challengeHash).not.toBe(enrollment.challenge);
    expect(await database.select().from(staffAuthenticators).where(eq(staffAuthenticators.userId, id))).toHaveLength(0);
    const other = await sdk.createSessionToken(openId);
    const code = TOTP.generate({ secret: enrollment.setup, timestamp: Date.now() + 30_000 });
    const verification = { step: "verify", challenge: enrollment.challenge, code };
    expect((await post(other, verification)).status).toBe(403);
    const responses = await Promise.all([post(token, verification), post(token, verification)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 403]);
    const success = responses.find(r => r.status === 200)!;
    expect(success.cookie).toContain("HttpOnly");
    expect(success.body).toEqual({ ok: true });
    const elevated = parseCookie(success.cookie!)[COOKIE_NAME];
    const session = await sdk.verifySession(elevated);
    expect(session).toMatchObject({ openId, authLevel: "aal2", authVersion: 0 });
    // Two-factor sign-in happens once per device. The session then stays open.
    expect(session!.staff).toBe(true);
    expect(session!.exp * 1000).toBeGreaterThan(Date.now() + STAFF_SESSION_MS - 60_000);
    expect(success.cookie).toMatch(/Max-Age=34560000/);
    expect(await sdk.verifySession(token)).toBeNull();
    const { body: subsequent } = await post(other, begin);
    expect(subsequent).toEqual({ setup: null, qr: null, challenge: expect.any(String) });
    const replay = await post(other, { ...verification, challenge: subsequent.challenge });
    expect(replay).toMatchObject({ status: 409, body: { code: "CODE_USED" } });
    const events = await database.select().from(auditLog).where(eq(auditLog.userId, id));
    expect(events).toMatchObject([{ action: "staff_totp_enrolled", actorRole: "committee" }]);
    expect(JSON.parse(events[0].details!)).toEqual({ authenticatorId: expect.any(Number), authenticator: "Authenticator 1" });
  });

  it("denies a factor after staff removal, expiry, key loss or password reset", async () => {
    const { token, begin, id } = await fixture("committee");
    const { body } = await post(token, begin);
    const verify = { step: "verify", challenge: body.challenge, code: TOTP.generate({ secret: body.setup }) };
    vi.stubEnv("STAFF_TOTP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    expect((await post(token, verify)).status).toBe(503);
    vi.stubEnv("STAFF_TOTP_ENCRYPTION_KEY", key);
    await database.update(committeeMembers).set({ isActive: false }).where(eq(committeeMembers.userId, id));
    expect((await post(token, verify)).status).toBe(403);
    await database.update(committeeMembers).set({ isActive: true }).where(eq(committeeMembers.userId, id));
    await database.update(staffTotpChallenges).set({ expiresAt: new Date(Date.now() - 2000) }).where(eq(staffTotpChallenges.userId, id));
    expect((await post(token, verify)).status).toBe(403);
    await database.insert(accountAuthState).values({ userId: id, version: 1 });
    expect((await post(token, begin)).status).toBe(403);
  });

  it("refuses an absent key and throttles repeated attempts per account", async () => {
    const { token, begin } = await fixture("admin");
    vi.stubEnv("STAFF_TOTP_ENCRYPTION_KEY", "");
    expect((await post(token, begin)).status).toBe(503);
    vi.stubEnv("STAFF_TOTP_ENCRYPTION_KEY", key);
    const { body } = await post(token, begin);
    expect(body.challenge).toMatch(/^[a-f0-9]{64}$/);
    // Only wrong answers count: ten per account in fifteen minutes.
    for (let i = 0; i < 11; i++) {
      if (i === 5) await listen(); // a fresh per-network counter; the account counter is in the database
      const failure = await post(token, { step: "verify", challenge: "0".repeat(64), code: "000000" });
      expect(failure.status).toBe(i === 10 ? 429 : 403);
    }
  });

  const at = (secret: string, steps: number) => TOTP.generate({ secret, timestamp: Date.now() + steps * 30_000 });
  async function enrol(who: Awaited<ReturnType<typeof fixture>>, name?: string) {
    const { body } = await post(who.token, who.begin);
    const done = await post(who.token, { step: "verify", challenge: body.challenge, code: at(body.setup, -1), ...(name ? { name } : {}) });
    expect(done.status).toBe(200);
    return { setup: body.setup as string, cookie: parseCookie(done.cookie!)[COOKIE_NAME]! };
  }
  const rewind = (id: number) => database.update(staffAuthenticators).set({ lastCounter: 1 }).where(eq(staffAuthenticators.userId, id));

  it("lets two people sharing an account sign in at the same time", async () => {
    const who = await fixture("admin");
    const { setup } = await enrol(who);
    const [first, second] = [await sdk.createSessionToken(who.openId), await sdk.createSessionToken(who.openId)];
    // The second person starts before the first one finishes. This used to cancel the first.
    const a = await post(first, who.begin);
    const b = await post(second, who.begin);
    expect((await post(first, { step: "verify", challenge: a.body.challenge, code: at(setup, 0) })).status).toBe(200);
    // Same app, same code: refused with a reason, and the attempt stays open for the next code.
    expect(await post(second, { step: "verify", challenge: b.body.challenge, code: at(setup, 0) }))
      .toMatchObject({ status: 409, body: { code: "CODE_USED" } });
    expect((await post(second, { step: "verify", challenge: b.body.challenge, code: at(setup, 1) })).status).toBe(200);
    // Attempts belong to one session.
    const third = await sdk.createSessionToken(who.openId);
    await listen();
    const c = await post(third, who.begin);
    expect((await post(await sdk.createSessionToken(who.openId), { step: "verify", challenge: c.body.challenge, code: at(setup, 1) })).status).toBe(403);
  });

  it("does not let a password alone add an authenticator once a colleague finished setup", async () => {
    const who = await fixture("admin");
    const late = await sdk.createSessionToken(who.openId);
    const pending = await post(late, who.begin);
    await enrol(who);
    expect(await post(late, { step: "verify", challenge: pending.body.challenge, code: at(pending.body.setup, 0) }))
      .toMatchObject({ status: 409, body: { code: "ALREADY_SET_UP" } });
    expect(await database.select().from(staffAuthenticators).where(eq(staffAuthenticators.userId, who.id))).toHaveLength(1);
  });

  it("supports one named authenticator per person and records which one signed in", async () => {
    const who = await fixture("committee");
    const first = await enrol(who, "Dr One");
    // Adding needs a verified session and a fresh code.
    expect((await post(await sdk.createSessionToken(who.openId), { step: "add", name: "Intruder", code: at(first.setup, 0) })).status).toBe(403);
    expect((await post(first.cookie, { step: "add", name: "Dr Two", code: "000000" })).status).toBe(403);
    const added = await post(first.cookie, { step: "add", name: "Dr Two", code: at(first.setup, 0) });
    expect(added.body.setup).toMatch(/^[A-Z2-7]{32}$/);
    expect(await post(first.cookie, { step: "confirm", challenge: added.body.challenge, code: at(added.body.setup, -1) }))
      .toMatchObject({ status: 200, body: { ok: true, signedOut: false } });
    await listen();
    const colleague = await sdk.createSessionToken(who.openId);
    const attempt = await post(colleague, who.begin);
    const signedIn = await post(colleague, { step: "verify", challenge: attempt.body.challenge, code: at(added.body.setup, 0) });
    expect(signedIn.status).toBe(200);
    const events = await database.select().from(auditLog).where(eq(auditLog.userId, who.id));
    expect(events.map(e => [e.action, JSON.parse(e.details!).authenticator])).toEqual([
      ["staff_totp_enrolled", "Dr One"], ["staff_totp_enrolled", "Dr Two"], ["staff_totp_verified", "Dr Two"]]);

    // Removing a colleague's authenticator signs out that colleague and nobody else.
    await rewind(who.id);
    const rows = await database.select().from(staffAuthenticators).where(eq(staffAuthenticators.userId, who.id));
    const two = rows.find(r => r.name === "Dr Two")!, one = rows.find(r => r.name === "Dr One")!;
    expect((await post(first.cookie, { step: "remove", id: two.id, code: "000000" })).status).toBe(403);
    expect(await post(first.cookie, { step: "remove", id: two.id, code: at(first.setup, 0) })).toMatchObject({ status: 200, body: { signedOut: false } });
    expect(await sdk.verifySession(parseCookie(signedIn.cookie!)[COOKIE_NAME])).toBeNull();
    expect(await sdk.verifySession(first.cookie)).not.toBeNull();
    // The last one stays, or a password alone could set up the next.
    await rewind(who.id);
    expect(await post(first.cookie, { step: "remove", id: one.id, code: at(first.setup, 0) }))
      .toMatchObject({ status: 409, body: { code: "LAST_ONE" } });
  });

  it("keeps an authenticator set up before the upgrade working, without a new setup", async () => {
    const who = await fixture("admin");
    const secret = new Secret({ size: 20 }).base32;
    await database.insert(nativeStaffTotp).values({ userId: who.id, encryptedSecret: encryptSeed(secret, factorBinding(who.id, who.openId)), verifiedAt: new Date(), lastCounter: 7 });
    const migration = readFileSync(new URL("../drizzle/0036_staff_access.sql", import.meta.url), "utf8").split("--> statement-breakpoint").at(-1)!;
    await database.execute(sql.raw(migration.replace(/^\s*--.*$/gm, "")));
    const { body } = await post(who.token, who.begin);
    expect(body.setup).toBeNull();
    expect((await post(who.token, { step: "verify", challenge: body.challenge, code: at(secret, 0) })).status).toBe(200);
  });
});
