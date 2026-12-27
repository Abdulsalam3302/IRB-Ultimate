import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../drizzle/schema";
import { workClaims } from "../drizzle/workSchema";
import { clearModel, context, decisionFixtures, isolated } from "./testing/decisionFixtures";

const model = vi.hoisted(() => vi.fn());
vi.mock(import("./_core/llm"), async original => ({ ...(await original()), invokeLLM: model }));
vi.mock("./_core/budget", async original => ({ ...(await original<typeof import("./_core/budget")>()), reserveLlmCall: vi.fn(async () => ({ ok: true })) }));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => false) }));
const mail = vi.hoisted(() => vi.fn(async (_event: Record<string, unknown>) => ({ id: null, status: "disabled" as const })));
vi.mock("./email/events", async original => ({ ...(await original<typeof import("./email/events")>()), enqueueAdministrativeEmail: mail }));

const forbidden = { code: "FORBIDDEN" }, conflict = { code: "CONFLICT" };
const reason = "Please attach the consent form.";

describe.skipIf(!isolated)("asking an applicant for changes", () => {
  const f = decisionFixtures();
  let api: (user: schema.User) => ReturnType<typeof import("./routers").appRouter.createCaller>;
  let applicant: schema.User, admin: schema.User, senior: schema.User, member: schema.User, outsider: schema.User;
  async function input(id: number) {
    const card = await api(admin).decide.card({ applicationId: id });
    if (!card.open) throw new Error("Not open");
    return { applicationId: id, round: card.round, revision: card.revision, reason };
  }
  beforeAll(async () => {
    vi.stubEnv("IRB_INTAKE_MODE", "open");
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
    vi.stubEnv("AI_ENABLED", "1");
    model.mockImplementation(async request => clearModel(request));
    const { appRouter } = await import("./routers");
    api = user => appRouter.createCaller(context(user));
    [applicant, admin, senior, member, outsider] = [await f.user("applicant"), await f.user("Admin", "admin"), await f.user("Senior"), await f.user("Member"), await f.user("Outsider")];
    await f.seat(senior, null, true);
    await f.seat(member, null);
    await f.seat(outsider, await f.institution("Synthetic University"), true);
  }, 30_000);
  afterAll(async () => {
    const db = await f.db();
    for (const id of f.appIds) await db.delete(workClaims).where(eq(workClaims.applicationId, id));
    await f.cleanup();
    vi.unstubAllEnvs();
    await (await import("./db")).closeDatabase();
  });

  it("lets a senior send it back with one note, tells the applicant and administrators, and records who asked", async () => {
    const id = await f.submitted(applicant);
    mail.mockClear();
    await expect(api(senior).decide.requestChanges({ ...await input(id), signerName: "Dr Typed" })).resolves.toEqual({ success: true });
    const app = await f.one(id);
    expect(app).toMatchObject({ status: "resubmission_required", rejectionReason: reason, humanDecisionAt: null, irbNumber: null });
    const db = await f.db();
    const told = (userId: number) => db.select().from(schema.notifications).where(and(eq(schema.notifications.applicationId, id), eq(schema.notifications.userId, userId)));
    expect((await told(applicant.id)).map(row => row.type)).toContain("resubmission_required");
    expect((await told(admin.id)).some(row => row.message.includes("revision_requested"))).toBe(true);
    expect(await f.audit(id, "revision_requested")).toMatchObject([{ userId: senior.id, actorRole: "senior", details: { signer: "Dr Typed", reason, round: 1 } }]);
    // The note itself never leaves the application.
    expect(mail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mail.mock.calls)).not.toContain(reason);
    // It is off every list and cannot be decided or sent back twice.
    expect((await api(admin).decide.queue({})).entries.some(row => row.id === id)).toBe(false);
    expect(await api(admin).decide.card({ applicationId: id })).toEqual({ open: false, id });
  });

  it("refuses members, other committees and the applicant, and changes nothing", async () => {
    const id = await f.submitted(applicant);
    const request = await input(id);
    for (const user of [member, outsider, applicant]) await expect(api(user).decide.requestChanges(request)).rejects.toMatchObject(forbidden);
    expect((await f.one(id)).status).toBe("pending_admin");
    expect(await f.audit(id, "revision_requested")).toEqual([]);
  });

  it("refuses a stale screen, a short note and a held study, and settles a race once", async () => {
    const id = await f.submitted(applicant);
    const request = await input(id);
    await expect(api(admin).decide.requestChanges({ ...request, revision: "0".repeat(64) })).rejects.toMatchObject(conflict);
    await expect(api(admin).decide.requestChanges({ ...request, round: 2 })).rejects.toMatchObject(conflict);
    await expect(api(admin).decide.requestChanges({ ...request, reason: "Too short" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const db = await f.db();
    await db.insert(workClaims).values({ applicationId: id, round: 1, userId: admin.id, token: "synthetic-hold", state: "held", reason: "Synthetic hold", expiresAt: null });
    await expect(api(senior).decide.requestChanges(request)).rejects.toMatchObject(conflict);
    await db.delete(workClaims).where(eq(workClaims.applicationId, id));
    const results = await Promise.allSettled([api(admin).decide.requestChanges(request), api(senior).decide.requestChanges(request),
      api(admin).decide.act({ applicationId: id, round: 1, revision: request.revision, decision: "rejected", reason: "Synthetic rejection reason." })]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  });
});
