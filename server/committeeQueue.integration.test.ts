import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { applications, committeeMembers, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { workRouter } from "./services/committeeWork";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated =
  url &&
  ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
  url.pathname.endsWith("_test");

describe.skipIf(!isolated)("committee queue pagination", () => {
  it("only returns a verification number to editors on the signed approval list", async () => {
    const db = (await getDb())!;
    const uid = randomUUID();
    const ids = ["admin", "senior", "reviewer", "author"].map(role => `queue-${role}-${uid}`);
    await db.insert(users).values(
      ids.map((openId, i) => ({
        openId, role: i === 0 ? "admin" as const : "user" as const, loginMethod: "test",
      }))
    );
    const people = await db.select().from(users).where(inArray(users.openId, ids));
    const [admin, senior, reviewer, author] = ids.map(id => people.find(user => user.openId === id)!);
    const caller = (user: typeof admin) => workRouter.createCaller({ user } as TrpcContext);
    const now = new Date();
    try {
      await db.insert(committeeMembers).values([senior, reviewer].map(({ id }) => ({
        userId: id, isSenior: id === senior.id, isActive: true,
        appointedAt: now, qualificationReference: "Synthetic queue appointment",
      })));
      const irbNumber = `Synthetic-${uid}`;
      const [row] = await db.insert(applications).values({
        applicantId: author.id, status: "under_review", submittedAt: now,
        submissionCount: 1, researchTitle: "Synthetic verification", irbNumber,
      });
      const applicationId = row.insertId;
      for (const person of [admin, senior, reviewer]) {
        const open = await caller(person).list({ applicationId });
        expect(open.entries).toHaveLength(1);
        expect(open.entries[0]).not.toHaveProperty("irbNumber");
      }
      const approved = { applicationId, approved: true };
      await db.update(applications).set({
        status: "approved", approvedAt: now, humanDecisionAt: now, humanDecisionByUserId: admin.id,
      }).where(eq(applications.id, applicationId));
      for (const person of [admin, senior]) {
        const closed = await caller(person).list(approved);
        expect(closed.entries).toHaveLength(1);
        expect(closed.entries[0].irbNumber).toBe(irbNumber.toUpperCase());
        expect(closed.entries[0]).not.toHaveProperty("certificateUrl");
      }
      await expect(caller(reviewer).list(approved)).rejects.toMatchObject({ code: "FORBIDDEN" });
      for (const change of [
        { humanDecisionByUserId: author.id },
        { humanDecisionByUserId: admin.id, irbNumber: "invalid/number" },
        { irbNumber, retractedAt: now },
      ]) {
        await db.update(applications).set(change).where(eq(applications.id, applicationId));
        expect((await caller(senior).list(approved)).entries).toHaveLength(0);
      }
    } finally {
      await db.delete(applications).where(eq(applications.applicantId, author.id));
      await db.delete(committeeMembers).where(inArray(committeeMembers.userId, [senior.id, reviewer.id]));
      await db.delete(users).where(inArray(users.openId, ids));
    }
  });

  it("orders by the current submission and survives ties and a closed cursor row", async () => {
    const db = (await getDb())!;
    const uid = randomUUID();
    const admin = `queue-admin-${uid}`;
    const author = `queue-author-${uid}`;
    await db.insert(users).values([
      { openId: admin, role: "admin", loginMethod: "test" },
      { openId: author, role: "user", loginMethod: "test" },
    ]);
    const [editor] = await db
      .select()
      .from(users)
      .where(eq(users.openId, admin));
    const [applicant] = await db
      .select()
      .from(users)
      .where(eq(users.openId, author));
    const queue = workRouter.createCaller({ user: editor } as TrpcContext);
    try {
      const tied = new Date("2001-01-02T12:30:00Z");
      const earlier = new Date(tied.getTime() - 1_000);
      const later = new Date(tied.getTime() + 1_000);
      // The lowest ID has just been resubmitted. The highest ID is oldest.
      const requests = [later, ...Array<Date>(24).fill(tied), earlier];
      await db.insert(applications).values(
        requests.map((submittedAt, index) => ({
          applicantId: applicant.id,
          status: "under_review" as const,
          submissionCount: index === 0 ? 2 : 1,
          submittedAt,
          researchTitle: "Synthetic queue case",
        }))
      );
      const ids = (
        await db
          .select({ id: applications.id })
          .from(applications)
          .where(eq(applications.applicantId, applicant.id))
          .orderBy(applications.id)
      ).map(row => row.id);
      const first = await queue.list({ after: null });
      expect(first.entries.map(row => row.id)).toEqual([
        ids[25],
        ...ids.slice(1, 24),
      ]);
      const cursor = { submittedAt: tied, id: ids[23] };
      expect(first.next).toEqual(cursor);
      await db
        .update(applications)
        .set({ status: "rejected" })
        .where(eq(applications.id, cursor.id));
      const second = await queue.list({ after: cursor });
      expect(second.entries.slice(0, 2).map(row => row.id)).toEqual([
        ids[24],
        ids[0],
      ]);
      expect(second.entries[1].round).toBe(2);
      expect(second.entries.filter(row => ids.includes(row.id))).toHaveLength(
        2
      );

      // Older clients follow the original numeric cursor from page one.
      const legacy = await queue.list({});
      expect(legacy.entries[0].id).toBe(ids[25]);
      expect(legacy.next).toBe(ids[1]);
      expect((await queue.list({ before: ids[1] })).entries[0].id).toBe(ids[0]);
      await expect(
        queue.list({ after: cursor, before: ids[1] })
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      await expect(
        queue.list({ after: cursor, held: true })
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    } finally {
      await db
        .delete(applications)
        .where(eq(applications.applicantId, applicant.id));
      await db.delete(users).where(inArray(users.openId, [admin, author]));
    }
  });
});
