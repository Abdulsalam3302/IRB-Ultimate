import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray } from "drizzle-orm";
import { parse as parseCookie } from "cookie";
import express, { type Request } from "express";
import { decodeJwt } from "jose";
const owner = vi.hoisted(() => {
  // The app's own switch for a loopback database without TLS under production policy.
  if (process.env.DATABASE_URL) {
    process.env.DATABASE_URL += "?ssl-mode=disabled";
    process.env.ALLOW_LOCAL_TEST_DB = "1";
  }
  return { openId: "" };
});
vi.mock("./_core/env", async original => {
  const { randomUUID } = await import("node:crypto");
  owner.openId = `local:${randomUUID()}`;
  const { ENV } = await original<typeof import("./_core/env")>();
  // Production policy, so two-factor sign-in is really enforced here.
  return { ENV: { ...ENV, isProduction: true, ownerOpenId: owner.openId } };
});
import { accountAuthState, passwordResetTokens } from "../drizzle/authSchema";
import { directory } from "../drizzle/governanceSchema";
import { institutions } from "../drizzle/institutionSchema";
import { auditLog, committeeMembers, emailOutbox, notifications, users } from "../drizzle/schema";
import { staffAuthenticators, staffSessions } from "../drizzle/staffTotpSchema";
import { COOKIE_NAME } from "../shared/const";
import type { TrpcContext } from "./_core/context";
import { completePasswordReset, resetTokenHash } from "./_core/passwordReset";
import { hashPassword } from "./_core/passwords";
import { sdk } from "./_core/sdk";
import { callerOf, registerSecurity } from "./_core/security";
import { classifyCaller, openSession, renewStaffSession } from "./_core/staffSessions";
import { createLocalUser, eraseUserAccount, getDb } from "./db";
import { appRouter } from "./routers";
import { revokeAdministrator } from "./services/governance";

