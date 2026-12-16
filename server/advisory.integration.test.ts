import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  applications,
  users,
  auditLog,
  notifications,
  type User,
} from "../drizzle/schema";
import { advisorySubmissions as requests } from "../drizzle/advisorySchema";
import { swarmDomains } from "../shared/submissionSwarm";
import { STAGE2_KEYS } from "../shared/stage2Keys";
import * as db from "./db";
import type { TrpcContext } from "./_core/context";
import { appRouter } from "./routers";
import { processAdvisory, startAdvisoryWorker } from "./services/advisory";
import { operationalScope } from "./services/intake";

const mocks = vi.hoisted(() => ({
  model: vi.fn(),
  reserve: vi.fn(),
  owner: "advr-owner-" + crypto.randomUUID(),
}));
vi.mock("./_core/llm", () => ({
  invokeLLM: mocks.model,
  safeJsonParse: JSON.parse,
}));
vi.mock("./_core/budget", () => ({ reserveLlmCall: mocks.reserve }));
vi.mock("./_core/env", async orig => {
  const original = await orig<typeof import("./_core/env")>();
  return { ...original, ENV: { ...original.ENV, ownerOpenId: mocks.owner } };
});

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated =
  url &&
  ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
  url.pathname.endsWith("_test");
let sql: NonNullable<Awaited<ReturnType<typeof db.getDb>>>;
const userIds: number[] = [],
  ids: number[] = [];
let owner: User, applicant: User, admin: User;
async function user(
  role: "admin" | "user",
  openId: string = "advr-" + randomUUID()
) {
  await db.upsertUser({
    openId,
    email: openId + "@example.test",
    role,
    loginMethod: "password",
  });
  const data = (await db.getUserByOpenId(openId))!;
  userIds.push(data.id);
  return data;
}
function actor(user: User | null) {
  return appRouter.createCaller({
    user,
    req: { protocol: "http", headers: {} },
    res: {},
  } as TrpcContext);
}
const read = (id: number) =>
  actor(applicant).application.getSubmissionReadiness({ id });
const request = (id: number, revision: string, allowAiScreening: true) => ({
  id,
  revision,
  acknowledge: true as const,
  allowAiScreening,
});
async function draft(who = applicant) {
  const id = await db.createApplication({
    applicantId: who.id,
    status: "stage2_pending",
    researchType: "observational",
    irbCategory: "expedited",
    researchTitle: "Simulation of clinic waiting times",
    principalInvestigator: "Withheld Investigator",
    piEmail: who.email!,
    piInstitution: "Withheld Institution",
    piDepartment: "Withheld Department",
    ...Object.fromEntries(
      STAGE2_KEYS.map(k => [k, "Synthetic evidence recorded for " + k])
    ),
  });
  ids.push(id);
  const info = await actor(who).application.getSubmissionReadiness({ id });
  expect(info.preparation?.eligible).toBe(true);
  expect(info.advisoryEnabled).toBe(true);
  expect(info.advisory).toBeNull();
  return request(id, info.preparation!.revision, true);
}
const row = async (id: number) =>
  (await actor(owner).aiSwarm.advisoryQueue({})).rows.find(
    q => q.applicationId === id
  )!;
