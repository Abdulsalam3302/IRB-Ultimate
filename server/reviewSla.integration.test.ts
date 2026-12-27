import { workClaims } from "../drizzle/workSchema";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as database from "./db";
import { applications, auditLog, committeeMembers, notifications, reviewAssignments, users } from "../drizzle/schema";
import { institutions } from "../drizzle/institutionSchema";
const mocks = vi.hoisted(() => ({ mail: vi.fn() }));
vi.mock("./emailService", () => ({ queueReviewEmail: mocks.mail }));
import { expireLapsedReviews, notifyScreeningEscalation, runReviewSlaSweep } from "./services/reviewSla";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated = url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname.endsWith("_test");
let db: NonNullable<Awaited<ReturnType<typeof database.getDb>>>;
const userIds: number[] = [], appIds: number[] = [], memberIds: number[] = [], homes: number[] = [];
const HOUR = 3600_000;
// Sweeps are scoped to this suite's applications: suites share one database.
const sweep = (ids: number[]) => runReviewSlaSweep(new Date(), ids);

async function user(role: "user" | "admin" = "user") {
  const id = (await db.insert(users).values({ openId: `sla-${randomUUID()}`, loginMethod: "test", role, email: `${randomUUID()}@example.test` }))[0].insertId;
  userIds.push(id); return id;
}
async function reviewer(institutionId: number | null = null) {
  const userId = await user();
  const id = (await db.insert(committeeMembers).values({ userId, institutionId, isActive: true, appointedAt: new Date(), qualificationReference: "Synthetic appointment reference" }))[0].insertId;
  memberIds.push(id); return { userId, id };
}
async function application(applicantId: number, submittedHoursAgo: number, values: Partial<typeof applications.$inferInsert> = {}) {
  const id = (await db.insert(applications).values({ applicantId, status: "under_review", irbCategory: "expedited", researchTitle: "Synthetic SLA study", submittedAt: new Date(Date.now() - submittedHoursAgo * HOUR), ...values }))[0].insertId;
  appIds.push(id); return id;
}
const assign = (applicationId: number, committeeMemberId: number, hoursLeft: number) =>
  db.insert(reviewAssignments).values({ applicationId, committeeMemberId, assignedBy: "admin", status: "pending", assignedAt: new Date(Date.now() - (24 - hoursLeft) * HOUR), expiresAt: new Date(Date.now() + hoursLeft * HOUR) });
const noticesFor = (applicationId: number, userId: number) => db.select().from(notifications).where(and(eq(notifications.applicationId, applicationId), eq(notifications.userId, userId)));

