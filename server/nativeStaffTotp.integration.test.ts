import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { eq, inArray, sql } from "drizzle-orm";
import { parse as parseCookie } from "cookie";
import express from "express";
import { TOTP } from "otpauth";
import { accountAuthState } from "../drizzle/authSchema";
import { auditLog, committeeMembers, users } from "../drizzle/schema";
import { nativeStaffTotp } from "../drizzle/staffTotpSchema";
import { COOKIE_NAME } from "../shared/const";
import { createLocalUser, getDb } from "./db";
import { registerNativeStaffTotp } from "./_core/nativeStaffTotp";
import { hashPassword } from "./_core/passwords";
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
  beforeEach(async () => {
    const app = express();
    app.use(express.json());
    registerNativeStaffTotp(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test listener unavailable");
    url = `http://127.0.0.1:${address.port}/api/auth/staff-totp`;
  });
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
      expect(body).toEqual({ ok: false });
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
    expect(await database.select().from(nativeStaffTotp).where(eq(nativeStaffTotp.userId, id))).toHaveLength(0);
  });

  it("binds enrollment to the initiating session, encrypts the seed, consumes a code once and replaces the old cookie", async () => {
    const { token, begin, openId, id } = await fixture("committee");
    expect((await post(token, { ...begin, openId: "local:another-session" })).status).toBe(403);
    expect((await post(token, { ...begin, password: "incorrect" })).status).toBe(403);
    const { body: enrollment } = await post(token, begin);
    expect(enrollment.qr).toMatch(/^data:image\/png;base64,/);
    expect(enrollment.setup).toMatch(/^[A-Z2-7]{32}$/);
    const [stored] = await database.select().from(nativeStaffTotp).where(eq(nativeStaffTotp.userId, id));
    expect(stored.encryptedSecret).not.toContain(enrollment.setup);
    expect(stored.challengeHash).not.toBe(enrollment.challenge);
    expect(stored.verifiedAt).toBeNull();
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
    expect(session!.exp * 1000).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    expect(await sdk.verifySession(token)).toBeNull();
    const { body: subsequent } = await post(other, begin);
    expect(subsequent).toEqual({ setup: null, qr: null, challenge: expect.any(String) });
    expect((await post(other, { ...verification, challenge: subsequent.challenge })).status).toBe(403);
    const events = await database.select().from(auditLog).where(eq(auditLog.userId, id));
    expect(events).toMatchObject([{ action: "staff_totp_enrolled", actorRole: "committee", details: null }]);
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
    await database.update(nativeStaffTotp).set({ challengeUntil: new Date(Date.now() - 1000) }).where(eq(nativeStaffTotp.userId, id));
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
    for (let i = 0; i < 6; i++) {
      const failure = await post(token, { step: "verify", challenge: "0".repeat(64), code: "000000" });
      expect(failure.status).toBe(i === 5 ? 429 : 403);
    }
  });
});
