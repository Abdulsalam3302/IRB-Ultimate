import { randomUUID } from "node:crypto";
import { asc, eq, inArray, like } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { directory } from "../drizzle/governanceSchema";
import {
  applications,
  auditLog,
  committeeMembers,
  notifications,
  reviewAssignments,
  users,
} from "../drizzle/schema";
import { workClaims } from "../drizzle/workSchema";
import type { TrpcContext } from "./_core/context";

const owner = "fixture:member-stats";
process.env.OWNER_OPEN_ID = owner;
let router: typeof import("./services/memberStatistics").memberStatisticsRouter;

beforeAll(async () => {
  ({ memberStatisticsRouter: router } =
    await import("./services/memberStatistics"));
});
const caller = (role: "admin" | "user" | null, openId = "fixture:secondary") =>
  router.createCaller({
    user: role && { role, id: 14, openId, authLevel: "aal2" },
    req: { headers: {} },
    res: {},
  } as TrpcContext);

describe("privileged member statistics", () => {
  it("blocks anonymous, applicant and non-administrator callers", async () => {
    for (const role of [null, "user"] as const) {
      await expect(caller(role).directory({})).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(caller(role).activity({ userId: 12 })).rejects.toMatchObject(
        { code: "FORBIDDEN" }
      );
    }
    await expect(
      caller("admin").directory({ before: 0 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("admin").activity({ userId: -1 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it.skipIf(!process.env.DATABASE_URL)(
    "alerts 210 eligible members and handles simultaneous claims without duplicate work",
    async () => {
      const db = (await (await import("./db")).getDb())!;
      const prefix = randomUUID();
      const accounts = Array.from({ length: 210 }, (_, i) => ({
        name: prefix + i,
        openId: prefix + "-" + i,
        role: i < 200 ? ("user" as const) : ("admin" as const),
      }));
      const pattern = like(users.openId, prefix + "-%");
      let ids: number[] = [];
      try {
        await db.insert(users).values(accounts);
        ids = (
          await db
            .select({ id: users.id })
            .from(users)
            .where(pattern)
            .orderBy(asc(users.id))
        ).map(row => row.id);
        await db.insert(committeeMembers).values(
          ids.map((userId, i) => ({
            userId,
            appointedAt: new Date(),
            qualificationReference: "Synthetic appointment",
            isSenior: i >= 100,
          }))
        );
        const seen = new Set<number>();
        let before: number | undefined;
        const counts = { committee: 0, senior: 0, admin: 0 };
        const admin = caller("admin");
        do {
          const rows = await admin.directory({ search: prefix, before });
          for (const row of rows.entries) {
            expect(seen.has(row.id)).toBe(false);
            seen.add(row.id);
            counts[row.role]++;
          }
          before = rows.next ?? undefined;
        } while (before);
        expect(seen.size).toBe(210);
        expect(counts).toEqual({ committee: 100, senior: 100, admin: 10 });

        const { notifyPool } = await import("./services/workControl");
        const { actOnWork } = await import("./services/committeeWork");
        const [applicant] = await db
          .insert(users)
          .values({ openId: prefix + "-applicant" });
        const [app] = await db.insert(applications).values({
          applicantId: applicant.insertId,
          status: "pending_admin",
          irbCategory: "full_board",
          submittedAt: new Date(),
          submissionCount: 1,
        });
        const applicationId = app.insertId;
        try {
          await db.transaction(tx =>
            notifyPool(tx, applicant.insertId, applicationId)
          );
          const alerts = await db
            .select({ userId: notifications.userId })
            .from(notifications)
            .where(eq(notifications.applicationId, applicationId));
          const recipients = alerts
            .map(row => row.userId)
            .filter(id => ids.includes(id));
          expect(recipients).toHaveLength(ids.length);
          expect(new Set(recipients)).toEqual(new Set(ids));
          expect(alerts.some(row => row.userId === applicant.insertId)).toBe(
            false
          );

          const results = await Promise.allSettled(
            ids.map((userId, i) =>
              actOnWork(userId, {
                applicationId,
                round: 1,
                action: i < 100 ? "review" : "take",
              })
            )
          );
          const conflicts = results
            .filter(r => r.status === "rejected")
            .map(r => r.reason.code);
          expect(conflicts).toEqual(Array(204).fill("CONFLICT"));
          const events = await db
            .select({ action: auditLog.action })
            .from(auditLog)
            .where(eq(auditLog.applicationId, applicationId));
          expect(events.filter(e => e.action === "work_claimed")).toHaveLength(
            1
          );
          expect(
            events.filter(e => e.action === "reviewer_claimed")
          ).toHaveLength(5);
        } finally {
          await db
            .delete(auditLog)
            .where(eq(auditLog.applicationId, applicationId));
          await db
            .delete(notifications)
            .where(eq(notifications.applicationId, applicationId));
          await db
            .delete(reviewAssignments)
            .where(eq(reviewAssignments.applicationId, applicationId));
          await db
            .delete(applications)
            .where(eq(applications.id, applicationId));
        }
      } finally {
        if (ids.length)
          await db
            .delete(committeeMembers)
            .where(inArray(committeeMembers.userId, ids));
        await db.delete(users).where(pattern);
      }
    },
    30_000
  );
  it.skipIf(!process.env.DATABASE_URL)(
    "separates live, paused and archived work without hiding a later round",
    async () => {
      const db = (await (await import("./db")).getDb())!;
      const { ownerStatistics } = await import("./services/ownerStatistics");
      const snapshot = new Date("1999-03-06T00:00:00Z");
      const before = (await ownerStatistics(snapshot)).formal;
      const [account] = await db.insert(users).values({ openId: randomUUID() });
      const applicantId = account.insertId;
      const submittedAt = new Date("1999-03-05T00:00:00Z");
      try {
        for (const [round, state] of [
          [1, "held"],
          [1, "archived"],
          [2, "held"],
          [1, "claimed"],
        ] as const) {
          const [app] = await db.insert(applications).values({
            applicantId,
            submittedAt,
            submissionCount: round,
            status: "under_review",
          });
          await db.insert(workClaims).values({
            token: randomUUID(),
            applicationId: app.insertId,
            userId: applicantId + 1,
            round: 1,
            state,
          });
        }
        await db.insert(applications).values([
          { applicantId, submittedAt, status: "resubmission_required" },
          { applicantId, submittedAt, status: "rejected" },
          { applicantId, submittedAt, status: "hidden" },
        ]);
        const now = (await ownerStatistics(snapshot)).formal;
        expect(now).toMatchObject({
          applications: before.applications + 7,
          pending: before.pending + 2,
          held: before.held + 1,
          archived: before.archived + 2,
          revisions: before.revisions + 1,
          unverifiedDecisions: before.unverifiedDecisions + 1,
          decided: before.decided,
        });
      } finally {
        await db
          .delete(applications)
          .where(eq(applications.applicantId, applicantId));
        await db.delete(users).where(eq(users.id, applicantId));
      }
    }
  );
  it.skipIf(!process.env.DATABASE_URL)(
    "counts completed work once per recorded event and keeps the full audit owner-only",
    async () => {
      const db = (await (await import("./db")).getDb())!;
      const prefix = randomUUID();
      const ids: number[] = [];
      async function account(
        name: string,
        role: "user" | "admin" = "user",
        loginMethod = "native"
      ) {
        const [record] = await db.insert(users).values({
          name: prefix + name,
          openId: randomUUID(),
          role,
          loginMethod,
          email: "sensitive@example.invalid",
        });
        ids.push(record.insertId);
        return record.insertId;
      }
      try {
        const senior = await account("Senior");
        const reviewer = await account("Reviewer");
        const admin = await account("Admin", "admin");
        const inactive = await account("Inactive");
        const digital = await account("Digital", "admin", "digital_reviewer");
        const incomplete = await account("Incomplete");
        const memberNumber = 1000000000 + senior;
        await db
          .insert(directory)
          .values({ userId: senior, memberNumber, phone: "123456789" });
        const seat = {
          appointedAt: new Date(),
          qualificationReference: "private qualification",
        };
        await db.insert(committeeMembers).values([
          { ...seat, userId: senior, isSenior: true },
          { ...seat, userId: senior },
          { ...seat, userId: reviewer },
          { ...seat, userId: admin, isSenior: true },
          { ...seat, userId: inactive, isActive: false },
          { ...seat, userId: digital },
          { ...seat, userId: incomplete, qualificationReference: " " },
        ]);
        const event = {
          userId: senior,
          applicationId: 42,
          actorRole: "senior" as const,
          details: "private details",
        };
        await db.insert(auditLog).values([
          ...Array.from({ length: 20 }, () => ({
            ...event,
            action: "work_claimed",
          })),
          { ...event, actorRole: "committee", action: "review_rejected" },
          { ...event, action: "admin_approved" },
          { ...event, action: "admin_retracted" },
          { ...event, action: "report_export_requested" },
          { ...event, actorRole: "user", action: "admin_rejected" },
          { ...event, actorRole: null, action: "review_approved" },
          {
            ...event,
            userId: reviewer,
            actorRole: "committee",
            action: "review_approved",
          },
        ]);
        const secondary = caller("admin");
        const result = await secondary.directory({ search: prefix });
        expect(result.entries).toEqual([
          {
            id: admin,
            role: "admin",
            memberNumber: null,
            name: prefix + "Admin",
            reviews: 0,
            decisions: 0,
            retractions: 0,
          },
          {
            id: reviewer,
            role: "committee",
            memberNumber: null,
            name: prefix + "Reviewer",
            reviews: 1,
            decisions: 0,
            retractions: 0,
          },
          {
            id: senior,
            role: "senior",
            memberNumber,
            name: prefix + "Senior",
            reviews: 1,
            decisions: 1,
            retractions: 1,
          },
        ]);
        expect(
          (
            await secondary.directory({
              search: "#" + memberNumber,
              role: "senior",
            })
          ).entries
        ).toEqual(result.entries.slice(-1));
        expect(
          (await secondary.directory({ search: prefix, before: reviewer }))
            .entries
        ).toEqual(result.entries.slice(-1));
        const arabicNumber = String(memberNumber).replace(
          /\d/g,
          d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]
        );
        expect(
          (await secondary.directory({ search: arabicNumber })).entries
        ).toEqual(result.entries.slice(-1));
        const log = await secondary.activity({ userId: senior });
        expect(log.entries).toHaveLength(20);
        expect(log.entries[2]).toMatchObject({
          action: "review_rejected",
          actorRole: "committee",
          applicationId: 42,
          createdAt: expect.any(Date),
        });
        expect(log.member.userId).toEqual(senior);
        expect(JSON.stringify(log)).not.toMatch(
          /private|sensitive|report_export_requested|123456789/
        );
        const second = await secondary.activity({
          userId: senior,
          before: log.next!,
        });
        expect(second.entries).toHaveLength(3);
        expect(second.next).toBeNull();
        expect(
          new Set([...log.entries, ...second.entries].map(e => e.id)).size
        ).toBe(23);
        const full = await caller("admin", owner).activity({ userId: senior });
        expect(full.entries.map(e => e.action)).toContain(
          "report_export_requested"
        );
        expect(JSON.stringify(full)).not.toContain("private details");
        await db
          .update(committeeMembers)
          .set({ isActive: false })
          .where(eq(committeeMembers.userId, senior));
        await expect(
          secondary.activity({ userId: senior })
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
      } finally {
        if (ids.length) {
          await db.delete(auditLog).where(inArray(auditLog.userId, ids));
          await db.delete(directory).where(inArray(directory.userId, ids));
          await db
            .delete(committeeMembers)
            .where(inArray(committeeMembers.userId, ids));
          await db.delete(users).where(inArray(users.id, ids));
        }
      }
    }
  );
});
