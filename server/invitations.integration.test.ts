import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("./email/transport", async actual => ({ ...(await actual<typeof import("./email/transport")>()), sendMail: mocks.send }));
import * as database from "./db";
import { applications, auditLog, committeeMembers, emailOutbox, notifications, researchAuthors, reviewAssignments, users } from "../drizzle/schema";
import { institutions, reviewInvitations } from "../drizzle/institutionSchema";
import { workClaims } from "../drizzle/workSchema";
import { mailConfig } from "./email/config";
import { decryptMail } from "./email/crypto";
import { cancelClosedReviewMail, runEmailOutboxBatch } from "./email/outbox";
import { runInvitations, startInvitationWorker } from "./services/invitations";
import { notifyAdministrators, notifyPool } from "./services/workControl";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated = url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname.endsWith("_test");
let db: NonNullable<Awaited<ReturnType<typeof database.getDb>>>;
const userIds: number[] = [], appIds: number[] = [], homes: number[] = [];
const minute = 60_000;
// The daily limit is counted over the whole ledger, so each test has its own day.
let day = Date.UTC(2026, 9, 1);
let noon: Date;
const at = (minutes: number) => { const now = new Date(noon.getTime() + minutes * minute); vi.setSystemTime(now); return now; };
/** One run of the worker, `minutes` after the application was submitted. */
const run = (minutes: number, ...ids: number[]) => runInvitations(at(minutes), ids);

async function account(values: Partial<typeof users.$inferInsert> = {}) {
  const id = (await db.insert(users).values({ openId: `invite-${randomUUID()}`, loginMethod: "test", email: `${randomUUID()}@example.test`, ...values }))[0].insertId;
  userIds.push(id); return id;
}
async function seat(institutionId: number | null, values: Partial<typeof committeeMembers.$inferInsert> = {}, person: Partial<typeof users.$inferInsert> = {}) {
  const userId = await account(person);
  await db.insert(committeeMembers).values({ userId, institutionId, appointedAt: new Date(), qualificationReference: "Synthetic appointment", ...values });
  return userId;
}
const seats = async (count: number, home: number | null, senior = false) => {
  const made: number[] = [];
  for (let i = 0; i < count; i++) made.push(await seat(home, { isSenior: senior }));
  return made;
};
async function institution(status: "active" | "suspended" = "active") {
  const id = (await db.insert(institutions).values({ name: "Synthetic University", kind: "university", contactRole: "Dean", contactEmail: "office@example.test", requestedByUserId: 1, status }))[0].insertId;
  homes.push(id); return id;
}
async function application(institutionId: number | null, minutes = 0, values: Partial<typeof applications.$inferInsert> = {}) {
  const id = (await db.insert(applications).values({ applicantId: await account(), status: "pending_admin", researchTitle: "Secret synthetic title", institutionId, submittedAt: new Date(noon.getTime() + minutes * minute), ...values }))[0].insertId;
  appIds.push(id); return id;
}
const ledger = (id: number) => db.select().from(reviewInvitations).where(eq(reviewInvitations.applicationId, id)).orderBy(asc(reviewInvitations.id));
const waveOf = async (id: number, wave: number) => (await ledger(id)).filter(row => row.wave === wave);
const notices = (id: number) => db.select().from(notifications).where(eq(notifications.applicationId, id));
const mailRows = () => db.select().from(emailOutbox).where(inArray(emailOutbox.userId, userIds)).orderBy(asc(emailOutbox.createdAt), asc(emailOutbox.userId));
const letter = (row: typeof emailOutbox.$inferSelect) => decryptMail(row.payload!, row.id, mailConfig()!) as { subject: string; text: string; html: string; review: { applications: { id: number }[]; urgent: boolean; tone: string } };
const decide = (id: number) => db.update(applications).set({ status: "approved", humanDecisionAt: new Date(), humanDecisionByUserId: 1 }).where(eq(applications.id, id));

