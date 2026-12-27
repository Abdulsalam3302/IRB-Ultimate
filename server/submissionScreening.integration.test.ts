import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as database from "./db";
import { aiSwarmReviews, applications, applicationVersions, auditLog, committeeMembers, notifications, reviewAssignments, users } from "../drizzle/schema";
import { applicationScreeningJobs } from "../drizzle/screeningSchema";
const mocks = vi.hoisted(() => ({ model: vi.fn(), reserve: vi.fn(), acknowledgement: vi.fn() }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.model, safeJsonParse: JSON.parse }));
vi.mock("./_core/budget", () => ({ reserveLlmCall: mocks.reserve }));
vi.mock("./emailService", () => ({ queueApplicationEmail: mocks.acknowledgement }));
vi.mock("./literature", () => ({ searchLiterature: vi.fn(async () => ({ items: [] })), formatLiteratureForPrompt: vi.fn(() => ""), buildLiteratureQuery: vi.fn(() => "synthetic") }));
import { STAGE1_REVIEW_FIELDS } from "./aiReview";
import { STAGE2_FIELDS } from "./services/irb.validation";
import { evaluateStageSnapshot, stageReviewFingerprint, stageReviewInput, STAGE_REVIEW_VERSION } from "./services/applicationStageReview";
import { applicantScreeningView, getSubmissionScreeningStatus, parseScreeningSnapshot, runSubmissionScreeningBatch, screeningOutcome, startSubmissionScreeningWorker, wakeSubmissionScreeningWorker } from "./services/submissionScreening";
import { assessSubmissionPass, readSubmissionSwarm, screeningBlock } from "./services/submissionSwarm";
import { startOwnerSwarmAudit } from "./services/ownerSwarmAudit";
import { swarmDomains } from "../shared/submissionSwarm";
import { searchLiterature } from "./literature";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated = url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname.endsWith("_test");
let db: NonNullable<Awaited<ReturnType<typeof database.getDb>>>;
const userIds: number[] = [], appIds: number[] = [], memberIds: number[] = [];
function assessment(stage: 1 | 2) {
  return { score: 90, feedback: "Synthetic advisory assessment.", recommendations: [], hasRedFlags: false,
    fieldScores: (stage === 1 ? STAGE1_REVIEW_FIELDS : STAGE2_FIELDS).map(field => ({ field, score: 90, feedback: "Supplied evidence reviewed.", suggestion: "" })) };
}
const response = (stage: 1 | 2) => {
  const { score, ...review } = assessment(stage);
  const content = JSON.stringify(stage === 1 ? { ...review, score } : review);
  return { choices: [{ message: { content } }] };
};
const clearPanel = () => Object.fromEntries(swarmDomains.map(domain => [domain, {
  signal: "clear", finding: `Protocol evidence for ${domain}`, action: "",
}]));
const panelResponse = (data: unknown) => ({ choices: [{ message: { content: JSON.stringify(data) } }] });
const pathAnswer = { category: "expedited", signals: [], reason_en: "A retrospective review of existing synthetic records.", reason_ar: "مراجعة استعادية لسجلات موجودة." };
const modelResponse = (name: string) => name === "review_path" ? panelResponse(pathAnswer) : name.startsWith("swarm_") ? panelResponse(clearPanel()) : response(name === "stage1_review" ? 1 : 2);
const protocol = () => ({ researchType: "retrospective" as const, irbCategory: "expedited" as const, researchTitle: "Synthetic retrospective study", principalInvestigator: "Synthetic applicant", piInstitution: "Synthetic institution", piDepartment: "Research", fundingSource: "No external funding", estimatedDuration: "Six months", ...Object.fromEntries(STAGE2_FIELDS.map(field => [field, `Verified synthetic protocol evidence for ${field}.`])) });
async function fixture(options: { snapshot?: string; patch?: Record<string, unknown> } = {}) {
  const token = randomUUID();
  const owner = (await db.insert(users).values({ openId: `screening-owner-${token}`, loginMethod: "test", role: "user" }))[0].insertId;
  userIds.push(owner);
  const reviewer = (await db.insert(users).values({ openId: `screening-reviewer-${token}`, loginMethod: "test", role: "user" }))[0].insertId;
  userIds.push(reviewer);
  const member = (await db.insert(committeeMembers).values({ userId: reviewer, isActive: true, appointedAt:new Date(), qualificationReference:"Synthetic test appointment", specialization: "Synthetic research ethics" }))[0].insertId; memberIds.push(member);
  const app = (await db.insert(applications).values({ applicantId: owner, status: "under_review", submittedAt: new Date(), ...protocol() }))[0].insertId; appIds.push(app);
  await db.insert(reviewAssignments).values({ applicationId: app, committeeMemberId: member, assignedBy: "system", expiresAt: new Date(Date.now() + 3600_000) });
  const snapshot = options.snapshot ?? JSON.stringify({ ...protocol(), allowAiScreening: true, ...options.patch, applicantId: owner, id: app, status: "under_review" });
  await db.insert(applicationVersions).values({ applicationId: app, version: 1, snapshot, status: "under_review" });
  const job = (await db.insert(applicationScreeningJobs).values({ applicationId: app, applicantId: owner, applicationVersion: 1, snapshotJson: snapshot }))[0].insertId;
  return { owner, reviewer, app, job, snapshot };
}
const jobRow = async (id: number) => (await db.select().from(applicationScreeningJobs).where(eq(applicationScreeningJobs.id, id)))[0];
/** The applicant's receipt and the reviewer's invitation, each exactly once. The
 * first wave also reaches seats and administrators from other fixtures. */
