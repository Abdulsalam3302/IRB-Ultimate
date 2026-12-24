import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { applications, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { workRouter } from "./services/committeeWork";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated =
  url &&
  ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
  url.pathname.endsWith("_test");

describe.skipIf(!isolated)("committee queue pagination", () => {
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