const reply = (id: number) => ({
  id,
  feedback: "Please explain your retention period in the protocol.",
});
const panel = {
  choices: [
    {
      message: {
        content: JSON.stringify(
          Object.fromEntries(
            swarmDomains.map(domain => [
              domain,
              {
                signal: "clear",
                finding: "Method evidence for " + domain,
                action: "",
              },
            ])
          )
        ),
      },
    },
  ],
};
describe.skipIf(!isolated)("advisory workflow on isolated SQL", () => {
  beforeAll(async () => {
    vi.stubEnv("IRB_INTAKE_MODE", "preparation");
    vi.stubEnv("IRB_SYNTHETIC_PILOT", "false");
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
    vi.stubEnv("AI_ENABLED", "1");
    sql = (await db.getDb())!;
    owner = await user("admin", mocks.owner);
    admin = await user("admin");
    applicant = await user("user");
  });
  beforeEach(() => {
    mocks.model.mockReset().mockResolvedValue(panel);
    mocks.reserve.mockReset().mockResolvedValue({ ok: true });
  });
  afterAll(async () => {
    if (ids.length) {
      for (const table of [notifications, auditLog])
        await sql.delete(table).where(inArray(table.applicationId, ids));
      await sql.delete(applications).where(inArray(applications.id, ids));
    }
    if (userIds.length)
      await sql.delete(users).where(inArray(users.id, userIds));
    vi.unstubAllEnvs();
  });
  it("runs both panels automatically once, withholds identity, and shares only explicit feedback", async () => {
    const input = await draft();
    const { id } = input;
    const api = actor(applicant).application;
    expect(operationalScope()).toMatchObject({
      formalSubmission: false,
      certificateIssuance: false,
      advisorySubmission: true,
    });
    await expect(
      api.submit({ id, revision: input.revision, allowAiScreening: true })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    for (const viewer of [applicant, owner]) {
      await expect(
        actor(viewer).literature.searchByApplication({ applicationId: id })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(
      actor(null).application.submitAdvisory(input)
    ).rejects.toThrow();
    await expect(
      actor(admin).application.submitAdvisory(input)
    ).rejects.toThrow();
    await expect(
      api.submitAdvisory({ ...input, revision: "a".repeat(64) })
    ).rejects.toThrow();
    await expect(
      api.submitAdvisory({ ...input, acknowledge: false as true })
    ).rejects.toThrow();
    await api.registerPreparation(inputWithoutConsent(input));
    expect(await processAdvisory()).toBe(false);
    const stop = startAdvisoryWorker();
    try {
      const [first, second] = await Promise.all([
        api.submitAdvisory(input),
        api.submitAdvisory(input),
      ]);
      expect(first.reference).toMatch(/^ADVR\.[A-F0-9]{24}$/);
      expect(first.reference).toBe(second.reference);
      await vi.waitFor(
        async () =>
          expect((await row(id)).swarm?.standards).toHaveProperty(
            swarmDomains[0]
          ),
        { timeout: 8000 }
      );
    } finally {
      await stop();
    }
    expect(mocks.model).toHaveBeenCalledTimes(2);
    expect(mocks.reserve.mock.calls).toEqual([[applicant.id], [applicant.id]]);
    const prompts = JSON.stringify(mocks.model.mock.calls);
    expect(prompts).not.toContain("Withheld");
    expect(prompts).not.toContain(applicant.email);
    expect(prompts).toContain("Simulation of clinic waiting times");
    expect((await read(id)).advisory).not.toHaveProperty("swarm");
    expect((await read(id)).advisory?.feedback).toBeNull();
    const record = await row(id);
    expect(Object.keys(record.swarm!.integrity)).toEqual(
      expect.arrayContaining([...swarmDomains])
    );
    for (const person of [null, applicant, admin]) {
      await expect(actor(person).aiSwarm.advisoryQueue({})).rejects.toThrow();
      await expect(
        actor(person).aiSwarm.respondAdvisory(reply(record.id))
      ).rejects.toThrow();
    }
    const reviewer = actor(owner).aiSwarm;
    await expect(
      reviewer.respondAdvisory({
        id: record.id,
        feedback: "Your protocol is approved.",
      })
    ).rejects.toThrow();
    await reviewer.respondAdvisory(reply(record.id));
    await expect(reviewer.respondAdvisory(reply(record.id))).rejects.toThrow();
    expect((await read(id)).advisory?.feedback).toBe(reply(record.id).feedback);
    expect(
      (
        await sql
          .select()
          .from(notifications)
          .where(eq(notifications.applicationId, id))
      ).filter(n => n.userId === applicant.id)
    ).toHaveLength(1);
    expect(await db.getApplicationById(id)).toMatchObject({
      status: "stage2_pending",
      irbNumber: null,
      submittedAt: null,
      certificateUrl: null,
    });
  }, 15000);
  it("accepts legacy Stage 2 drafts while excluding formal submissions", async () => {
    const { id } = await draft();
    await sql
      .update(applications)
      .set({ status: "submitted" })
      .where(eq(applications.id, id));
    const initial = await read(id);
    expect(initial.preparation?.eligible).toBe(true);
    await sql
      .update(applications)
      .set({ submittedAt: new Date() })
      .where(eq(applications.id, id));
    expect((await read(id)).preparation).toBeNull();
    await expect(
      actor(applicant).application.submitAdvisory(
        request(id, initial.preparation!.revision, true)
      )
    ).rejects.toThrow();
    expect(mocks.model).not.toHaveBeenCalled();
  });
  it("never upgrades permission on replay and keeps old feedback off revised drafts", async () => {
    const input = await draft();
    const api = actor(applicant).application;
    for (const allowAiScreening of [false, undefined, "true", null]) {
      await expect(
        api.submitAdvisory({ ...input, allowAiScreening } as never)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect((await read(input.id)).advisory).toBeNull();
    expect(await processAdvisory()).toBe(false);
    // A historical receipt predating mandatory consent must not be upgraded.
    const local = { reference: "ADVR." + "D".repeat(24) };
    await sql.insert(requests).values({
      applicationId: input.id,
      applicantId: applicant.id,
      revision: input.revision,
      reference: local.reference,
      allowAiScreening: false,
      status: "local_only",
      attention: "[]",
      reason: "no_ai_permission",
    });
    expect((await read(input.id)).advisory?.status).toBe("local_only");
    await expect(api.submitAdvisory(input)).rejects.toThrow();
    expect(await processAdvisory()).toBe(false);
    const target = await row(input.id);
    await actor(owner).aiSwarm.respondAdvisory(reply(target.id));
    await sql
      .update(applications)
      .set({ researchTitle: "Changed synthetic study" })
      .where(eq(applications.id, input.id));
    const revised = await read(input.id);
    expect(revised.advisory).toMatchObject({
      current: false,
      feedback: null,
      status: "superseded",
    });
    expect((await row(input.id)).feedback).toBeNull();
    await expect(
      api.submitAdvisory({
        ...input,
        revision: revised.preparation!.revision,
        allowAiScreening: false as true,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const next = await api.submitAdvisory(
      request(input.id, revised.preparation!.revision, true)
    );
    expect(next.reference).not.toBe(local.reference);
    expect(mocks.model).not.toHaveBeenCalled();
    await sql.delete(applications).where(eq(applications.id, input.id));
    expect(
      await sql
        .select()
        .from(requests)
        .where(eq(requests.applicationId, input.id))
    ).toHaveLength(0);
  });
  it("drops results on mid-review changes and never replays an interrupted panel", async () => {
    const input = await draft();
    await actor(applicant).application.submitAdvisory(input);
    const pending = await row(input.id);
    await expect(
      actor(owner).aiSwarm.respondAdvisory(reply(pending.id))
    ).rejects.toThrow();
    mocks.model.mockImplementationOnce(async () => {
      await sql
        .update(applications)
        .set({ methodology: "Revised synthetic method" })
        .where(eq(applications.id, input.id));
      return panel;
    });
    await processAdvisory();
    expect(mocks.model).toHaveBeenCalledTimes(1);
    expect((await read(input.id)).advisory?.status).toBe("superseded");
    expect(await row(input.id)).toBeUndefined();
    const other = await draft();
    await actor(applicant).application.submitAdvisory(other);
    await sql
      .update(requests)
      .set({ status: "running", startedAt: new Date(Date.now() - 240000) })
      .where(eq(requests.applicationId, other.id));
    await processAdvisory();
    expect(await row(other.id)).toMatchObject({
      status: "attention",
      reason: "interrupted",
    });
    expect(mocks.model).toHaveBeenCalledTimes(1);
  });
  it("protects owner self-review and routes unsafe or unavailable checks to attention", async () => {
    const own = await draft(owner);
    await actor(owner).application.submitAdvisory(own);
    await processAdvisory();
    mocks.model.mockClear();
    expect(await row(own.id)).toBeUndefined();
    const [record] = await sql
      .select()
      .from(requests)
      .where(eq(requests.applicationId, own.id));
    await expect(
      actor(owner).aiSwarm.respondAdvisory(reply(record.id))
    ).rejects.toThrow();
    const input = await draft();
    await actor(applicant).application.submitAdvisory(input);
    mocks.reserve.mockResolvedValue({ ok: false });
    await processAdvisory();
    expect(await row(input.id)).toMatchObject({
      status: "attention",
      reason: "provider_unavailable",
    });
    expect(mocks.model).not.toHaveBeenCalled();
  });
});
function inputWithoutConsent({
  id,
  revision,
  acknowledge,
}: ReturnType<typeof request>) {
  return { id, revision, acknowledge };
}
