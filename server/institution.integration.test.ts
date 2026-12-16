import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { supportTickets } from "../drizzle/schema";
import { isInstitutionTicket } from "../shared/institutions";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import { operationsQueue } from "./services/oversight";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => false) }));

const connection = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isolated = connection && ["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)
  && connection.pathname.endsWith("_test");

it.skipIf(!isolated)("keeps Digital IRB inquiries in the private staff ticket queue through a status change", async () => {
  const db = await getDb();
  if (!db) throw new Error("Missing isolated database");
  const ctx = { req: { ip: "192.0.2.91", headers: {} }, user: null, res: {} } as TrpcContext;
  const visitor = appRouter.createCaller(ctx);
  const staff = appRouter.createCaller({
    ...ctx, user: { id: 1, role: "admin", authLevel: "aal2" } as TrpcContext["user"],
  });
  const email = `digital-irb-${randomUUID()}@example.test`;
  const baseline = (await operationsQueue()).institutions;
  const { id } = await visitor.support.create({
    category: "institution", institution: "Synthetic Research Institute", kind: "research",
    name: "Test Liaison", email, language: "en", interest: "training",
    role: "Coordinator", consent: true, website: "",
  });
  try {
    const ticket = (await staff.admin.supportTickets()).find(row => row.id === id);
    expect(ticket).toMatchObject({ email, status: "open", userId: null });
    expect(isInstitutionTicket(ticket!)).toBe(true);
    expect((await operationsQueue()).institutions).toBe(baseline + 1);
    await expect(visitor.support.updateStatus({ id, status: "resolved" })).rejects.toThrow();
    await staff.support.updateStatus({ id, status: "in_progress" });
    const updated = (await staff.support.all()).find(row => row.id === id);
    expect(updated?.status).toBe("in_progress");
    expect((await operationsQueue()).institutions).toBe(baseline + 1);
    await staff.support.updateStatus({ id, status: "closed" });
    expect((await operationsQueue()).institutions).toBe(baseline);
  } finally {
    await db.delete(supportTickets).where(eq(supportTickets.id, id));
  }
});
