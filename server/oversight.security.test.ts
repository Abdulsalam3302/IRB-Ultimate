import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { advisorySubmissions } from "../drizzle/advisorySchema";
import type { TrpcContext } from "./_core/context";
import {
  analyticsEvents,
  applications,
  auditLog,
  committeeMembers,
  users,
} from "../drizzle/schema";

const owner = "fixture:oversight-owner";
process.env.OWNER_OPEN_ID = owner;
let router: typeof import("./routers").appRouter;
let db: typeof import("./db");
let oversight: typeof import("./services/oversight");
let ownerStatistics: typeof import("./services/ownerStatistics").ownerStatistics;
beforeAll(async () => {
  ({ appRouter: router } = await import("./routers"));
  db = await import("./db");
  oversight = await import("./services/oversight");
  ({ ownerStatistics } = await import("./services/ownerStatistics"));
});
afterEach(() => vi.restoreAllMocks());
const authenticated = (openId: string, headers = {}) =>
  router.createCaller({
    user: { role: "admin", authLevel: "aal2", id: 183, openId },
    req: { headers },
    res: {},
  } as TrpcContext);

describe("owner oversight", () => {
  it("blocks other administrators across reporting, export, audit and safety administration", async () => {
    const caller = authenticated("fixture:other");
    const denied = { code: "FORBIDDEN" };
    await expect(
      caller.admin.auditPage({ role: "senior" })
    ).rejects.toMatchObject(denied);
    await expect(
      caller.admin.auditLog({ applicationId: 1 })
    ).rejects.toMatchObject(denied);
    await expect(caller.admin.periodAnalytics()).rejects.toMatchObject(denied);
    await expect(caller.reports.statistics()).rejects.toMatchObject(denied);
    expect(Object.keys(router._def.procedures)).not.toContain("publicStats.getStats");
    for(const user of [null, { role: "user", id: 8, openId: "fixture:nonowner" }]) {
      await expect(router.createCaller({ user, req: {headers:{}}, res:{} } as TrpcContext)
        .reports.statistics()).rejects.toMatchObject(denied);
    }
    await expect(
      caller.reports.performance({ period: "monthly" })
    ).rejects.toMatchObject(denied);
    await expect(
      caller.reports.download({ type: "applications" })
    ).rejects.toMatchObject(denied);
    await expect(caller.reports.intake({ days: 30 })).rejects.toMatchObject(
      denied
    );
    await expect(caller.adverseEvents.all()).rejects.toMatchObject(denied);
    await expect(
      caller.adverseEvents.adminUpdate({ id: 1, status: "closed" })
    ).rejects.toMatchObject(denied);
    await expect(caller.amendments.all()).rejects.toMatchObject(denied);
    await expect(
      caller.amendments.adminDecide({ id: 1, decision: "approved" })
    ).rejects.toMatchObject(denied);
  });

  it("allows applicants to follow their own safety records while denying another administrator", async () => {
    const caller = authenticated("fixture:other");
    vi.spyOn(db, "getApplicationById")
      .mockResolvedValueOnce({ applicantId: 184 } as never)
      .mockResolvedValueOnce({ applicantId: 183 } as never);
    const get = vi
      .spyOn(db, "getAdverseEventsByApplication")
      .mockResolvedValue([]);
    await expect(
      caller.adverseEvents.byApplication({ applicationId: 7 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.adverseEvents.byApplication({ applicationId: 8 })
    ).resolves.toEqual([]);
    expect(get).toHaveBeenCalledExactlyOnceWith(8);
  });

  it("discards private paths, identifiers, DNT, GPC and bots at server ingest", async () => {
    const insert = vi
      .spyOn(db, "ingestAnalyticsEvent")
      .mockResolvedValue({ ok: true });
    const event = {
      sessionId: randomUUID(),
      path: "/resources?token=private",
      eventType: "pageview" as const,
      dwellMs: 1234,
    };
    for (const headers of [
      { dnt: "1" },
      { "sec-gpc": "1" },
      { "user-agent": "ExampleBot" },
    ]) {
      await authenticated(owner, headers).analytics.ingest(event);
    }
    const caller = authenticated(owner);
    await caller.analytics.ingest({ ...event, eventType: "heartbeat" });
    for (const path of [
      "/verify",
      "/application/3",
      "/admin",
      "/reset-password?token=private",
      "/arbitrary",
    ]) {
      await caller.analytics.ingest({ ...event, path });
    }
    await caller.analytics.ingest(event);
    expect(insert).toHaveBeenCalledTimes(1);
    const [record] = insert.mock.calls[0];
    expect(record).toMatchObject({ path: "/resources", dwellMs: 0 });
    expect(record).not.toHaveProperty("userId");
    expect(record).not.toHaveProperty("ipHash");
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  "isolated audit and conversion integration",
  () => {
    it("counts exact hour boundaries only for independent, verifiable decisions", async () => {
      const database = (await db.getDb())!;
      const snapshot = new Date("1995-05-04T12:00:00Z");
      const ago = (seconds: number) => new Date(snapshot.getTime() - seconds * 1000);
      const [account] = await database.insert(users).values({ openId: randomUUID() });
      const applicantId = account.insertId;
      const signer = applicantId + 1000000;
      const signed = {
        applicantId, humanDecisionByUserId: signer,
        humanDecisionAt: ago(10), status: "rejected" as const,
      };
      try {
        await database.insert(applications).values([
          { ...signed, status: "approved", irbNumber: `IRB-${randomUUID()}`, approvedAt: ago(10), submittedAt: ago(3609) },
          { ...signed, submittedAt: ago(3610) },
          { ...signed, submittedAt: ago(86410) },
          { ...signed, submittedAt: ago(86411) },
          { ...signed, submittedAt: ago(90), humanDecisionByUserId: applicantId },
          { ...signed, submittedAt: ago(90), status: "approved", approvedAt: ago(10) },
          { ...signed, submittedAt: ago(90), humanDecisionAt: ago(-1) },
          { ...signed, submittedAt: ago(5) },
          ...[2699,2700,3599,3600].map(t => ({applicantId, status: "under_review" as const, submittedAt: ago(t)})),
        ]);
        expect((await ownerStatistics(snapshot)).timing).toMatchObject({
          total: 4, underHour: 1, within24h: 3, approachingHour: 2, pastHour: 1,
        });
      } finally {
        await database.delete(applications).where(eq(applications.applicantId, applicantId));
        await database.delete(users).where(eq(users.id, applicantId));
      }
    });

    it("keeps revised advisory requests separate from formal submissions across Riyadh month boundaries", async () => {
      const database=(await db.getDb())!;
      const snapshot=new Date("2001-04-01T00:00:00Z");
      const [account]=await database.insert(users).values({openId:randomUUID()});
      const applicantId=account.insertId;
      try {
        const [draft]=await database.insert(applications).values({applicantId});
        const version={
          applicantId, applicationId:draft.insertId, revision:"b".repeat(64),
          allowAiScreening:true, attention:"[]", swarm:"Private finding",
        };
        await database.insert(advisorySubmissions).values([
          {...version,reference:randomUUID().slice(0,30),status:"superseded",createdAt:new Date("2001-03-31T20:59:59Z")},
          {...version,reference:randomUUID().slice(0,30),status:"attention",createdAt:new Date("2001-03-31T21:00:00Z")},
          {...version,reference:randomUUID().slice(0,30),status:"completed",feedback:"Private reply",createdAt:snapshot}
        ]);
        const stats=await ownerStatistics(snapshot);
        expect(stats.advisory).toEqual({applications:1,versions:2,processing:0,feedback:0,attention:1});
        expect(stats.months.at(-2)).toMatchObject({month:"2001-03",requests:1});
        expect(stats.months.at(-1)).toMatchObject({month:"2001-04",requests:1});
        expect(stats.formal).toMatchObject({applications:0,decided:0,approved:0,averageHours:null});
        expect(JSON.stringify(stats)).not.toContain("Private finding");
        // A formal case belongs to the month of submission in Riyadh. Drafts
        // and cases submitted at the exclusive end of the window stay out.
        await database.insert(applications).values([
          {applicantId, status:"pending_admin", submittedAt:new Date("2001-03-31T20:59:59Z")},
          {applicantId, status:"pending_admin", submittedAt:new Date("2001-03-31T21:00:00Z")},
          {applicantId, status:"pending_admin", submittedAt:snapshot},
        ]);
        const formal=await ownerStatistics(snapshot);
        expect(formal.months).toHaveLength(12);
        expect(formal.formal).toMatchObject({applications:2,pending:2});
        expect(formal.months.at(-2)).toEqual({month:"2001-03",applications:1,requests:1,approved:0});
        expect(formal.months.at(-1)).toEqual({month:"2001-04",applications:1,requests:1,approved:0});
      } finally {
        await database.delete(applications).where(eq(applications.applicantId, applicantId));
        await database.delete(users).where(eq(users.id, applicantId));
      }
    });

    it("preserves prior role and legacy/system separation when membership changes", async () => {
      const database = (await db.getDb())!;
      const [account] = await database
        .insert(users)
        .values({ openId: randomUUID() });
      const userId = account.insertId;
      const caller = authenticated(owner);
      try {
        await database
          .insert(auditLog)
          .values({ userId, action: "historical" });
        await db.addAuditLog({ userId, action: "before" });
        // Never expose a test appointment to a concurrent assignment suite.
        await database.transaction(async tx => {
          await tx.insert(committeeMembers).values({
            userId,
            appointedAt: new Date(),
            qualificationReference: "Verified synthetic appointment",
          });
          const record = (action: string) =>
            tx
              .insert(auditLog)
              .values({ userId, action, actorRole: db.auditActorRole(userId) });
          await record("appointed");
          await tx
            .update(committeeMembers)
            .set({ isSenior: true })
            .where(eq(committeeMembers.userId, userId));
          await record("upgraded");
          await tx
            .update(users)
            .set({ role: "admin" })
            .where(eq(users.id, userId));
          await record("administrator");
          await tx
            .delete(committeeMembers)
            .where(eq(committeeMembers.userId, userId));
          await tx
            .update(users)
            .set({ role: "user" })
            .where(eq(users.id, userId));
        });
        for (const [role, action] of [
          ["user", "before"],
          ["committee", "appointed"],
          ["senior", "upgraded"],
          ["admin", "administrator"],
          ["unattributed", "historical"],
        ] as const) {
          const { entries } = await caller.admin.auditPage({ role, userId });
          expect(entries.map(row => row.action)).toEqual([action]);
        }
        await database
          .insert(auditLog)
          .values(
            Array.from({ length: 50 }, () => ({ userId, action: "bulk" }))
          );
        const first = await caller.admin.auditPage({ userId });
        expect(first.entries).toHaveLength(50);
        await db.addAuditLog({ userId, action: "concurrent" });
        const next = await caller.admin.auditPage({
          userId,
          before: first.next!,
        });
        expect(next.entries).toHaveLength(5);
        expect(next.next).toBeNull();
      } finally {
        await database.delete(auditLog).where(eq(auditLog.userId, userId));
        await database
          .delete(committeeMembers)
          .where(eq(committeeMembers.userId, userId));
        await database.delete(users).where(eq(users.id, userId));
      }
    });

    it("counts distinct visits separately from submission conversion and omits private pages", async () => {
      const database = (await db.getDb())!;
      // An isolated historical window avoids CI fixture traffic from other suites.
      const asOf = new Date("2004-05-22T12:00:00Z");
      const createdAt = new Date("2004-05-20T12:00:00Z");
      const sessionId = randomUUID();
      const [account] = await database
        .insert(users)
        .values({ openId: randomUUID() });
      const applicantId = account.insertId;
      try {
        expect((await oversight.intakeMetrics(7, asOf)).conversion).toBeNull();
        await database.insert(analyticsEvents).values(
          ["/", "/resources", "/verify", "/admin"].map(path => ({
            sessionId,
            createdAt,
            path,
            eventType: "pageview" as const,
          }))
        );
        await database.insert(applications).values([
          {
            applicantId,
            createdAt,
            submittedAt: createdAt,
            submissionCount: 3,
            intakeChannel: "chatbot",
          },
          { applicantId, createdAt, intakeChannel: "traditional" },
          {
            applicantId,
            createdAt: new Date("2004-03-01T12:00:00Z"),
            submittedAt: createdAt,
          },
        ]);
        const result = await oversight.intakeMetrics(7, asOf);
        expect(result).toMatchObject({
          visits: 1,
          views: 2,
          starts: 2,
          submitted: 1,
          conversion: 0.5,
        });
        expect(result.channels).toContainEqual({
          channel: "chatbot",
          starts: 1,
          submitted: 1,
        });
        const cohort = await authenticated(owner).reports.performance({
          period: "monthly",
          year: 2004,
          month: 5,
        });
        expect(cohort).toMatchObject({
          totalApplications: 2,
          approved: 0,
          approvalRate: null,
          avgProcessingDays: null,
        });
        const signedAt = new Date("2004-05-21T12:00:00Z");
        const signed = {
          applicantId,
          createdAt,
          submittedAt: createdAt,
          humanDecisionByUserId: applicantId + 1000000,
          humanDecisionAt: signedAt,
        };
        await database.insert(applications).values([
          {
            ...signed,
            status: "approved",
            approvedAt: signedAt,
            irbNumber: `IRB-${randomUUID()}`,
          },
          { ...signed, status: "permanently_rejected" },
          {
            ...signed,
            status: "approved",
            approvedAt: signedAt,
            irbNumber: `IRB-${randomUUID()}`,
            humanDecisionByUserId: applicantId,
          },
          { ...signed, status: "rejected", humanDecisionByUserId: null },
          {
            ...signed,
            status: "approved",
            approvedAt: signedAt,
            irbNumber: null,
          },
        ]);
        const report = await authenticated(owner).reports.performance({
          period: "monthly",
          year: 2004,
          month: 5,
        });
        expect(report).toMatchObject({
          totalApplications: 7,
          approved: 1,
          rejected: 1,
          approvalRate: 50,
          avgProcessingDays: 1,
        });
        await expect(
          authenticated(owner).admin.periodAnalytics({ granularity: "month" })
        ).resolves.toBeInstanceOf(Array);
        const dashboard = await authenticated(owner).admin.operations();
        expect(dashboard.queue.length).toBeLessThanOrEqual(8);
        expect(dashboard.supervision).toMatchObject({visits: expect.any(Number), mailIssues:expect.any(Number)});
        expect((await authenticated("fixture:other").admin.operations()).supervision).toBeNull();
        const totals = await authenticated(owner).admin.stats();
        expect(totals.unverifiedDecisions).toBeGreaterThanOrEqual(3);
        const stats = await authenticated(owner).reports.statistics();
        expect(stats.formal.applications).toBeLessThanOrEqual(totals.total);
        expect(stats.formal.approved).toBeLessThanOrEqual(totals.approved);
        expect(stats.formal.approved).toBeGreaterThanOrEqual(1);
        expect(stats.months).toHaveLength(12);
        const historical = await ownerStatistics(new Date("2004-06-01T00:00:00Z"));
        expect(historical.formal).toMatchObject({applications:7,approved:1,decided:2,averageHours:24});
        expect(historical.months.at(-2)).toMatchObject({month:"2004-05",applications:7,approved:1});
        expect(dashboard.pendingAdmin).toEqual(expect.any(Number));
      } finally {
        await database
          .delete(analyticsEvents)
          .where(eq(analyticsEvents.sessionId, sessionId));
        await database
          .delete(applications)
          .where(eq(applications.applicantId, applicantId));
        await database.delete(users).where(eq(users.id, applicantId));
      }
    });
  }
);