const DAY = 86_400_000;
describe.skipIf(!process.env.DATABASE_URL)("staff stay signed in until access is cut", () => {
  let database: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  let passwordHash: string, server: Server, base: string;
  const ids: number[] = [], homes: number[] = [];

  beforeAll(async () => {
    vi.stubEnv("STAFF_MFA_REQUIRED", "true");
    database = (await getDb())!;
    passwordHash = await hashPassword("Synthetic-password-2026");
    const app = express();
    registerSecurity(app, { classify: classifyCaller });
    app.use("/api", renewStaffSession);
    app.use("/api", (req, res) => { res.json(callerOf(req)); });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await database.delete(auditLog).where(inArray(auditLog.userId, ids));
    await database.delete(notifications).where(inArray(notifications.userId, ids));
    await database.delete(emailOutbox).where(inArray(emailOutbox.userId, ids));
    await database.delete(committeeMembers).where(inArray(committeeMembers.userId, ids));
    await database.delete(accountAuthState).where(inArray(accountAuthState.userId, ids));
    await database.delete(directory).where(inArray(directory.userId, ids));
    await database.delete(users).where(inArray(users.id, ids));
    if (homes.length) await database.delete(institutions).where(inArray(institutions.id, homes));
  });

  type Kind = "owner" | "admin" | "member" | "applicant";
  async function account(kind: Kind, institutionId?: number) {
    const openId = kind === "owner" ? owner.openId : `local:${randomUUID()}`;
    const user = (await createLocalUser({ openId, name: `Synthetic ${kind}`, email: `${randomUUID()}@example.test`, passwordHash }))!;
    ids.push(user.id);
    if (kind === "owner" || kind === "admin") await database.update(users).set({ role: "admin" }).where(eq(users.id, user.id));
    if (kind === "member") await database.insert(committeeMembers).values({ userId: user.id, isActive: true, institutionId,
      qualificationReference: "Synthetic appointment", appointedAt: new Date(), totalAssignments: 999999 });
    return { id: user.id, openId, email: user.email!, role: kind === "owner" || kind === "admin" ? "admin" as const : "user" as const };
  }
  type Account = Awaited<ReturnType<typeof account>>;
  const authenticator = async (who: Account, name = "Phone", mailboxTrusted = true) =>
    (await database.insert(staffAuthenticators).values({ userId: who.id, name, encryptedSecret: "synthetic", mailboxTrusted }))[0].insertId;
  const signIn = async (who: Account, authLevel: "aal1" | "aal2" = "aal2", authenticatorId?: number) =>
    (await openSession({ user: who, name: "Synthetic", authVersion: 0, authLevel, authenticatorId })).token;
  const request = (token: string) => ({ headers: { cookie: `${COOKIE_NAME}=${token}` }, protocol: "https" }) as Request;
  const whoami = (token: string) => sdk.authenticateRequest(request(token)).catch(() => null);
  async function api(token: string) {
    const user = await whoami(token);
    return appRouter.createCaller({ user, req: request(token), res: { clearCookie: vi.fn() } } as unknown as TrpcContext);
  }
  async function visit(token: string) {
    const res = await fetch(`${base}/api/trpc/auth.me`, { headers: { cookie: `${COOKIE_NAME}=${token}` } });
    const cookie = res.headers.get("set-cookie");
    return { caller: await res.json(), renewed: cookie ? parseCookie(cookie)[COOKIE_NAME]! : null, cookie };
  }

  it("has no end date for staff and leaves the applicant lifetime alone", async () => {
    const [member, applicant] = [await account("member"), await account("applicant")];
    const staffToken = await signIn(member);
    const passwordOnly = await signIn(member, "aal1");
    const applicantToken = await signIn(applicant, "aal1");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 300 * DAY });
    expect(await whoami(staffToken)).toMatchObject({ id: member.id, authLevel: "aal2" });
    expect(await whoami(passwordOnly)).toBeNull();
    expect(await whoami(applicantToken)).toBeNull();
    vi.setSystemTime(Date.now() - 287 * DAY);
    expect(await whoami(applicantToken)).toMatchObject({ id: applicant.id });
  });

  it("rolls forward with use, and ending it ends every copy of the cookie", async () => {
    const member = await account("member");
    const token = await signIn(member);
    expect((await visit(token)).renewed).toBeNull();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * DAY });
    const { renewed, cookie } = await visit(token);
    expect(cookie).toMatch(/Max-Age=34560000.*HttpOnly.*Secure.*SameSite=Lax/);
    expect(decodeJwt(renewed!)).toMatchObject({ jti: decodeJwt(token).jti, authLevel: "aal2" });
    expect(decodeJwt(renewed!).exp!).toBeGreaterThan(decodeJwt(token).exp!);
    const elsewhere = await signIn(member);
    await (await api(renewed!)).auth.logout();
    expect(await whoami(renewed!)).toBeNull();
    expect(await whoami(token)).toBeNull();
    // Request counting may remember the caller for ten seconds. Access never does.
    vi.setSystemTime(Date.now() + 11_000);
    expect((await visit(token)).caller).toEqual({ kind: "anonymous" });
    expect(await whoami(elsewhere)).not.toBeNull();
  });

  it("the holder can sign out everywhere", async () => {
    const member = await account("member");
    const tokens = [await signIn(member), await signIn(member), await signIn(member, "aal1")];
    await (await api(tokens[0])).access.signOutEverywhere();
    for (const token of tokens) expect(await whoami(token)).toBeNull();
    expect(await database.select().from(staffSessions).where(eq(staffSessions.userId, member.id))).toHaveLength(0);
  });

  it("an administrator can sign out any other staff account, except the owner", async () => {
    const [boss, admin, colleague, member, applicant] = [await account("owner"), await account("admin"), await account("admin"), await account("member"), await account("applicant")];
    const [bossToken, adminToken, colleagueToken, memberToken] = [await signIn(boss, "aal1"), await signIn(admin), await signIn(colleague), await signIn(member)];
    const access = (await api(adminToken)).access;
    for (const target of [member, colleague]) await access.signOutAccount({ userId: target.id });
    expect(await whoami(memberToken)).toBeNull();
    expect(await whoami(colleagueToken)).toBeNull();
    for (const target of [boss, admin, applicant]) await expect(access.signOutAccount({ userId: target.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await whoami(bossToken)).not.toBeNull();
    const outsider = (await api(await signIn(member))).access; // signed under the old version, so refused
    await expect(outsider.signOutAccount({ userId: admin.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const passwordOnly = await openSession({ user: admin, name: "x", authVersion: 0, authLevel: "aal1" });
    await expect((await api(passwordOnly.token)).access.signOutAccount({ userId: member.id })).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Owner: two-factor sign-in is optional until it is set up, then required.
    expect(await (await api(bossToken)).auth.me()).toMatchObject({ isOwner: true, staffMfaRequired: false });
    await (await api(bossToken)).admin.stats();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 200 * DAY });
    expect(await whoami(bossToken)).toMatchObject({ authLevel: "aal1" });
    vi.useRealTimers();
    const phone = await authenticator(boss);
    expect(await (await api(bossToken)).auth.me()).toMatchObject({ isOwner: true, staffMfaRequired: true });
    await expect((await api(bossToken)).admin.stats()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await (await api(await signIn(boss, "aal2", phone))).admin.stats();

    // Two-factor reset: administrators for members, the owner for administrators, nobody for the owner.
    for (const target of [member, colleague, boss]) if (target !== boss) await authenticator(target);
    const fresh = async (who: Account) => (await api((await openSession({ user: who, name: "x", authVersion: 0, authLevel: "aal2" })).token)).access;
    await (await fresh(admin)).resetAuthenticators({ userId: member.id, reason: "Lost phone, identity confirmed" });
    await expect((await fresh(admin)).resetAuthenticators({ userId: colleague.id, reason: "Lost phone" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect((await fresh(admin)).resetAuthenticators({ userId: boss.id, reason: "Lost phone" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await (await fresh(boss)).resetAuthenticators({ userId: colleague.id, reason: "Lost phone, identity confirmed" });
    expect(await database.select().from(staffAuthenticators).where(inArray(staffAuthenticators.userId, [member.id, colleague.id]))).toHaveLength(0);
    const [event] = await database.select().from(auditLog).where(and(eq(auditLog.userId, admin.id), eq(auditLog.action, "staff_totp_reset")));
    expect(JSON.parse(event.details!)).toMatchObject({ targetUserId: member.id, reason: "Lost phone, identity confirmed", authenticators: [{ name: "Phone" }] });
    expect(await database.select().from(notifications).where(eq(notifications.userId, member.id))).toHaveLength(1);
  });

  it("tells the person by email when their two-factor sign-in is reset", async () => {
    vi.stubEnv("MAIL_PROVIDER", "resend"); vi.stubEnv("RESEND_API_KEY", "synthetic"); vi.stubEnv("MAIL_ENCRYPTION_KEY", "34".repeat(32));
    const [admin, member] = [await account("admin"), await account("member")];
    await authenticator(member);
    const session = await signIn(member);
    await (await api(await signIn(admin))).access.resetAuthenticators({ userId: member.id, reason: "Lost phone" });
    vi.stubEnv("MAIL_PROVIDER", "disabled");
    expect(await whoami(session)).toBeNull();
    expect(await database.select().from(emailOutbox).where(eq(emailOutbox.userId, member.id))).toMatchObject([{ kind: "administrative", category: "transactional" }]);
  });

  it("removing a seat, or suspending the institution, cuts staff access at once", async () => {
    const [{ insertId }] = await database.insert(institutions).values({ name: "Synthetic", kind: "university", contactRole: "Chair",
      contactEmail: "chair@example.test", requestedByUserId: 1, status: "active" });
    homes.push(insertId);
    const [removed, suspended, admin] = [await account("member"), await account("member", insertId), await account("admin")];
    const [removedToken, suspendedToken] = [await signIn(removed), await signIn(suspended)];
    for (const token of [removedToken, suspendedToken]) await (await api(token)).review.myAllReviews();
    const [seat] = await database.select().from(committeeMembers).where(eq(committeeMembers.userId, removed.id));
    await (await api(await signIn(admin))).admin.removeCommitteeMember({ id: seat.id });
    await database.update(institutions).set({ status: "suspended" }).where(eq(institutions.id, insertId));
    for (const token of [removedToken, suspendedToken]) {
      expect(await whoami(token)).toMatchObject({ authLevel: "aal1" });
      await expect((await api(token)).review.myAllReviews()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    // What is left is an ordinary account with the ordinary lifetime.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 15 * DAY });
    expect((await visit(removedToken)).renewed).toBeNull();
    expect(await whoami(removedToken)).toBeNull();
  });

  it("losing the administrator role or deleting the account ends every session", async () => {
    const [ownerRow] = await database.select().from(users).where(eq(users.openId, owner.openId));
    const boss = ownerRow ?? await account("owner");
    const [admin, member] = [await account("admin"), await account("member")];
    const [adminToken, memberToken] = [await signIn(admin), await signIn(member)];
    const [{ memberNumber }] = await database.select().from(directory).where(eq(directory.userId, admin.id));
    await revokeAdministrator(boss.id, { userId: admin.id, memberNumber, confirm: `REVOKE-${memberNumber}` });
    await eraseUserAccount(member.id);
    expect(await whoami(adminToken)).toBeNull();
    expect(await whoami(memberToken)).toBeNull();
    expect(await database.select().from(staffSessions).where(eq(staffSessions.userId, member.id))).toHaveLength(0);
  });

  it("a password reset ends every session and frees the mailbox owner from a stranger's authenticator only", async () => {
    const [impersonated, staff] = [await account("member"), await account("member")];
    const strangerApp = await authenticator(impersonated, "Stranger", false);
    await authenticator(staff, "Own phone", true);
    const sessions = [await signIn(impersonated, "aal2", strangerApp), await signIn(staff)];
    for (const who of [impersonated, staff]) {
      const token = randomBytes(32).toString("hex");
      await database.insert(passwordResetTokens).values({ tokenHash: resetTokenHash(token), userId: who.id, expiresAt: new Date(Date.now() + 60_000) });
      expect(await completePasswordReset(token, "Synthetic-new-password")).toBe(true);
    }
    for (const token of sessions) expect(await whoami(token)).toBeNull();
    const names = async (who: Account) => (await database.select().from(staffAuthenticators).where(eq(staffAuthenticators.userId, who.id))).map(a => a.name);
    expect(await names(impersonated)).toEqual([]);
    // A stolen mailbox alone never removes two-factor sign-in.
    expect(await names(staff)).toEqual(["Own phone"]);
    expect(await database.select().from(auditLog).where(and(eq(auditLog.userId, impersonated.id), eq(auditLog.action, "staff_totp_cleared_by_recovery")))).toHaveLength(1);
    const asked = await openSession({ user: staff, name: "x", authVersion: 1, authLevel: "aal1" });
    await (await api(asked.token)).access.requestReset();
    const [admin] = ids.length ? await database.select().from(notifications).where(eq(notifications.title, "Two-factor reset requested | طلب إعادة ضبط الدخول بخطوتين")) : [];
    expect(admin.message).toContain(staff.email);
  });

  it("classifies callers by a live session, never by the presence of a cookie", async () => {
    const [member, applicant] = [await account("member"), await account("applicant")];
    const [memberToken, applicantToken] = [await signIn(member), await signIn(applicant, "aal1")];
    expect((await visit(memberToken)).caller).toEqual({ kind: "staff", id: member.id });
    expect((await visit(applicantToken)).caller).toEqual({ kind: "user", id: applicant.id });
    for (const forged of ["x", `${memberToken.slice(0, -4)}AAAA`, "a.b.c"]) expect((await visit(forged)).caller).toEqual({ kind: "anonymous" });
    const signedOut = await signIn(member);
    await sdk.revokeRequestSession(request(signedOut));
    expect((await visit(signedOut)).caller).toEqual({ kind: "anonymous" });
  });

  it("shows authenticator names only after a full sign-in", async () => {
    const member = await account("member");
    const phone = await authenticator(member, "Dr One");
    await signIn(member, "aal2", phone);
    expect(await (await api(await signIn(member, "aal1"))).access.mine()).toMatchObject({ enrolled: true, authenticators: [] });
    expect(await (await api(await signIn(member))).access.mine()).toMatchObject({ staff: true, native: true, devices: 2,
      authenticators: [{ name: "Dr One", devices: 1 }] });
  });
});