describe.skipIf(!isolated)("fair invitations until a decision", () => {
  beforeAll(async () => { db = (await database.getDb())!; });
  beforeEach(async () => {
    vi.clearAllMocks();
    // Days repeat between runs of this suite, so the daily counters start at zero.
    await db.execute(sql`DELETE FROM request_limits`);
    mocks.send.mockImplementation(async () => ({ outcome: "accepted", providerId: `synthetic_${randomUUID()}` }));
    vi.useFakeTimers({ toFake: ["Date"] });
    day += 10 * 86400_000;
    noon = new Date(day + 9 * 3600_000); // 12:00 in Riyadh
    at(0);
    vi.stubEnv("MAIL_PROVIDER", "resend");
    vi.stubEnv("MAIL_ENCRYPTION_KEY", "34".repeat(32));
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.stubEnv("PUBLIC_APP_URL", "https://irb.example.test");
    vi.stubEnv("MAIL_DAILY_LIMIT", "500");
    vi.stubEnv("REVIEW_INVITES_PER_DAY", "300");
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (appIds.length) {
      await db.delete(auditLog).where(inArray(auditLog.applicationId, appIds));
      await db.delete(reviewAssignments).where(inArray(reviewAssignments.applicationId, appIds));
      await db.delete(researchAuthors).where(inArray(researchAuthors.applicationId, appIds));
      await db.delete(applications).where(inArray(applications.id, appIds.splice(0)));
    }
    if (userIds.length) {
      await db.delete(emailOutbox).where(inArray(emailOutbox.userId, userIds));
      await db.delete(notifications).where(inArray(notifications.userId, userIds));
      await db.delete(committeeMembers).where(inArray(committeeMembers.userId, userIds));
      await db.delete(users).where(inArray(users.id, userIds.splice(0)));
    }
    if (homes.length) await db.delete(institutions).where(inArray(institutions.id, homes.splice(0)));
  });
  afterAll(() => database.closeDatabase());

  it("starts with 10 members, 2 seniors and the administrators of the right committee only", async () => {
    const home = await institution(), other = await institution();
    const members = await seats(12, home), seniors = await seats(3, home, true);
    const admin = await account({ role: "admin" });
    const investigator = await seat(home, { isSenior: true }, { email: `PI-${day}@example.test` });
    const author = await seat(home, {}, { email: `author-${day}@example.test` });
    const adminAuthor = await account({ role: "admin", email: `boss-${day}@example.test` });
    const outsiders = [investigator, author, adminAuthor, await seat(other), await seat(null, { isSenior: true }),
      await seat(home, { isActive: false }), await seat(home, { appointedAt: null }), await seat(home, { qualificationReference: "short" }),
      await seat(home, {}, { loginMethod: "digital_reviewer" }), await seat(home, {}, { loginMethod: "deleted" })];
    const id = await application(home, 0, { piEmail: ` pi-${day}@EXAMPLE.test ` });
    const [{ applicantId }] = await db.select({ applicantId: applications.applicantId }).from(applications).where(eq(applications.id, id));
    await db.insert(committeeMembers).values({ userId: applicantId, institutionId: home, appointedAt: new Date(), qualificationReference: "Synthetic appointment", isSenior: true });
    await db.insert(researchAuthors).values([{ applicationId: id, name: "A", email: `author-${day}@example.test` }, { applicationId: id, name: "B", email: `Boss-${day}@example.test` }]);

    expect(await run(0, id)).toMatchObject({ applications: 1, invited: 13, emails: 13 });
    const rows = await ledger(id);
    const by = (name: string) => rows.filter(row => row.seat === name).map(row => row.userId);
    expect(by("member")).toHaveLength(10); expect(by("member").every(user => members.includes(user))).toBe(true);
    expect(by("senior")).toHaveLength(2); expect(by("senior").every(user => seniors.includes(user))).toBe(true);
    expect(by("admin")).toEqual([admin]);
    expect(rows.every(row => row.wave === 0 && row.attempt === 1 && row.round === 1)).toBe(true);
    for (const user of [...outsiders, applicantId]) expect(rows.some(row => row.userId === user)).toBe(false);
    const mail = letter((await mailRows())[0]);
    expect(mail.text).toContain(`https://irb.example.test/review/${id}`);
    expect(JSON.stringify([mail, await notices(id)])).not.toMatch(/Secret synthetic title|Synthetic University/);
    expect(await notices(id)).toHaveLength(13);
  });

  it("gives nothing to the staff of an institution that is not active, but tells administrators", async () => {
    const home = await institution("suspended"), admin = await account({ role: "admin" });
    await seats(2, home); await seats(1, home, true);
    const id = await application(home);
    await run(0, id);
    expect((await ledger(id)).map(row => row.userId)).toEqual([admin]);
  });

  it("invites a new group every 15 minutes until everyone had a turn, then the least invited first", async () => {
    const home = await institution(), members = await seats(23, home);
    const id = await application(home);
    await run(0, id);
    expect(await run(14, id)).toMatchObject({ invited: 0 });
    await run(15, id); await run(30, id);
    const groups = await Promise.all([0, 1, 2].map(wave => waveOf(id, wave)));
    expect(groups.map(group => group.length)).toEqual([10, 10, 3]);
    expect(new Set(groups.flat().map(row => row.userId))).toEqual(new Set(members));

    // A second application: the 13 with the older or fewer turns come first.
    const [extra] = await seats(1, home);
    const second = await application(home, 31);
    await run(31, second);
    const chosen = (await ledger(second)).map(row => row.userId);
    expect(chosen).toContain(extra);
    expect(chosen.filter(user => user !== extra).every(user => groups[0].some(row => row.userId === user))).toBe(true);
    // Now nine people have two recent turns, so the third application starts elsewhere.
    const third = await application(home, 32);
    await run(32, third);
    expect((await ledger(third)).filter(row => row.userId !== extra && chosen.includes(row.userId))).toHaveLength(0);
  });

  it("reminds at most twice, 45 minutes apart, and never someone who voted", async () => {
    const home = await institution(), [quiet, voter] = await seats(2, home);
    const id = await application(home);
    for (const minutes of [0, 15, 30, 44]) await run(minutes, id);
    expect(await ledger(id)).toHaveLength(2);
    const [{ id: seatId }] = await db.select().from(committeeMembers).where(eq(committeeMembers.userId, voter));
    await db.insert(reviewAssignments).values({ applicationId: id, committeeMemberId: seatId, status: "approved", respondedAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) });
    for (let minutes = 45; minutes <= 300; minutes += 15) await run(minutes, id);
    const rows = await ledger(id);
    expect(rows.filter(row => row.userId === voter)).toHaveLength(1);
    expect(rows.filter(row => row.userId === quiet).map(row => [row.attempt, row.wave])).toEqual([[1, 0], [2, 3], [3, 6]]);
    expect((await mailRows()).filter(row => row.userId === quiet).map(row => letter(row).review.tone)).toEqual(["invitation", "reminder", "reminder"]);
  });

  it("emails only the first wave at night and resumes at six", async () => {
    noon = new Date(day + 20 * 3600_000 + 30 * minute); // 23:30 in Riyadh
    const home = await institution(); await seats(14, home);
    const id = await application(home);
    expect(await run(0, id)).toMatchObject({ invited: 10, emails: 10 });
    expect(await run(15, id)).toMatchObject({ invited: 4, emails: 0 });
    expect((await waveOf(id, 1)).every(row => row.attempt === 0)).toBe(true);
    expect(await notices(id)).toHaveLength(14);
    for (const minutes of [30, 60, 389]) expect(await run(minutes, id)).toMatchObject({ invited: 0, emails: 0 });
    expect(await run(390, id)).toMatchObject({ invited: 4, emails: 4 }); // 06:00
    expect((await waveOf(id, 26)).every(row => row.attempt === 1)).toBe(true);
    // The unread notice from the night is not repeated.
    expect(await notices(id)).toHaveLength(14);
  });

  it("sends one email for several applications in one run", async () => {
    const home = await institution(), [person] = await seats(1, home);
    const ids = [await application(home), await application(home), await application(home)];
    expect(await run(0, ...ids)).toMatchObject({ applications: 3, invited: 3, emails: 1 });
    const mail = (await mailRows()).filter(row => row.userId === person);
    expect(mail).toHaveLength(1);
    expect(letter(mail[0]).subject).toContain("3 studies are waiting");
    expect(letter(mail[0]).text).toContain("https://irb.example.test/reviews");
    expect(letter(mail[0]).text).not.toContain("/review/");
  });

  it("keeps the daily limit, continues inside the platform and tells administrators once", async () => {
    vi.stubEnv("REVIEW_INVITES_PER_DAY", "9");
    const home = await institution(), admin = await account({ role: "admin" });
    const seniors = await seats(2, home, true); await seats(20, home);
    const id = await application(home);
    expect(await run(0, id)).toMatchObject({ invited: 13, emails: 9 });
    const mailed = (await ledger(id)).filter(row => row.attempt === 1).map(row => row.userId);
    expect(mailed).toEqual(expect.arrayContaining([admin, ...seniors]));
    expect(await run(15, id)).toMatchObject({ invited: 10, emails: 0 });
    await run(30, id);
    const limits = () => db.select().from(notifications).where(and(eq(notifications.userId, admin), eq(notifications.type, "general")));
    expect(await limits()).toHaveLength(1);
    expect((await notices(id)).filter(row => row.type === "review_assignment").length).toBe(23);
    // A new UTC day has a new allowance. 03:00 in Riyadh is night, so wait for six.
    expect((await run(18 * 60, id)).emails).toBeGreaterThan(0);
  });

  it("keeps a third of the day for new applications, and 40 messages for other mail", async () => {
    vi.stubEnv("REVIEW_INVITES_PER_DAY", "15");
    const home = await institution(); await seats(30, home);
    const id = await application(home);
    expect((await run(0, id)).emails).toBe(10);
    expect((await run(15, id)).emails).toBe(0);
    expect((await run(16, await application(home, 16))).emails).toBe(5);
    vi.stubEnv("MAIL_DAILY_LIMIT", "90"); vi.stubEnv("REVIEW_INVITES_PER_DAY", "");
    expect(mailConfig()).toMatchObject({ invitesPerDay: 45, reviewCeiling: 50 });
    vi.stubEnv("REVIEW_INVITES_PER_DAY", "80");
    expect(mailConfig()!.invitesPerDay).toBe(50);
    vi.stubEnv("MAIL_DAILY_LIMIT", "30");
    expect(mailConfig()!.invitesPerDay).toBe(0);
  });

  it("continues inside the platform when email is off", async () => {
    vi.stubEnv("MAIL_PROVIDER", "disabled");
    const home = await institution(); await seats(2, home);
    const id = await application(home);
    expect(await run(0, id)).toMatchObject({ invited: 2, emails: 0 });
    expect(await notices(id)).toHaveLength(2);
  });

  it("is not stopped by one unusable address", async () => {
    const home = await institution(); await seats(2, home);
    const broken = await seat(home, {}, { email: "not an address" });
    const id = await application(home);
    expect(await run(0, id)).toMatchObject({ invited: 3, emails: 2 });
    expect((await ledger(id)).find(row => row.userId === broken)?.attempt).toBe(0);
    expect(await run(45, id)).toMatchObject({ invited: 2, emails: 2 });
  });

  it("sends one catch-up wave after downtime", async () => {
    const home = await institution(); await seats(40, home);
    const id = await application(home);
    await run(0, id);
    expect((await run(50, id)).invited).toBe(10);
    expect((await run(51, id)).invited).toBe(0);
    expect((await ledger(id)).map(row => row.wave)).toEqual([...Array(10).fill(0), ...Array(10).fill(3)]);
  });

  it("sends each wave once when several processes run together", async () => {
    const home = await institution(); await seats(30, home); await seats(4, home, true);
    const ids = [await application(home), await application(home)];
    at(0);
    await Promise.all([1, 2, 3, 4].map(() => runInvitations(new Date(), ids)));
    for (const id of ids) expect(await ledger(id)).toHaveLength(12);
    at(15);
    await Promise.all([1, 2, 3].map(() => runInvitations(new Date(), ids)));
    for (const id of ids) expect(await waveOf(id, 1)).toHaveLength(12);
  });

  it("stops at a decision, a hold and a changed round", async () => {
    const home = await institution(); await seats(30, home);
    const decided = await application(home), held = await application(home), again = await application(home);
    await run(0, decided, held, again);
    await decide(decided);
    await db.insert(workClaims).values({ applicationId: held, round: 1, token: randomUUID(), userId: 1, state: "held" });
    await db.update(applications).set({ status: "resubmission_required" }).where(eq(applications.id, again));
    expect(await run(15, decided, held, again)).toMatchObject({ invited: 0 });
    await db.update(applications).set({ status: "pending_admin", submissionCount: 2, submittedAt: at(20) }).where(eq(applications.id, again));
    expect((await run(20, again)).invited).toBe(10);
    expect((await ledger(again)).slice(-10).every(row => row.round === 2 && row.wave === 0 && row.attempt === 1)).toBe(true);
  });

  it("waits for a decision in progress and then sends nothing", async () => {
    const home = await institution(); await seats(3, home);
    const id = await application(home);
    let commit!: () => void;
    const locked = new Promise<void>(ready => {
      void db.transaction(async tx => {
        await tx.select().from(applications).where(eq(applications.id, id)).for("update");
        const held = new Promise<void>(resolve => { commit = resolve; });
        ready();
        await held;
        await tx.update(applications).set({ status: "rejected", humanDecisionAt: new Date(Date.now() + 1000), humanDecisionByUserId: 1 }).where(eq(applications.id, id));
      });
    });
    await locked;
    const running = run(0, id);
    await new Promise(resolve => setTimeout(resolve, 200));
    commit();
    expect(await running).toMatchObject({ invited: 0, emails: 0 });
    expect(await ledger(id)).toHaveLength(0);
  });

  it("alerts administrators once after one hour, for every committee", async () => {
    const home = await institution(), admin = await account({ role: "admin" });
    const own = await account({ role: "admin" });
    const ids = [await application(home), await application(null, 0, { applicantId: own })];
    await run(0, ...ids);
    expect(await run(59, ...ids)).toMatchObject({ alerts: 0 });
    expect(await run(60, ...ids)).toMatchObject({ alerts: 2 });
    expect(await run(61, ...ids)).toMatchObject({ alerts: 0 });
    const alerts = (await Promise.all(ids.map(notices))).map(rows => rows.filter(row => row.title.startsWith("One hour")).map(row => row.userId));
    expect(alerts[0].sort()).toEqual([admin, own].sort());
    expect(alerts[1]).toEqual([admin]);
    const mail = (await mailRows()).filter(row => row.userId === admin).map(letter);
    expect(mail.map(item => [item.review.tone, item.review.applications.length])).toEqual([["invitation", 2], ["hour", 2]]);
  });

  it("does not email an administrator twice about an application first seen late", async () => {
    const home = await institution(), admin = await account({ role: "admin" });
    const id = await application(home);
    expect(await run(200, id)).toMatchObject({ alerts: 1, emails: 1 });
    expect((await mailRows()).filter(row => row.userId === admin)).toHaveLength(1);
  });

  it("drops an invitation that was not sent before the decision", async () => {
    const home = await institution(); await seats(2, home);
    const id = await application(home), open = await application(home);
    await run(0, id, open);
    await decide(id);
    await runEmailOutboxBatch(2);
    // The count and the link follow what is still open.
    expect(mocks.send).toHaveBeenCalledTimes(1); // one a second
    expect(mocks.send.mock.calls[0][0].text).toContain(`/review/${open}`);
    await decide(open);
    at(1);
    await runEmailOutboxBatch(5);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect((await mailRows()).map(row => [row.status, row.payload === null, row.lastCode]).sort()).toEqual([["accepted", true, null], ["cancelled", true, "review_no_longer_needed"]]);
  });

  it("holds later mail overnight, clears it on a decision and sends the rest in the morning", async () => {
    const home = await institution(); await seats(1, home);
    noon = new Date(day + 19 * 3600_000 + 14 * minute); // 22:14 in Riyadh
    const first = await application(home), second = await application(home);
    await run(0, first, second);
    await db.delete(emailOutbox).where(inArray(emailOutbox.userId, userIds));
    await run(45, first); // reminder, 22:59
    at(47);
    await runEmailOutboxBatch(5);
    const [held] = await mailRows();
    expect(held).toMatchObject({ status: "queued", lastCode: "quiet_hours" });
    expect(held.nextAttemptAt.toISOString()).toBe(new Date(day + 27 * 3600_000).toISOString());
    expect(await cancelClosedReviewMail()).toBe(0);
    await decide(first);
    expect(await cancelClosedReviewMail()).toBe(1);
    expect((await mailRows())[0]).toMatchObject({ status: "cancelled", payload: null });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("puts review mail last and never lets it use the part kept for other mail", async () => {
    vi.stubEnv("MAIL_DAILY_LIMIT", "42"); // two calls to review a day
    const home = await institution(); await seats(4, home);
    const id = await application(home);
    expect((await run(0, id)).emails).toBe(2);
    await db.update(emailOutbox).set({ createdAt: new Date(noon.getTime() - minute) }).where(inArray(emailOutbox.userId, userIds));
    const { enqueueAdministrativeEmail } = await import("./email/events");
    const other = await account();
    for (let i = 0; i < 3; i++) await enqueueAdministrativeEmail({ userId: other, eventId: `other-${i}`, category: "transactional", subjectEn: "Receipt", subjectAr: "إيصال", bodyEn: "Synthetic", bodyAr: "تجريبي", path: "/dashboard" });
    for (let second = 1; second <= 6; second++) { at(second / 60 + 0.001); await runEmailOutboxBatch(1); }
    // The three receipts leave first. They already passed the ceiling for review mail.
    expect(mocks.send.mock.calls.map(([mail]) => !!mail.review)).toEqual([false, false, false]);
    expect((await mailRows()).filter(row => row.kind === "review_invitation").every(row => row.status === "queued")).toBe(true);
  });

  it("limits pool and administrator notices to the right people", async () => {
    const home = await institution(), other = await institution();
    const [own] = await seats(1, home), [away] = await seats(1, other), [main] = await seats(1, null);
    const admin = await account({ role: "admin" }), author = await account({ role: "admin", email: `co-${day}@example.test` });
    const id = await application(home);
    const [{ applicantId }] = await db.select().from(applications).where(eq(applications.id, id));
    await db.insert(researchAuthors).values({ applicationId: id, name: "Co", email: `co-${day}@example.test` });
    await db.transaction(async tx => {
      await notifyPool(tx, applicantId, id);
      await notifyAdministrators(tx, own, "admin_approved", id);
    });
    const told = await notices(id);
    const pool = told.filter(row => row.type === "review_assignment").map(row => row.userId);
    expect(pool.sort()).toEqual([own, admin].sort());
    expect(pool).not.toContain(away); expect(pool).not.toContain(main); expect(pool).not.toContain(author);
    expect(told.filter(row => row.type === "general").map(row => row.userId)).toEqual([admin]);
    // The invitation does not repeat the unread notice from submission.
    await run(0, id);
    expect(await notices(id)).toHaveLength(told.length);
  });

  it("stops the worker cleanly", async () => {
    await expect(startInvitationWorker()()).resolves.toBeUndefined();
  });
});