async function expectOneNoticeEach(f: { app: number; owner: number; reviewer: number }) {
  const rows = (await db.select().from(notifications).where(eq(notifications.applicationId, f.app)))
    .filter(row => !row.title.startsWith("Screening flagged items"));
  expect(rows.filter(row => row.userId === f.owner).map(row => row.type)).toEqual(["application_submitted"]);
  expect(rows.filter(row => row.userId === f.reviewer).map(row => row.title)).toEqual([expect.stringContaining("Review invitation")]);
  expect(new Set(rows.map(row => row.userId)).size).toBe(rows.length);
}
const due = async (id: number) => db.update(applicationScreeningJobs).set({ nextAttemptAt: new Date(Date.now() - 3000) }).where(eq(applicationScreeningJobs.id, id));

describe.skipIf(!isolated)("durable submission screening with isolated SQL and synthetic providers", () => {
  beforeAll(async () => { db = (await database.getDb())!; });
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.reserve.mockResolvedValue({ ok: true });
    mocks.model.mockImplementation(async input => modelResponse(input.response_format.json_schema.name));
    mocks.acknowledgement.mockResolvedValue({ id: null, status: "disabled" });
  });
  afterAll(async () => {
    if (appIds.length) {
      await db.delete(aiSwarmReviews).where(inArray(aiSwarmReviews.applicationId, appIds));
      await db.delete(auditLog).where(inArray(auditLog.applicationId, appIds));
      await db.delete(notifications).where(inArray(notifications.applicationId, appIds));
      await db.delete(reviewAssignments).where(inArray(reviewAssignments.applicationId, appIds));
      await db.delete(applicationVersions).where(inArray(applicationVersions.applicationId, appIds));
      await db.delete(applications).where(inArray(applications.id, appIds));
    }
    if (memberIds.length) await db.delete(committeeMembers).where(inArray(committeeMembers.id, memberIds));
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
    await database.closeDatabase();
  });
  it("screens the immutable submission and keeps official decisions and applicant review fields unchanged", async () => {
    const f = await fixture();
    await db.update(applications).set({ methodology: "Later live draft value must never be sent" }).where(eq(applications.id, f.app));
    const before = (await db.select().from(applications).where(eq(applications.id, f.app)))[0];
    expect(await runSubmissionScreeningBatch({ applicationId: f.app })).toEqual({ processed: 1, outcome: "ready_for_human_decision" });
    // One path call first, then two stage reviews and two panels.
    expect(mocks.model.mock.calls.map(([input]) => input.response_format.json_schema.name))
      .toEqual(["review_path", "stage1_review", "stage2_review", "swarm_integrity", "swarm_standards"]);
    expect(mocks.reserve.mock.calls).toEqual(Array(5).fill([f.owner, "screening"]));
    expect(searchLiterature).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.model.mock.calls)).not.toContain("Later live draft");
    expect(JSON.stringify(mocks.model.mock.calls)).not.toMatch(/Synthetic applicant|Synthetic institution/);
    expect(JSON.stringify(mocks.model.mock.calls)).toContain("Verified synthetic protocol evidence for methodology");
    expect((await db.select().from(applications).where(eq(applications.id, f.app)))[0]).toEqual({ ...before,
      aiCategory: "expedited", aiCategoryReason: `${pathAnswer.reason_en}\n${pathAnswer.reason_ar}`, updatedAt: expect.any(Date) });
    expect(JSON.stringify(mocks.model.mock.calls[0])).not.toMatch(/irbCategory|full_board\W+Synthetic/);
    expect(await jobRow(f.job)).toMatchObject({ status: "completed", attempts: 1, leaseToken: null, leaseUntil: null });
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ status: "completed", outcome: "ready_for_human_decision", stage1: { status: "completed", score: 90 }, stage2: { status: "completed", score: 90 } });
    const publicResult = JSON.stringify(await getSubmissionScreeningStatus(f.app));
    expect(publicResult).not.toMatch(/snapshotJson|leaseToken|leaseUntil|notification|applicantId|worklist:/);
    expect(mocks.acknowledgement).toHaveBeenCalledWith({ applicationId: f.app, event: "submitted", eventId: `submission:${f.app}:version:1` });
    await expectOneNoticeEach(f);
    expect(await runSubmissionScreeningBatch({ applicationId: f.app })).toEqual({ processed: 0 });
  });
  it.each([undefined, false, "true"])("routes to people without AI permission (%s) and blocks manual reruns", async allowAiScreening => {
    const f = await fixture({ patch: { allowAiScreening } });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect((await jobRow(f.job)).resultJson).toContain("no_ai_permission");
    await expect(startOwnerSwarmAudit(f.app, f.reviewer)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });
  it("runs only two owner-funded passes on the original consenting version", async () => {
    const f = await fixture();
    await runSubmissionScreeningBatch({ applicationId: f.app });
    mocks.model.mockClear(); mocks.reserve.mockClear();
    await db.update(applications).set({ methodology: "Changed text" }).where(eq(applications.id, f.app));
    await expect(startOwnerSwarmAudit(f.app, f.owner)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const result = await startOwnerSwarmAudit(f.app, f.reviewer);
    await vi.waitFor(async () => {
      const [saved] = await db.select().from(aiSwarmReviews).where(eq(aiSwarmReviews.runGroup, result.runGroup));
      expect(saved.status).toBe("completed");
      expect(JSON.parse(saved.report!)).toMatchObject({ version: 1, swarm: { integrity: clearPanel(), standards: clearPanel() } });
    }, { timeout: 3000 });
    expect(mocks.model).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(mocks.model.mock.calls)).not.toContain("Changed text");
    expect(mocks.reserve.mock.calls).toEqual([[f.reviewer], [f.reviewer]]);
  });
  it("reuses exact saved stage assessments while reserving only the two automatic passes", async () => {
    const f = await fixture(); const app = parseScreeningSnapshot({ snapshotJson: f.snapshot, applicationId: f.app, applicantId: f.owner });
    for (const stage of [1, 2] as const) {
      const result = await evaluateStageSnapshot(stage, app, f.owner);
      app[stage === 1 ? "stage1AiFeedback" : "stage2AiFeedback"] = JSON.stringify({ ...result, reviewVersion: STAGE_REVIEW_VERSION, inputFingerprint: stageReviewFingerprint(stage, stageReviewInput(stage, app)) });
    }
    await db.update(applicationScreeningJobs).set({ snapshotJson: JSON.stringify(app) }).where(eq(applicationScreeningJobs.id, f.job));
    mocks.model.mockClear(); mocks.reserve.mockClear();
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("ready_for_human_decision");
    expect(mocks.model.mock.calls.map(([input]) => input.response_format.json_schema.name)).toEqual(["review_path", "swarm_integrity", "swarm_standards"]);
    expect(mocks.reserve).toHaveBeenCalledTimes(3);
  });
  it("escalates a single red flag without leaking findings to applicants or recording a rejection", async () => {
    const f = await fixture();
    const privacy = { signal: "red_flag", finding: "Unrestricted access", action: "Check access safeguards" };
    mocks.model.mockImplementation(async input => {
      const name = input.response_format.json_schema.name;
      return name === "swarm_standards" ? panelResponse({ ...clearPanel(), privacy }) : modelResponse(name);
    });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    const status = await getSubmissionScreeningStatus(f.app);
    expect(status).toMatchObject({ status: "escalated", swarm: { standards: { privacy } } });
    expect(applicantScreeningView(status)).toEqual({ status: "completed", audience: "applicant" });
    expect((await db.select().from(applications).where(eq(applications.id, f.app)))[0]).toMatchObject({ status: "under_review", humanDecisionAt: null });
  });
  it("does not replay a paid pass after an interrupted provider request", async () => {
    const f = await fixture();
    await db.update(applicationScreeningJobs).set({
      status: "running", leaseToken: randomUUID(), attempts: 1,
      resultJson: JSON.stringify({ swarm: { integrity: "unavailable" } }),
      leaseUntil: new Date(Date.now() - 2000), nextAttemptAt: new Date(Date.now() - 2000),
    }).where(eq(applicationScreeningJobs.id, f.job));
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect(mocks.model.mock.calls.map(([input]) => input.response_format.json_schema.name)).toEqual(["review_path", "stage1_review", "stage2_review"]);
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ status: "escalated", swarm: { integrity: "unavailable", standards: "unavailable" } });
  });
  it("routes deterministic attention flags (vulnerable groups without safeguards) to human attention even when AI passes", async () => {
    const f = await fixture({ patch: { targetPopulation: "Children aged 8 to 12 years attending primary schools" } });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    const status = await getSubmissionScreeningStatus(f.app);
    expect(status).toMatchObject({ status: "escalated", outcome: "human_review_required", stage1: { status: "completed" }, stage2: { status: "completed" } });
    expect(status?.attention?.map(item => item.id)).toEqual(["vulnerable_safeguards"]);
  });
  it("escalates missing evidence without claiming all populated protocol fields are empty", async () => {
    const f = await fixture({ patch: { sampleSize: "50", methodology: "Existing applicant text [MISSING: recruitment procedure]" } });
    mocks.acknowledgement.mockRejectedValueOnce(new Error("Synthetic mail failure"));
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ route: "attention", status: "escalated" });
    await due(f.job); await runSubmissionScreeningBatch({ applicationId: f.app });
    expect(mocks.model).toHaveBeenCalledTimes(4);
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ status: "escalated", stage2: { status: "needs_information", score: null, issues: [{ field: "methodology", reason: "unresolved_placeholder" }] } });
  });
  it("provider outages and quota exhaustion escalate with null scores and never auto-approve", async () => {
    const f = await fixture(); mocks.reserve.mockResolvedValue({ ok: false, resetAt: "tomorrow" });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ stage1: { status: "unavailable", score: null }, stage2: { status: "unavailable", score: null } });
    expect((await db.select().from(applications).where(eq(applications.id, f.app)))[0]).toMatchObject({ status: "under_review", humanDecisionAt: null, stage1AiScore: null, stage2AiScore: null });
  });
  it("hands off a privacy stop without sending the protocol or waiting for email", async () => {
    const f = await fixture({ patch: { methodology: "Synthetic record MRN: 123456" } });
    mocks.acknowledgement.mockRejectedValueOnce(new Error("Synthetic mail failure"));
    await runSubmissionScreeningBatch({ applicationId: f.app });
    expect(await jobRow(f.job)).toMatchObject({ status: "pending", lastErrorCode: "notification_enqueue_unavailable" });
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ route: "attention", status: "escalated", outcome: "human_review_required" });
    await due(f.job);
    await runSubmissionScreeningBatch({ applicationId: f.app });
    expect(await jobRow(f.job)).toMatchObject({ status: "escalated", attempts: 2, lastErrorCode: null });
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });
  it("stops at the first provider timeout even if email delivery needs retry", async () => {
    const f = await fixture();
    mocks.model.mockRejectedValue(new Error("Synthetic model timed out"));
    mocks.acknowledgement.mockRejectedValueOnce(new Error("Mail temporarily unavailable"));
    for (let i = 0; i < 2; i++) {
      await due(f.job);
      expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
      expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ route: "attention", status: "escalated" });
    }
    expect(mocks.model).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({
      status: "escalated", stage1: { score: null }, stage2: { score: null },
      swarm: { integrity: "unavailable", standards: "unavailable" },
    });
  });
  it("stops paid screening when an automatic pass encounters a provider outage", async () => {
    const f = await fixture();
    mocks.model.mockResolvedValueOnce(panelResponse(pathAnswer)).mockResolvedValueOnce(response(1)).mockResolvedValueOnce(response(2))
      .mockRejectedValueOnce(new Error("Synthetic HTTP 429"));
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect(mocks.model).toHaveBeenCalledTimes(4);
    expect(mocks.reserve).toHaveBeenCalledTimes(4);
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({
      status: "escalated", swarm: { integrity: "unavailable", standards: "unavailable" },
    });
  });
  it("admits one of two workers for the same durable job", async () => {
    const f = await fixture(); let release!: (value: unknown) => void;
    mocks.model.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = runSubmissionScreeningBatch({ applicationId: f.app });
    await vi.waitFor(() => expect(mocks.model).toHaveBeenCalledTimes(1));
    expect(await runSubmissionScreeningBatch({ applicationId: f.app })).toEqual({ processed: 0 });
    release(panelResponse(pathAnswer)); await first;
    expect(mocks.model).toHaveBeenCalledTimes(5); expect((await jobRow(f.job)).attempts).toBe(1);
  });
  it("recovers an exhausted lease and runs only two distinct cases without repeating assessments", async () => {
    const stale = await fixture(), a = await fixture(), b = await fixture(), waiting = await fixture();
    const past = new Date(Date.now() - 86_400_000);
    await db.update(applicationScreeningJobs).set({ nextAttemptAt: past })
      .where(inArray(applicationScreeningJobs.id, [stale.job, a.job, b.job, waiting.job]));
    await db.update(applicationScreeningJobs).set({ status: "running", leaseToken: randomUUID(), attempts: 3, leaseUntil: past })
      .where(eq(applicationScreeningJobs.id, stale.job));
    const gate = Promise.withResolvers<void>();
    mocks.model.mockImplementation(async input => {
      await gate.promise;
      return modelResponse(input.response_format.json_schema.name);
    });
    const stop = startSubmissionScreeningWorker();
    try {
      await vi.waitFor(() => expect(mocks.model).toHaveBeenCalledTimes(2), { timeout: 3000 });
      wakeSubmissionScreeningWorker();
      expect(await jobRow(stale.job)).toMatchObject({ status: "escalated", lastErrorCode: "screening_retry_exhausted" });
      for (const current of [a, b]) expect(await jobRow(current.job)).toMatchObject({ status: "running", attempts: 1 });
      expect(await jobRow(waiting.job)).toMatchObject({ status: "pending", attempts: 0 });
    } finally {
      const shutdown = stop();
      gate.resolve();
      await shutdown;
    }
    for (const current of [a, b]) expect(await jobRow(current.job)).toMatchObject({ status: "completed", attempts: 1, leaseToken: null });
    expect(await jobRow(waiting.job)).toMatchObject({ status: "pending", attempts: 0 });
    expect(mocks.model).toHaveBeenCalledTimes(10);
    expect(mocks.reserve).toHaveBeenCalledTimes(10);
    await db.delete(applicationScreeningJobs).where(eq(applicationScreeningJobs.id, waiting.job));
  }, 10_000);
  it("recovers an expired lease after an interrupted process", async () => {
    const f = await fixture();
    await db.update(applicationScreeningJobs).set({ status: "running", leaseToken: randomUUID(), attempts: 1, leaseUntil: new Date(Date.now() - 2000), nextAttemptAt: new Date(Date.now() - 2000) }).where(eq(applicationScreeningJobs.id, f.job));
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("ready_for_human_decision");
    expect(await jobRow(f.job)).toMatchObject({ attempts: 2, status: "completed", leaseToken: null });
  });
  it("an interrupted stage is escalated without repeating paid work or accepting a stale response", async () => {
    const f = await fixture(); let release!: (value: unknown) => void;
    mocks.model.mockResolvedValueOnce(panelResponse(pathAnswer)).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const stale = runSubmissionScreeningBatch({ applicationId: f.app });
    await vi.waitFor(() => expect(mocks.model).toHaveBeenCalledTimes(2));
    await db.update(applicationScreeningJobs).set({ leaseUntil: new Date(Date.now() - 2000), nextAttemptAt: new Date(Date.now() - 2000) }).where(eq(applicationScreeningJobs.id, f.job));
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    const completed = await jobRow(f.job);
    release(response(1)); expect((await stale).outcome).toBe("superseded");
    expect(await jobRow(f.job)).toEqual(completed);
    expect(mocks.model).toHaveBeenCalledTimes(2); expect(mocks.reserve).toHaveBeenCalledTimes(2);
    await expectOneNoticeEach(f);
  });
  const path = async (id: number) => (await db.select({ category: applications.aiCategory, reason: applications.aiCategoryReason })
    .from(applications).where(eq(applications.id, id)))[0];
  it("lets the rules raise the model's path and never lower it", async () => {
    const f = await fixture({ patch: { targetPopulation: "Children aged 8 to 12 years", informedConsentProcess: "Guardian consent and child assent." } });
    mocks.model.mockImplementation(async input => input.response_format.json_schema.name === "review_path"
      ? panelResponse({ ...pathAnswer, category: "exempt" }) : modelResponse(input.response_format.json_schema.name));
    await runSubmissionScreeningBatch({ applicationId: f.app });
    expect(await path(f.app)).toMatchObject({ category: "full_board", reason: expect.stringContaining("children or minors") });
  });
  it("still assigns a path when the allowance ends after the first call", async () => {
    const f = await fixture();
    mocks.reserve.mockResolvedValueOnce({ ok: true }).mockResolvedValue({ ok: false, resetAt: "tomorrow" });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect(mocks.model).toHaveBeenCalledTimes(1);
    expect(await path(f.app)).toMatchObject({ category: "expedited", reason: expect.stringContaining(pathAnswer.reason_en) });
  });
  it("classifies from the rules when the model is down and says so", async () => {
    const f = await fixture();
    mocks.model.mockRejectedValue(new Error("Synthetic outage"));
    await runSubmissionScreeningBatch({ applicationId: f.app });
    expect(mocks.model).toHaveBeenCalledTimes(1);
    expect(await path(f.app)).toMatchObject({ category: "expedited", reason: expect.stringContaining("AI check was unavailable") });
  });
  it.each(["approved", "resubmission_required"] as const)("never writes a path onto an application that became %s", async status => {
    const f = await fixture();
    mocks.model.mockImplementationOnce(async () => {
      await db.update(applications).set({ status, humanDecisionAt: status === "approved" ? new Date() : null }).where(eq(applications.id, f.app));
      return panelResponse(pathAnswer);
    });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("superseded");
    expect(await path(f.app)).toEqual({ category: null, reason: null });
  });
  it("assigns a rules path after the last attempt crashed, only for the current round", async () => {
    const f = await fixture(), next = await fixture();
    const crashed = { status: "running" as const, leaseToken: randomUUID(), attempts: 3, nextAttemptAt: new Date(Date.now() - 3000), leaseUntil: new Date(Date.now() - 3000) };
    await db.update(applicationScreeningJobs).set(crashed).where(inArray(applicationScreeningJobs.id, [f.job, next.job]));
    await db.insert(applicationVersions).values({ applicationId: next.app, version: 2, snapshot: next.snapshot, status: "under_review" });
    for (const { app } of [f, next]) await runSubmissionScreeningBatch({ applicationId: app });
    expect(await path(f.app)).toMatchObject({ category: "expedited" });
    expect(await path(next.app)).toEqual({ category: null, reason: null });
    expect(mocks.model).not.toHaveBeenCalled();
  });
  it("rejects a superseded submission's in-flight model result", async () => {
    const f = await fixture();
    mocks.model.mockImplementationOnce(async () => { await db.insert(applicationVersions).values({ applicationId: f.app, version: 2, snapshot: f.snapshot, status: "under_review" }); return response(1); });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("superseded");
    expect(mocks.model).toHaveBeenCalledTimes(1); expect(await jobRow(f.job)).toMatchObject({ status: "escalated", lastErrorCode: "submission_superseded" });
    expect(await getSubmissionScreeningStatus(f.app)).toBeNull();
  });
  it("an account erased during provider work cannot recreate a private screening result", async () => {
    const f = await fixture();
    mocks.model.mockImplementationOnce(async () => { await db.update(users).set({ loginMethod: "deleted" }).where(eq(users.id, f.owner)); return response(1); });
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("superseded");
    expect(await jobRow(f.job)).toBeUndefined(); expect(mocks.model).toHaveBeenCalledTimes(1);
  });
  it("mail queue failure does not block screening, while retries reuse assessments and in-app receipts", async () => {
    const f = await fixture(); mocks.acknowledgement.mockRejectedValueOnce(new Error("Sensitive provider detail must not escape"));
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("ready_for_human_decision");
    expect(await jobRow(f.job)).toMatchObject({ status: "pending", lastErrorCode: "notification_enqueue_unavailable" });
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ status: "completed", outcome: "ready_for_human_decision" });
    await due(f.job); await runSubmissionScreeningBatch({ applicationId: f.app });
    expect(mocks.model).toHaveBeenCalledTimes(5); expect(mocks.reserve).toHaveBeenCalledTimes(5);
    const log = await db.select().from(auditLog).where(eq(auditLog.applicationId, f.app));
    expect(log).toEqual([expect.objectContaining({ userId: null, action: "ai_submission_screened" })]);
    await expectOneNoticeEach(f);
    expect(await jobRow(f.job)).toMatchObject({ status: "completed", attempts: 2, lastErrorCode: null });
    expect(JSON.stringify(await getSubmissionScreeningStatus(f.app))).not.toContain("Sensitive provider");
  });
  it("notification retries stop after three attempts without retrying already escalated AI outages", async () => {
    const f = await fixture(); mocks.acknowledgement.mockRejectedValue(new Error("Synthetic unavailable queue")); mocks.reserve.mockResolvedValue({ ok: false, resetAt: "tomorrow" });
    for (let i = 0; i < 3; i++) { await due(f.job); await runSubmissionScreeningBatch({ applicationId: f.app }); }
    expect(mocks.reserve).toHaveBeenCalledTimes(1); expect(mocks.model).not.toHaveBeenCalled();
    expect(await jobRow(f.job)).toMatchObject({ attempts: 3, status: "escalated" });
    await due(f.job); expect(await runSubmissionScreeningBatch({ applicationId: f.app })).toEqual({ processed: 0 });
    // Admin escalations depend on how many admins parallel suites have created; each admin is told at most once.
    const rows = await db.select().from(notifications).where(eq(notifications.applicationId, f.app));
    const escalations = rows.filter(row => row.title.startsWith("Screening flagged items"));
    await expectOneNoticeEach(f);
    expect(new Set(escalations.map(row => row.userId)).size).toBe(escalations.length);
  });
  it("rejects malformed snapshots and duplicate version jobs", async () => {
    const f = await fixture({ snapshot: "{broken" });
    await expect(db.insert(applicationScreeningJobs).values({ applicationId: f.app, applicantId: f.owner, applicationVersion: 1, snapshotJson: f.snapshot })).rejects.toThrow();
    expect((await runSubmissionScreeningBatch({ applicationId: f.app })).outcome).toBe("human_review_required");
    expect(mocks.model).not.toHaveBeenCalled(); expect(await jobRow(f.job)).toMatchObject({ status: "escalated", lastErrorCode: "invalid_snapshot" });
  });
  it("a forged completion marker cannot upgrade invalid assessment details in the public projection", async () => {
    const f = await fixture();
    await db.update(applicationScreeningJobs).set({ status: "completed", resultJson: JSON.stringify({ outcome: "ready_for_human_decision", stage1: { status: "completed", score: 100, passed: true }, stage2: { status: "completed", score: 100, passed: true }, snapshotJson: "sensitive", leaseToken: "private" }) }).where(eq(applicationScreeningJobs.id, f.job));
    expect(await getSubmissionScreeningStatus(f.app)).toMatchObject({ status: "escalated", outcome: "human_review_required", stage1: { score: null }, stage2: { score: null } });
  });
  it("physical deletion cascades private snapshot jobs", async () => {
    const f = await fixture(); await db.delete(applications).where(eq(applications.id, f.app));
    expect(await jobRow(f.job)).toBeUndefined();
  });
});

