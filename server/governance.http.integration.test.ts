import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { createTRPCClient, httpLink } from "@trpc/client";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { eq, inArray } from "drizzle-orm";
import express from "express";
import { TOTP } from "otpauth";
import superjson from "superjson";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  applications,
  applicationVersions,
  auditLog,
  committeeMembers,
  notifications,
  reviewAssignments,
  users,
} from "../drizzle/schema";
import { accountAuthState, emailVerifications } from "../drizzle/authSchema";
import { directory } from "../drizzle/governanceSchema";
import type { AppRouter } from "./routers";

// Run separately from the parallel suite so the synthetic appointment cannot
// enter an unrelated workflow's least-loaded reviewer search. No external mail.
describe.skipIf(process.env.IRB_VERIFY_HTTP_ROLES !== "1")(
  "authenticated committee lifecycle over HTTP",
  () => {
    const password = randomUUID();
    const owner = {
      openId: "local:" + randomUUID(),
      email: randomUUID() + "@example.invalid",
    };
    const reviewer = {
      openId: "local:" + randomUUID(),
      email: randomUUID() + "@example.invalid",
    };
    const accounts: number[] = [];
    const cases: number[] = [];
    let db: NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
    let server: Server;
    let url: string;

    async function post(path: string, payload: object, cookie = "") {
      const result = await fetch(url + "/api/auth/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify(payload),
      });
      expect(result.status).toBe(200);
      const session = result.headers.get("set-cookie");
      if (session) {
        expect(session).toContain("HttpOnly");
        expect(session).toContain("Secure");
      }
      return {
        data: await result.json(),
        cookie: session?.split(";")[0] || "",
      };
    }
    function client(cookie: string) {
      return createTRPCClient<AppRouter>({
        links: [
          httpLink({
            url: url + "/api/trpc",
            transformer: superjson,
            headers: () => ({ cookie }),
          }),
        ],
      });
    }

    beforeAll(async () => {
      const database = new URL(process.env.DATABASE_URL || "");
      if (
        database.hostname !== "127.0.0.1" ||
        !database.pathname.endsWith("_test")
      )
        throw new Error("Isolated loopback test database required");
      database.searchParams.set("ssl", "false");
      vi.stubEnv("DATABASE_URL", database.href);
      vi.stubEnv("ALLOW_LOCAL_TEST_DB", "1");
      vi.stubEnv("OWNER_OPEN_ID", owner.openId);
      vi.stubEnv(
        "STAFF_TOTP_ENCRYPTION_KEY",
        randomBytes(32).toString("base64")
      );
      vi.stubEnv("STAFF_MFA_REQUIRED", "true");
      vi.stubEnv("IRB_ISSUANCE_ENABLED", "false");
      vi.stubEnv("IRB_INTAKE_MODE", "preparation");
      vi.stubEnv("NODE_ENV", "production");
      const { getDb } = await import("./db");
      const { hashPassword } = await import("./_core/passwords");
      const { registerNativeStaffTotp } =
        await import("./_core/nativeStaffTotp");
      const { registerNativeAuthRoutes } = await import("./_core/nativeAuth");
      const { createContext } = await import("./_core/context");
      const { appRouter } = await import("./routers");
      db = (await getDb())!;
      const passwordHash = await hashPassword(password);
      for (const identity of [owner, reviewer, {openId:"local:"+randomUUID(),email:randomUUID()+"@example.invalid"}]) {
        const [record] = await db.insert(users).values({
          ...identity,
          role: identity === owner ? "admin" : "user",
          name: "Synthetic HTTP account",
          passwordHash,
          loginMethod: "password",
        });
        accounts.push(record.insertId);
        await db.insert(emailVerifications).values({
          userId: record.insertId,
          verifiedAt: new Date(),
          verifiedEmailHash: createHash("sha256").update("verified-email:" + identity.email).digest("hex"),
        });
      }
      // Seed two existing cases. Leave intake paused and test recommendations only.
      for (let n = 0; n < 2; n++) {
        const [record] = await db.insert(applications).values({
          applicantId: accounts[2],
          status: "under_review",
          submittedAt: new Date(),
          researchTitle: "Synthetic exercise " + n,
          irbCategory: "full_board",
        });
        cases.push(record.insertId);
        await db.insert(applicationVersions).values({
          applicationId: record.insertId,
          version: 1,
          snapshot: "{}",
          status: "under_review",
        });
      }
      const app = express();
      app.use(express.json());
      registerNativeAuthRoutes(app);
      registerNativeStaffTotp(app);
      app.use(
        "/api/trpc",
        createExpressMiddleware({ router: appRouter, createContext })
      );
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing local HTTP listener");
      url = "http://127.0.0.1:" + address.port;
    }, 20000);

    afterAll(async () => {
      if (server)
        await new Promise<void>(resolve => server.close(() => resolve()));
      if (cases.length) {
        await db
          .delete(reviewAssignments)
          .where(inArray(reviewAssignments.applicationId, cases));
        await db
          .delete(applicationVersions)
          .where(inArray(applicationVersions.applicationId, cases));
        await db.delete(applications).where(inArray(applications.id, cases));
      }
      if (accounts.length) {
        await db
          .delete(notifications)
          .where(inArray(notifications.userId, accounts));
        await db.delete(auditLog).where(inArray(auditLog.userId, accounts));
        await db
          .delete(accountAuthState)
          .where(inArray(accountAuthState.userId, accounts));
        await db.delete(directory).where(inArray(directory.userId, accounts));
        await db
          .delete(committeeMembers)
          .where(inArray(committeeMembers.userId, accounts));
        await db.delete(users).where(inArray(users.id, accounts));
      }
      if (db) await (await import("./db")).closeDatabase();
      vi.unstubAllEnvs();
    });

    it("uses password sessions, enforces staff MFA and withdraws an existing session's permissions immediately", async () => {
      const [ownerLogin, candidateLogin] = await Promise.all(
        [owner, reviewer].map(({ email }) => post("login", { email, password }))
      );
      const admin = client(ownerLogin.cookie);
      const candidate = client(candidateLogin.cookie);
      expect(await admin.auth.me.query()).toMatchObject({
        isOwner: true,
        staffMfaRequired: false,
        role: "admin",
      });
      expect(await candidate.auth.me.query()).toMatchObject({
        isOwner: false,
        staffMfaRequired: true,
        role: "user",
      });
      const forbidden = { data: { code: "FORBIDDEN" } };
      const appointment = {
        userId: accounts[1],
        qualificationReference: "Synthetic appointment log 298",
        isSenior: false,
      };
      await expect(
        candidate.admin.addCommitteeMember.mutate(appointment)
      ).rejects.toMatchObject(forbidden);
      const { id } = await admin.admin.addCommitteeMember.mutate({
        ...appointment,
        expectedSeat: null,
      });
      expect(await candidate.governance.profile.query()).toMatchObject({
        level: "committee",
      });
      await expect(
        candidate.review.myPendingReviews.query()
      ).rejects.toMatchObject(forbidden);
      const enrollment = await post(
        "staff-totp",
        { step: "begin", openId: reviewer.openId, password },
        candidateLogin.cookie
      );
      const verified = await post(
        "staff-totp",
        {
          step: "verify",
          challenge: enrollment.data.challenge,
          code: TOTP.generate({ secret: enrollment.data.setup }),
        },
        candidateLogin.cookie
      );
      const staff = client(verified.cookie);
      expect(await candidate.auth.me.query()).toBeNull();
      expect(await staff.auth.me.query()).toMatchObject({ authLevel: "aal2" });
      await admin.admin.addCommitteeMember.mutate({
        ...appointment,
        isSenior: true,
        expectedSeat: { id, isSenior: false },
      });
      expect(await staff.governance.profile.query()).toMatchObject({
        level: "senior",
      });
      await expect(staff.governance.pending.query()).resolves.toEqual([]);
      await admin.admin.addCommitteeMember.mutate({
        ...appointment,
        expectedSeat: { id, isSenior: true },
      });
      await expect(staff.governance.pending.query()).rejects.toMatchObject(
        forbidden
      );
      for (const applicationId of cases) {
        await admin.admin.manualAssign.mutate({
          round: 1,
          applicationId,
          committeeMemberId: id,
        });
      }
      const reviews = await staff.review.myPendingReviews.query();
      expect(reviews).toHaveLength(2);
      // Issuance is off here, so exercise the member vote with a rejection.
      const vote = async (applicationId: number) => {
        const card = await staff.decide.card.query({ applicationId });
        if (!card.open) throw new Error("Not open");
        return {
          applicationId,
          round: card.round,
          revision: card.revision,
          decision: "rejected" as const,
          reason: "Synthetic independent vote for testing only.",
        };
      };
      const next = await vote(reviews[1].applicationId);
      expect(
        await staff.decide.act.mutate(await vote(reviews[0].applicationId))
      ).toEqual({ final: false, votes: 1, needed: 2 });
      await admin.admin.removeCommitteeMember.mutate({
        id,
        expectedSenior: false,
      });
      expect(await staff.governance.profile.query()).toMatchObject({
        level: "user",
        appointed: false,
      });
      // Losing the seat ends staff access on this device at once.
      await expect(staff.review.myPendingReviews.query()).rejects.toMatchObject(forbidden);
      await expect(
        staff.decide.act.mutate(next)
      ).rejects.toMatchObject(forbidden);
      await expect(
        staff.application.getById.query({ id: reviews[1].applicationId })
      ).rejects.toMatchObject(forbidden);
      const records = await db
        .select()
        .from(applications)
        .where(inArray(applications.id, cases));
      for (const record of records)
        expect(record).toMatchObject({
          irbNumber: null,
          humanDecisionAt: null,
          certificateUrl: null,
        });
      const results = await db
        .select()
        .from(reviewAssignments)
        .where(eq(reviewAssignments.committeeMemberId, id));
      expect(results.map(r => r.status).sort()).toEqual([
        "expired",
        "rejected",
      ]);
    }, 20000);

    it("lets only the owner revoke legacy admin access and invalidates the old session", async () => {
      const { hashPassword } = await import("./_core/passwords");
      const { assignDirectoryNumbers } = await import("./services/governance");
      const email = randomUUID() + "@example.invalid";
      const [created] = await db.insert(users).values({
        openId: "local:" + randomUUID(),
        email,
        loginMethod: "password",
        passwordHash: await hashPassword(password),
        role: "admin",
      });
      const userId = created.insertId;
      accounts.push(userId);
      await assignDirectoryNumbers(userId);
      const [entry] = await db
        .select()
        .from(directory)
        .where(eq(directory.userId, userId));
      const [seat] = await db
        .insert(committeeMembers)
        .values({ userId, isSenior: true, isActive: true });
      await db
        .insert(reviewAssignments)
        .values({
          applicationId: cases[0],
          committeeMemberId: seat.insertId,
          status: "pending",
          expiresAt: new Date(Date.now() + 60000),
        });
      const admin = client(
        (await post("login", { email: owner.email, password })).cookie
      );
      const legacy = client((await post("login", { email, password })).cookie);
      expect(await legacy.auth.me.query()).toMatchObject({
        role: "admin",
        isOwner: false,
      });
      const payload = {
        userId,
        memberNumber: entry.memberNumber,
        confirm: `REVOKE-${entry.memberNumber}`,
      };
      const forbidden = { data: { code: "FORBIDDEN" } };
      await expect(
        legacy.admin.revokeAdministrator.mutate(payload)
      ).rejects.toMatchObject(forbidden);
      await expect(
        admin.admin.revokeAdministrator.mutate({
          userId: accounts[0],
          memberNumber: 1,
          confirm: "REVOKE-1",
        })
      ).rejects.toMatchObject(forbidden);
      await expect(
        admin.admin.revokeAdministrator.mutate({
          ...payload,
          confirm: "invalid",
        })
      ).rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
      await expect(
        admin.admin.revokeAdministrator.mutate({
          ...payload,
          memberNumber: 1,
          confirm: "REVOKE-1",
        })
      ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
      await expect(
        admin.admin.revokeAdministrator.mutate(payload)
      ).resolves.toEqual({ success: true });
      await expect(
        admin.admin.revokeAdministrator.mutate(payload)
      ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
      expect(await legacy.auth.me.query()).toBeNull();
      const fresh = client((await post("login", { email, password })).cookie);
      expect(await fresh.auth.me.query()).toMatchObject({
        id: userId,
        role: "user",
      });
      await expect(fresh.admin.allUsers.query()).rejects.toMatchObject(
        forbidden
      );
      const [inactive] = await db
        .select()
        .from(committeeMembers)
        .where(eq(committeeMembers.id, seat.insertId));
      expect(inactive.isActive).toBe(false);
      const [expired] = await db
        .select()
        .from(reviewAssignments)
        .where(eq(reviewAssignments.committeeMemberId, seat.insertId));
      expect(expired.status).toBe("expired");
      const logs = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.userId, accounts[0]));
      expect(
        logs.filter(log => log.action === "administrator_revoked")
      ).toHaveLength(1);
    }, 20000);
  }
);
