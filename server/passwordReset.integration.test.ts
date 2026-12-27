import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { passwordResetTokens } from "../drizzle/authSchema";
import { emailOutbox, users } from "../drizzle/schema";
import * as db from "./db";
import { completePasswordReset, registerPasswordResetRoutes, resetTokenHash } from "./_core/passwordReset";
import { verifyPassword } from "./_core/passwords";
import { sdk } from "./_core/sdk";
import { COOKIE_NAME } from "../shared/const";

const run = describe.skipIf(!process.env.DATABASE_URL);
const newPassword = "Synthetic-new-password-2026";
run("single-use password recovery and session invalidation", () => {
  let userId: number;
  let openId: string;
  beforeAll(async () => {
    openId = `reset-test:${randomBytes(8).toString("hex")}`;
    const user = await db.createLocalUser({
      openId,
      name: "Recovery fixture",
      email: `${openId.replace(":", "-")}@example.test`,
      passwordHash: "existing-synthetic-hash",
    });
    userId = user!.id;
  });
  afterAll(async () => {
    const database = await db.getDb();
    if (database && userId)
      await database.delete(users).where(eq(users.id, userId));
  });
  async function token(expiresAt = new Date(Date.now() + 60000)) {
    const value = randomBytes(32).toString("hex");
    await (await db.getDb())!
      .insert(passwordResetTokens)
      .values({ tokenHash: resetTokenHash(value), userId, expiresAt });
    return value;
  }
  it("rejects expired/invalid tokens and short passwords without modifying credentials", async () => {
    expect(
      await completePasswordReset(
        await token(new Date(Date.now() - 10000)),
        newPassword
      )
    ).toBe(false);
    expect(await completePasswordReset(await token(), "short")).toBe(false);
    expect(await completePasswordReset("unknown", newPassword)).toBe(false);
    expect(
      (await db.getLocalUserByEmail(
        `${openId.replace(":", "-")}@example.test`
      ))!.passwordHash
    ).toBe("existing-synthetic-hash");
  });
  it("allows only one concurrent redemption and revokes pre-reset sessions", async () => {
    const oldSession = await sdk.createSessionToken(openId);
    const value = await token();
    const result = await Promise.all([
      completePasswordReset(value, newPassword),
      completePasswordReset(value, newPassword),
    ]);
    expect(result.sort()).toEqual([false, true]);
    const credential = (await db.getLocalUserByEmail(
      `${openId.replace(":", "-")}@example.test`
    ))!;
    expect(await verifyPassword(newPassword, credential.passwordHash)).toBe(
      true
    );
    expect(credential.authVersion).toBe(1);
    await expect(
      sdk.authenticateRequest({
        headers: { cookie: `${COOKIE_NAME}=${oldSession}` },
      } as any)
    ).rejects.toThrow();
    const freshSession = await sdk.createSessionToken(openId, {
      authVersion: credential.authVersion,
    });
    expect(
      (
        await sdk.authenticateRequest({
          headers: { cookie: `${COOKIE_NAME}=${freshSession}` },
        } as any)
      ).id
    ).toBe(userId);
    expect(await completePasswordReset(value, newPassword)).toBe(false);
    expect(
      await (await db.getDb())!
        .select()
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.userId, userId))
    ).toHaveLength(0);
  });
  it("a stranger's repeated requests neither cancel a valid link nor use up the owner's requests", async () => {
    vi.stubEnv("MAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", "synthetic");
    vi.stubEnv("MAIL_FROM", "committee@irb-sa.org");
    vi.stubEnv("PUBLIC_APP_URL", "https://irb.example.test");
    vi.stubEnv("MAIL_ENCRYPTION_KEY", "34".repeat(32));
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    registerPasswordResetRoutes(app);
    const server = app.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/forgot-password`;
      const ask = (ip: string) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
        body: JSON.stringify({ email: `${openId.replace(":", "-")}@example.test` }) }).then(r => r.json());
      const database = (await db.getDb())!;
      const links = () => database.select().from(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
      const mine = await token();
      for (let i = 0; i < 9; i++) expect(await ask(`203.0.113.${i % 3}`)).toEqual({ ok: true });
      expect((await links()).some(link => link.tokenHash === resetTokenHash(mine))).toBe(true);
      expect(await links()).toHaveLength(2);
      // Half an hour later the stranger's links are gone and the owner can still ask.
      await database.update(passwordResetTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passwordResetTokens.userId, userId));
      await ask("198.51.100.20");
      expect(await links()).toHaveLength(1);
      // Pestered all day: one link at a time, but never none.
      for (let i = 0; i < 8; i++) {
        await database.update(passwordResetTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passwordResetTokens.userId, userId));
        await ask(`198.51.100.${30 + i}`);
        await ask(`198.51.100.${50 + i}`);
        expect((await links()).length).toBeGreaterThanOrEqual(1);
      }
      expect(await links()).toHaveLength(1);
      expect((await links())[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 2 * 3_600_000);
      const own = await token();
      expect(await completePasswordReset(own, newPassword)).toBe(true);
      expect(await links()).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await (await db.getDb())!.delete(emailOutbox).where(eq(emailOutbox.userId, userId));
    }
  });
  it("rejects a login session bound to credentials verified before the reset", async () => {
    const staleCredentialSession = await sdk.createSessionToken(openId, {
      authVersion: 0,
    });
    await expect(
      sdk.authenticateRequest({
        headers: { cookie: `${COOKIE_NAME}=${staleCredentialSession}` },
      } as any)
    ).rejects.toThrow();
  });
});
