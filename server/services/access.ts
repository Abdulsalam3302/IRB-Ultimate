import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { COOKIE_NAME } from "../../shared/const";
import { auditLog, notifications, users } from "../../drizzle/schema";
import { staffAuthenticators, staffSessions } from "../../drizzle/staffTotpSchema";
import { auditActorRole, getDb, type DatabaseTransaction as Tx } from "../db";
import { getSessionCookieOptions } from "../_core/cookies";
import { isPlatformOwner } from "../_core/ownerAuthority";
import { consumeRateLimit } from "../_core/requestLimits";
import { endAllSessions, isStaffAccount } from "../_core/sessions";
import { clearAuthenticators, sendSecurityNotice } from "../_core/staffFactors";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { humanAccount } from "./workControl";

const target = z.object({ userId: z.number().int().positive() }).strict();
const refused = () => new TRPCError({ code: "FORBIDDEN", message: "You cannot do this for this account." });

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db;
}

async function counts(userId: number, tx?: Tx) {
  const db = tx ?? await database();
  const authenticators = await db.select({
    id: staffAuthenticators.id, name: staffAuthenticators.name, createdAt: staffAuthenticators.createdAt, lastUsedAt: staffAuthenticators.lastUsedAt,
    devices: sql<number>`(SELECT COUNT(*) FROM staff_sessions s WHERE s.authenticatorId = staff_authenticators.id)`.mapWith(Number),
  }).from(staffAuthenticators).where(eq(staffAuthenticators.userId, userId)).orderBy(asc(staffAuthenticators.id));
  const [{ devices }] = await db.select({ devices: sql<number>`COUNT(*)`.mapWith(Number) }).from(staffSessions)
    .where(eq(staffSessions.userId, userId));
  return { authenticators, devices };
}

/** Lock both accounts in one fixed order, then check who may act on whom. */
async function lockPair(tx: Tx, actorId: number, userId: number) {
  const rows = await tx.select().from(users).where(and(humanAccount, sql`${users.id} IN (${actorId}, ${userId})`))
    .orderBy(asc(users.id)).for("update");
  const actor = rows.find(row => row.id === actorId);
  const account = rows.find(row => row.id === userId);
  // The owner account answers only to the owner.
  if (actor?.role !== "admin" || !account || actorId === userId || isPlatformOwner(account)) throw refused();
  return { actor, account };
}

/** Sign-in safety for staff accounts: authenticators and signed-in devices. */
export const accessRouter = router({
  mine: protectedProcedure.query(async ({ ctx }) => {
    const { authenticators, devices } = await counts(ctx.user.id);
    const staff = await isStaffAccount(ctx.user.id);
    return {
      staff, devices, enrolled: authenticators.length > 0,
      native: ctx.user.openId.startsWith("local:") && ctx.user.loginMethod === "password",
      // A password alone does not reveal who else uses a shared account.
      authenticators: ctx.user.authLevel === "aal2" ? authenticators : [],
    };
  }),

  signOutEverywhere: protectedProcedure.mutation(async ({ ctx }) => {
    const db = await database();
    await db.transaction(async tx => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, ctx.user.id)).for("update");
      await endAllSessions(tx, ctx.user.id);
      await tx.insert(auditLog).values({ userId: ctx.user.id, actorRole: auditActorRole(ctx.user.id), action: "signed_out_everywhere" });
    });
    ctx.res.clearCookie(COOKIE_NAME, getSessionCookieOptions(ctx.req));
    return { success: true as const };
  }),

  /** Someone lost their phone, or finds an authenticator that is not theirs. */
  requestReset: protectedProcedure.mutation(async ({ ctx }) => {
    if (!await isStaffAccount(ctx.user.id)) throw refused();
    if (isPlatformOwner(ctx.user)) throw refused();
    const allowed = await consumeRateLimit("factor-reset-request", String(ctx.user.id), 3, 86_400_000);
    if (!allowed.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Your request was already sent." });
    const db = await database();
    await db.transaction(async tx => {
      const admins = await tx.select({ id: users.id, role: users.role, openId: users.openId }).from(users)
        .where(and(humanAccount, eq(users.role, "admin"), ne(users.id, ctx.user.id)));
      // Only the owner can reset an administrator.
      const recipients = ctx.user.role === "admin" ? admins.filter(isPlatformOwner) : admins;
      if (recipients.length) await tx.insert(notifications).values(recipients.map(({ id }) => ({
        userId: id, type: "general" as const,
        title: "Two-factor reset requested | طلب إعادة ضبط الدخول بخطوتين",
        message: `${(ctx.user.name ?? "").slice(0, 100)} · ${(ctx.user.email ?? "").slice(0, 200)} · Confirm who is asking, then open Privileged members and reset. تأكد من هوية صاحب الطلب ثم افتح الأعضاء ذوي الصلاحيات وأعد الضبط.`,
      })));
      await tx.insert(auditLog).values({ userId: ctx.user.id, actorRole: auditActorRole(ctx.user.id), action: "staff_totp_reset_requested" });
    });
    return { success: true as const };
  }),

  /** What an administrator sees before resetting or signing out an account. */
  account: adminProcedure.input(target).query(async ({ ctx, input }) => {
    const db = await database();
    const [account] = await db.select({ role: users.role, openId: users.openId }).from(users).where(and(eq(users.id, input.userId), humanAccount));
    if (!account) throw new TRPCError({ code: "NOT_FOUND" });
    const { authenticators, devices } = await counts(input.userId);
    const other = input.userId !== ctx.user.id && !isPlatformOwner(account);
    return { devices, authenticators: authenticators.map(a => a.name), canSignOut: other,
      canReset: other && authenticators.length > 0 && (account.role !== "admin" || isPlatformOwner(ctx.user)) };
  }),

  signOutAccount: adminProcedure.input(target).mutation(async ({ ctx, input }) => {
    const db = await database();
    await db.transaction(async tx => {
      await lockPair(tx, ctx.user.id, input.userId);
      if (!await isStaffAccount(input.userId, tx)) throw refused();
      await endAllSessions(tx, input.userId);
      await tx.insert(auditLog).values({ userId: ctx.user.id, actorRole: "admin", action: "staff_signed_out_by_admin",
        details: JSON.stringify({ targetUserId: input.userId }) });
    });
    return { success: true as const };
  }),

  resetAuthenticators: adminProcedure.input(target.extend({ reason: z.string().trim().min(5).max(500) })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const removed = await db.transaction(async tx => {
      const { actor, account } = await lockPair(tx, ctx.user.id, input.userId);
      if (account.role === "admin" && !isPlatformOwner(actor)) throw refused();
      const authenticators = await clearAuthenticators(tx, input.userId);
      if (!authenticators.length) throw new TRPCError({ code: "CONFLICT", message: "This account has no authenticator to reset." });
      await endAllSessions(tx, input.userId);
      await tx.insert(auditLog).values({ userId: ctx.user.id, actorRole: "admin", action: "staff_totp_reset",
        details: JSON.stringify({ targetUserId: input.userId, authenticators, reason: input.reason }) });
      await tx.insert(notifications).values({ userId: input.userId, type: "general",
        title: "Two-factor sign-in was reset | أُعيد ضبط الدخول بخطوتين",
        message: "An administrator reset your authenticator. Set it up again when you open the staff tools. أعاد أحد المسؤولين ضبط تطبيق المصادقة. أعد إعداده عند فتح أدوات اللجنة." });
      return authenticators.length;
    });
    await sendSecurityNotice(input.userId, "reset", randomBytes(8).toString("hex"));
    return { success: true as const, removed };
  }),
});