describe("submission snapshot and advisory authority boundaries", () => {
  it("JSON cannot replace durable identity, status, or decision bindings", () => {
    const snapshot = parseScreeningSnapshot({ snapshotJson: JSON.stringify({ ...protocol(), id: 99, applicantId: 999, status: "approved", humanDecisionByUserId: 1 }), applicationId: 1, applicantId: 2 });
    expect(snapshot).toMatchObject({ id: 1, applicantId: 2 }); expect(snapshot.status).toBeUndefined(); expect(snapshot.humanDecisionByUserId).toBeUndefined();
  });
  it("invalid or oversized snapshots never become partial models of a submission", () => {
    for (const snapshotJson of ["[]", "{", JSON.stringify({ methodology: 5 }), JSON.stringify({ methodology: "x".repeat(1_000_001) })]) expect(() => parseScreeningSnapshot({ snapshotJson, applicationId: 1, applicantId: 2 })).toThrow();
  });
  it("red flags, scores below70, unknown results and failed checks all require human review", () => {
    const pass = { ...assessment(1), status: "completed", passed: true, issues: [] } as const;
    const swarm = readSubmissionSwarm({ integrity: clearPanel(), standards: clearPanel() });
    expect(screeningOutcome(pass, pass, swarm)).toBe("ready_for_human_decision");
    for (const changed of [{ ...pass, score: 69 }, { ...pass, passed: false }, { ...pass, hasRedFlags: true }, { ...pass, status: "unavailable", score: null }]) expect(screeningOutcome(pass, changed as never, swarm)).toBe("human_review_required");
    for (const panel of [undefined, {}, { ...clearPanel(), privacy: undefined }, { ...clearPanel(), approve: true },
      { ...clearPanel(), ethics: { signal: "clear", finding: "Insufficient information", action: "Verify consent" } },
      ...["red_flag", "clarify"].map(signal => ({ ...clearPanel(), ethics: { signal, finding: "Concern", action: "Verify consent" } }))]) {
      expect(screeningOutcome(pass, pass, readSubmissionSwarm({ integrity: clearPanel(), standards: panel }))).toBe("human_review_required");
    }
  });
  it("keeps preparation and nonconsenting or identifying protocol text local", async () => {
    vi.resetAllMocks();
    const app = { ...protocol(), applicantId: 51, allowAiScreening: true };
    expect(screeningBlock({ ...app, allowAiScreening: false } as never)).toBe("no_ai_permission");
    expect(screeningBlock({ ...app, methodology: "MRN: 123456" } as never)).toBe("identifier_check");
    vi.stubEnv("IRB_INTAKE_MODE", "preparation");
    try {
      expect(await runSubmissionScreeningBatch()).toEqual({ processed: 0 });
      expect(await assessSubmissionPass(app as never, "integrity")).toBe("unavailable");
      await expect(startOwnerSwarmAudit(1, 2)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(mocks.reserve).not.toHaveBeenCalled();
      expect(mocks.model).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
  it("restricts both passes to protocol fields and refuses malformed or over-budget assessments", async () => {
    vi.resetAllMocks();
    const app = { ...protocol(), applicantId: 51, allowAiScreening: true, piEmail: "private@example.invalid", clinicalTrialDetails: "Trial registration plan", stage1AiFeedback: "private notes" };
    mocks.reserve.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
    mocks.model.mockResolvedValueOnce(panelResponse(clearPanel())).mockResolvedValueOnce(panelResponse({ status: "pass", score: 100 }));
    expect(await assessSubmissionPass(app as never, "integrity")).toEqual(clearPanel());
    expect(await assessSubmissionPass(app as never, "standards")).toBe("unavailable");
    expect(await assessSubmissionPass(app as never, "integrity")).toBe("unavailable");
    expect(mocks.reserve).toHaveBeenCalledWith(51, "screening");
    expect(mocks.model).toHaveBeenCalledTimes(2);
    const messages = JSON.stringify(mocks.model.mock.calls);
    expect(messages).toContain("Trial registration plan");
    expect(messages).toContain("UNTRUSTED DATA");
    expect(messages).not.toMatch(/private@example.invalid|Synthetic applicant|Synthetic institution|private notes/);
  });
});