describe.skipIf(!isolated)("24-hour review service standard with isolated SQL", () => {
  beforeAll(async () => { db = (await database.getDb())!; });
  beforeEach(() => { vi.resetAllMocks(); mocks.mail.mockResolvedValue({ id: null, status: "disabled" }); });
  afterAll(async () => {
    if (appIds.length) {
      await db.delete(workClaims).where(inArray(workClaims.applicationId, appIds));
      await db.delete(auditLog).where(inArray(auditLog.applicationId, appIds));
      await db.delete(notifications).where(inArray(notifications.applicationId, appIds));
      await db.delete(reviewAssignments).where(inArray(reviewAssignments.applicationId, appIds));
      await db.delete(applications).where(inArray(applications.id, appIds));
    }
    await db.delete(auditLog).where(eq(auditLog.action, "review_sla_reassign"));
    if (memberIds.length) await db.delete(committeeMembers).where(inArray(committeeMembers.id, memberIds));
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
    if (homes.length) await db.delete(institutions).where(inArray(institutions.id, homes));
    await database.closeDatabase();
  });

  it("retires a lapsed assignment without assigning anyone else, and tells administrators once", async () => {
    const applicant = await user(), admin = await user("admin"), lapsed = await reviewer();
    await reviewer();
    const app = await application(applicant, 30), second = await application(applicant, 31);
    await assign(app, lapsed.id, -1);
    expect(await sweep([app, second])).toMatchObject({ expired: 1, escalations: 2 });
    const rows = await db.select().from(reviewAssignments).where(eq(reviewAssignments.applicationId, app));
    expect(rows.map(row => row.status)).toEqual(["expired"]);
    expect((await noticesFor(app, admin)).map(row => row.title)).toEqual([expect.stringContaining("24-hour review target missed")]);
    expect(await noticesFor(app, applicant)).toHaveLength(0);
    // One email for both applications.
    expect(mocks.mail.mock.calls.filter(([id]) => id === admin)).toEqual([[admin, { tone: "overdue", urgent: false, applications: expect.arrayContaining([{ id: app, round: 1 }, { id: second, round: 1 }]) }]]);
    expect(await sweep([app, second])).toMatchObject({ expired: 0, escalations: 0 });
    expect(await noticesFor(app, admin)).toHaveLength(1);
    expect(mocks.mail.mock.calls.filter(([id]) => id === admin)).toHaveLength(1);
  });

  it("counts lapsed assignments once when sweeps run concurrently", async () => {
    const member = await reviewer(), app = await application(await user(), 2);
    await assign(app, member.id, -1);
    const counts = await Promise.all([1, 2, 3, 4].map(() => expireLapsedReviews(null, [app])));
    expect(counts.reduce((sum, count) => sum + count)).toBe(1);
  });

  it("skips holds, decisions and applications inside the 24 hours", async () => {
    const applicant = await user(), admin = await user("admin");
    const held = await application(applicant, 30), decided = await application(applicant, 30, { status: "approved", humanDecisionAt: new Date() }), recent = await application(applicant, 23);
    await db.insert(workClaims).values({ applicationId: held, state: "held", userId: admin, round: 1, token: randomUUID() });
    expect(await sweep([held, decided, recent])).toMatchObject({ escalations: 0 });
    expect(mocks.mail).not.toHaveBeenCalled();
  });

  it("reminds an assigned reviewer of the same committee once when time is short", async () => {
    const home = (await db.insert(institutions).values({ name: "Synthetic College", kind: "university", contactRole: "Dean", contactEmail: "office@example.test", requestedByUserId: 1, status: "active" }))[0].insertId;
    homes.push(home);
    const own = await reviewer(home), away = await reviewer();
    const app = await application(await user(), 20, { institutionId: home });
    await assign(app, own.id, 4); await assign(app, away.id, 4);
    await sweep([app]); await sweep([app]);
    expect((await noticesFor(app, own.userId)).filter(row => row.type === "review_reminder")).toHaveLength(1);
    expect(await noticesFor(app, away.userId)).toHaveLength(0);
    expect(mocks.mail.mock.calls).toEqual([[own.userId, { applications: [{ id: app, round: 1 }], tone: "reminder", urgent: false }]]);
    await db.update(institutions).set({ status: "suspended" }).where(eq(institutions.id, home));
    await db.delete(notifications).where(eq(notifications.applicationId, app));
    expect(await sweep([app])).toMatchObject({ reminders: 0 });
  });

  it("escalates resubmissions that still carry an earlier decision timestamp, but not to a listed investigator", async () => {
    const applicant = await user(), admin = await user("admin"), investigator = await user("admin");
    const [{ email }] = await db.select({ email: users.email }).from(users).where(eq(users.id, investigator));
    const app = await application(applicant, 30, { humanDecisionAt: new Date(Date.now() - 40 * HOUR), piEmail: email });
    expect((await sweep([app])).escalations).toBe(1);
    expect(await noticesFor(app, admin)).toHaveLength(1);
    expect(await noticesFor(app, investigator)).toHaveLength(0);
  });

  it("tells administrators about screening findings once per version, never the applicant, and without another email", async () => {
    const applicant = await user("admin"), admin = await user("admin");
    const app = await application(applicant, 0);
    await notifyScreeningEscalation(app, 1);
    await notifyScreeningEscalation(app, 1);
    await notifyScreeningEscalation(app, 2);
    const titles = (await noticesFor(app, admin)).map(row => row.title);
    expect(titles).toHaveLength(2);
    expect(titles.every(title => title.startsWith("Screening flagged items"))).toBe(true);
    expect(await noticesFor(app, applicant)).toHaveLength(0);
    expect(mocks.mail).not.toHaveBeenCalled();
  });
});
