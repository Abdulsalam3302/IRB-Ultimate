import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import * as database from "./db";
import * as schema from "../drizzle/schema";
import { applicationScreeningJobs } from "../drizzle/screeningSchema";
import { STAGE2_KEYS } from "../shared/stage2Keys";
import { testProtocol } from "../shared/testProtocol";
import type { TrpcContext } from "./_core/context";
import { appRouter } from "./routers";
import { draftRevision } from "./services/submissionRevision";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated = url && ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname.endsWith("_test");

describe.skipIf(!isolated)("applicant flow from first draft to submission", () => {
  const users: number[] = [], apps: number[] = [];
  let db: NonNullable<Awaited<ReturnType<typeof database.getDb>>>;
  let me: schema.User, other: schema.User;
  const account = async (name: string) => {
    const token = randomUUID();
    const [row] = await db.insert(schema.users).values({ openId: `flow-${token}`, name, email: `flow-${token}@example.test`, loginMethod: "password", role: "user" });
    users.push(row.insertId);
    return (await database.getUserById(row.insertId))!;
  };
  const api = (user: schema.User) => appRouter.createCaller({ user, req: { protocol: "http", headers: {} }, res: {} } as TrpcContext).application;
  const create = async (user = me) => { const { id } = await api(user).create(); apps.push(id); return id; };
  const load = async (id: number) => (await database.getApplicationById(id))!;
  const study = Object.fromEntries(STAGE2_KEYS.map(key => [key, testProtocol[key]]));
  const { researchType, researchTitle, piInstitution, piDepartment } = testProtocol;
  const complete = async (patch: Record<string, unknown> = {}) => {
    const id = await create();
    await api(me).saveDraft({ id, researchType, researchTitle, piInstitution, piDepartment, ...study, ...patch });
    return id;
  };
  beforeAll(async () => { db = (await database.getDb())!; me = await account("Dr Synthetic Applicant"); other = await account("Someone Else"); });
  afterAll(async () => {
    for (const table of [applicationScreeningJobs, schema.applicationVersions, schema.auditLog, schema.notifications, schema.reviewAssignments])
      if (apps.length) await db.delete(table).where(inArray(table.applicationId, apps));
    if (apps.length) await db.delete(schema.applications).where(inArray(schema.applications.id, apps));
    await db.delete(schema.users).where(inArray(schema.users.id, users));
    await database.closeDatabase();
  });

  it("starts with the account's details, then remembers the last application's investigator", async () => {
    const first = await load(await create());
    expect(first).toMatchObject({ principalInvestigator: me.name, piEmail: me.email, piInstitution: null, irbCategory: "full_board", declarationCompletedAt: null });
    await api(me).saveDraft({ id: first.id, principalInvestigator: "Prof Lead", piEmail: "lead@example.test", piInstitution: "Synthetic Hospital", piDepartment: "Surgery" });
    expect(await load(await create())).toMatchObject({ principalInvestigator: "Prof Lead", piEmail: "lead@example.test", piInstitution: "Synthetic Hospital", piDepartment: "Surgery" });
    // Never another person's details.
    expect(await load(await create(other))).toMatchObject({ principalInvestigator: other.name, piInstitution: null });
  });

  it("autosaves partial basics for the owner only and rejects bad references", async () => {
    const id = await create();
    await api(me).saveDraft({ id, researchTitle: "Half a ti", fundingSource: "Self" });
    await api(me).saveDraft({ id, fundingSource: "" });
    expect(await load(id)).toMatchObject({ researchTitle: "Half a ti", fundingSource: null, status: "stage1_pending" });
    await expect(api(other).saveDraft({ id, researchTitle: "Taken over" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(api(me).saveDraft({ id, piEmail: "not an email" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const field of ["questionnaireFileUrl", "nbceCertificateUrl"])
      await expect(api(me).saveDraft({ id, [field]: "https://attacker.example/file.pdf" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("ignores a review path sent by the client", async () => {
    const id = await complete();
    await api(me).saveStage1({ id, researchType, researchTitle, principalInvestigator: "Dr A", piEmail: "a@example.test", piInstitution, piDepartment, irbCategory: "exempt" });
    expect((await load(id)).irbCategory).toBe("full_board");
  });

  it("confirms the declarations and submits in one step, bound to the version on screen", async () => {
    const id = await complete();
    const ready = await api(me).getSubmissionReadiness({ id });
    expect(ready).toMatchObject({ canSubmit: false, readyToConfirm: true, fixes: [] });
    const input = { id, revision: ready.submissionRevision!, allowAiScreening: true as const };
    await expect(api(me).submit(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api(me).submit({ ...input, declarations: false as never })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await api(me).saveDraft({ id, riskAssessment: "Minimal risk. Participants may stop at any time." });
    await expect(api(me).submit({ ...input, declarations: true })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await load(id)).declarationCompletedAt).toBeNull();
    const { submissionRevision } = await api(me).getSubmissionReadiness({ id });
    expect(await api(me).submit({ ...input, revision: submissionRevision!, declarations: true })).toMatchObject({ success: true, alreadySubmitted: false });
    const saved = await load(id);
    expect(saved).toMatchObject({ status: "pending_admin", declarationHonesty: true, declarationNbceCertification: true, declarationConsentTruth: true, declarationAcceptPolicy: true, aiCategory: null });
    expect(saved.declarationCompletedAt).toBeInstanceOf(Date);
    // The decision screen compares this exact content with the live record.
    const [job] = await db.select().from(applicationScreeningJobs).where(eq(applicationScreeningJobs.applicationId, id));
    expect(JSON.parse(job.snapshotJson).submittedContent).toBe(await draftRevision(db, saved));
    expect(JSON.parse(job.snapshotJson)).toMatchObject({ declarationHonesty: true, irbCategory: "full_board" });
  });

  it("submits an older chat draft that never had a review path", async () => {
    const id = await complete();
    await db.update(schema.applications).set({ irbCategory: null }).where(eq(schema.applications.id, id));
    const { submissionRevision, missingFields } = await api(me).getSubmissionReadiness({ id });
    expect(missingFields.map(item => item.field)).not.toContain("irbCategory");
    await api(me).submit({ id, revision: submissionRevision!, allowAiScreening: true, declarations: true });
    const saved = await load(id);
    const [job] = await db.select().from(applicationScreeningJobs).where(eq(applicationScreeningJobs.applicationId, id));
    expect(saved.irbCategory).toBe("full_board");
    expect(JSON.parse(job.snapshotJson).submittedContent).toBe(await draftRevision(db, saved));
  });

  it("refuses an unreliable application on the server, whatever the client says", async () => {
    const id = await complete({ methodology: "asdf qwer zxcv asdf qwer zxcv asdf", sampleSize: "some people" });
    const ready = await api(me).getSubmissionReadiness({ id });
    expect(ready).toMatchObject({ canSubmit: false, readyToConfirm: false, missingFields: expect.any(Array) });
    expect(ready.fixes.map(item => [item.field, item.stage])).toEqual([["methodology", 2], ["sampleSize", 2]]);
    const attempt = api(me).submit({ id, revision: ready.submissionRevision!, allowAiScreening: true, declarations: true });
    await expect(attempt).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/Methodology[^]*المنهجية/) });
    expect(await load(id)).toMatchObject({ submittedAt: null, declarationCompletedAt: null });
    expect(await database.getApplicationVersions(id)).toHaveLength(0);
  });
});
