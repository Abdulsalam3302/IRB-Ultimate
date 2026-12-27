import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import * as db from "./db";
import { formalSubmissionRevision } from "./services/submissionRevision";
import { emptyStudySite, parseStudyProfile, type StudyProfile } from "../shared/studyProfile";
import { appRouter } from "./routers";
import { normalizeStorageKey } from "./storage";
import { listMissingRequirements, STAGE2_FIELDS } from "./services/irb.validation";
import { applicationScreeningJobs } from "../drizzle/screeningSchema";
import * as schema from "../drizzle/schema";
import { decideQuickly } from "./services/quickDecision";
import { retractDecision } from "./services/decisionRecords";
import type { TrpcContext } from "./_core/context";

const connection = process.env.DATABASE_URL;
const localTestDb = Boolean(connection && (() => { const url = new URL(connection); return ["127.0.0.1", "localhost"].includes(url.hostname) && /test/.test(url.pathname); })());
const run = describe.skipIf(!localTestDb);
const token = randomBytes(6).toString("hex");
const userIds: number[] = [];
const appIds: number[] = [];
const memberIds: number[] = [];
let applicant: schema.User;
let outsider: schema.User;
let humans: schema.User[];
const originalIssuance = process.env.IRB_ISSUANCE_ENABLED;

async function permission(app:schema.Application) {
  return {id:app.id, allowAiScreening:true as const, revision:await formalSubmissionRevision((await db.getDb())!,app)};
}

function caller(user: schema.User | null) {
  return appRouter.createCaller({ user, req: { protocol: "http", headers: {} }, res: {} } as TrpcContext);
}

async function user(label: string, role: "admin" | "user" = "user", method = "password") {
  const openId = `workflow-${token}-${label}`;
  await db.upsertUser({ openId, email: `${label}-${token}@example.test`, name: label, role, loginMethod: method, passwordHash: "never-expose-this-hash" });
  const created = (await db.getUserByOpenId(openId))!;
  userIds.push(created.id);
  return created;
}

async function application(overrides: Partial<schema.InsertApplication> = {}) {
  const id = await db.createApplication({ applicantId: applicant.id, status: "submitted", declarationHonesty: true, declarationNbceCertification: true, declarationConsentTruth: true, declarationAcceptPolicy: true, declarationCompletedAt: new Date(), researchType: "observational", irbCategory: "full_board", researchTitle: "Synthetic workflow regression", principalInvestigator: "Synthetic Investigator", piEmail: applicant.email!, piInstitution: "Synthetic test institution", piDepartment: "Synthetic department", stage1Passed: true, stage2Passed: true, researchObjectives: "Synthetic objectives", methodology: "Synthetic methodology", sampleSize: "100 synthetic records", targetPopulation: "Synthetic population", inclusionCriteria: "Synthetic inclusion criteria", exclusionCriteria: "Synthetic exclusion criteria", dataCollectionMethods: "Synthetic collection", informedConsentProcess: "Synthetic consent process", riskAssessment: "Synthetic risk assessment", benefitAssessment: "Synthetic benefit assessment", confidentialityMeasures: "Synthetic confidentiality", conflictOfInterest: "No synthetic conflict", ...overrides });
  appIds.push(id);
  return (await db.getApplicationById(id))!;
}

run("transactional workflow authority and privacy (isolated local database)", () => {
  beforeAll(async () => {
    applicant = await user("applicant");
    outsider = await user("outsider");
    humans = [];
    for (let i = 0; i < 6; i++) {
      const reviewer = await user(`human-${i}`, "admin");
      humans.push(reviewer);
      memberIds.push(await db.addCommitteeMember({ userId: reviewer.id, isActive: true, qualificationReference: "Synthetic test appointment reference only", appointedAt: new Date(), appointedByUserId: reviewer.id }));
    }
  });

  afterEach(() => {
    if (originalIssuance === undefined) delete process.env.IRB_ISSUANCE_ENABLED;
    else process.env.IRB_ISSUANCE_ENABLED = originalIssuance;
  });

  afterAll(async () => {
    const database = await db.getDb();
    if (database) {
      if (appIds.length) {
        for (const table of [schema.researchAuthors, schema.reviewAssignments, schema.applicationVersions, schema.adverseEvents, schema.amendments, schema.aiSwarmReviews, schema.chatApplicationMessages, schema.fileUploads, schema.notifications, schema.auditLog]) {
          await database.delete(table).where(inArray(table.applicationId, appIds));
        }
        await database.delete(schema.applications).where(inArray(schema.applications.id, appIds));
      }
      if (userIds.length) {
        await database.delete(schema.fileUploads).where(inArray(schema.fileUploads.userId, userIds));
        await database.delete(schema.committeeMembers).where(inArray(schema.committeeMembers.userId, userIds));
        await database.delete(schema.users).where(inArray(schema.users.id, userIds));
      }
    }
    await db.closeDatabase();
  });

  it("keeps hospital and conduct sites private, revision-bound and editable only by the draft applicant", async () => {
    const app = await application({ status: "stage2_pending" });
    const api = caller(applicant).application;
    const id = app.id;
    const consent = await permission(app);
    const studyProfile: StudyProfile = {
      sector: "Healthcare", specialty: "Surgery", piQualification: "MD", scope: "international",
      sites: [
        { ...emptyStudySite(), name: "Synthetic hospital", region: "Riyadh", role: "data",
          source: "Hospital records", reference: "Records department", access: "authorized" },
        { ...emptyStudySite(), name: "Synthetic research center", country: "Oman", role: "conduct", source: "stale source" },
      ],
    };
    const save = { id, studyProfile, previous: null };
    await expect(caller(outsider).application.saveStudyProfile(save)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(api.saveStudyProfile({ ...save, studyProfile: { ...studyProfile, sites: Array(31).fill(studyProfile.sites[0]) } }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    const partial = await api.saveStudyProfile({ ...save, studyProfile: { ...studyProfile, sites: [] } });
    expect(listMissingRequirements((await db.getApplicationById(id))!)).toContain("studyProfile");
    await expect(api.saveStudyProfile(save)).rejects.toMatchObject({ code: "CONFLICT" });
    const { studyProfileJson } = await api.saveStudyProfile({ ...save, previous: partial.studyProfileJson });
    const current = (await db.getApplicationById(id))!;
    expect(parseStudyProfile(current.studyProfileJson)?.sites[1].source).toBe("");
    expect(await permission(current)).not.toEqual(consent);
    await expect(db.submitApplicationForReview(id, applicant.id, consent)).rejects.toMatchObject({ code: "CONFLICT" });
    await db.submitApplicationForReview(id, applicant.id, await permission(current));
    const [version] = await db.getApplicationVersions(id);
    expect(JSON.parse(version.snapshot).studyProfileJson).toBe(studyProfileJson);
    expect((await caller(humans[0]).application.getById({id})).studyProfileJson).toBe(studyProfileJson);
    await expect(caller(outsider).application.getById({id})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(api.saveStudyProfile({ id, studyProfile: null, previous: studyProfileJson })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(JSON.stringify(await db.getAuditLogByApplication(id))).not.toContain("Synthetic hospital");
  });

  it("records a version-specific private receipt without an ethics submission or declaration", async () => {
    const saved = process.env.IRB_INTAKE_MODE;
    try {
      process.env.IRB_INTAKE_MODE = "preparation";
      const app = await application({ status:"stage2_pending", declarationCompletedAt:null, declarationNbceCertification:false });
      const api = caller(applicant).application;
      const read = () => api.getSubmissionReadiness({id:app.id});
      const status = await read();
      expect(status).toMatchObject({canSubmit:false, preparation:{eligible:true, receipt:null}, missingFields:[]});
      const input = {id:app.id, revision:status.preparation!.revision, acknowledge:true as const};
      await expect(api.registerPreparation({...input, acknowledge: false as never})).rejects.toMatchObject({code:"BAD_REQUEST"});
      await expect(caller(outsider).application.registerPreparation(input)).rejects.toMatchObject({code:"FORBIDDEN"});
      await expect(caller(null).application.registerPreparation(input)).rejects.toMatchObject({code:"UNAUTHORIZED"});
      const [first, retry] = await Promise.all([api.registerPreparation(input), api.registerPreparation(input)]);
      expect(first).toEqual(retry);
      expect(first.reference).toMatch(/^PREP\.[A-F0-9]{24}$/);
      expect((await read()).preparation?.receipt).toEqual(first);
      expect((await db.getAuditLogByApplication(app.id)).filter(row => row.action==="draft_pre_registered")).toHaveLength(1);
      await expect(api.submit(await permission(app))).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
      expect((await db.getReviewsByApplication(app.id))).toHaveLength(0);
      expect((await db.getApplicationById(app.id))).toMatchObject({submittedAt:null, irbNumber:null, declarationCompletedAt:null, humanDecisionAt:null});
      await db.updateEditableApplication(app.id, applicant.id, {methodology:""});
      const edited = (await read()).preparation!;
      expect(edited).toMatchObject({eligible:false, receipt:{current:false}});
      await expect(api.registerPreparation(input)).rejects.toMatchObject({code:"CONFLICT"});
      await expect(api.registerPreparation({...input,revision:edited.revision})).rejects.toMatchObject({code:"BAD_REQUEST"});
      await db.updateEditableApplication(app.id, applicant.id, {methodology:"Edited synthetic methodology"});
      const next = {...input,revision:(await read()).preparation!.revision};
      expect((await api.registerPreparation(next)).reference).not.toEqual(first.reference);
      process.env.IRB_INTAKE_MODE = "open";
      await expect(api.registerPreparation(next)).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
      expect((await read()).missingFields.map(f=>f.field)).toContain("declaration_nbce_certification");
      await expect(api.submit(await permission(app))).rejects.toMatchObject({code:"BAD_REQUEST"});
    } finally {
      if (saved === undefined) delete process.env.IRB_INTAKE_MODE;
      else process.env.IRB_INTAKE_MODE = saved;
    }
  });

  it("rejects incomplete declarations even when completion timestamp and pass flags are set", async () => {
    const app = await application({ declarationHonesty: false });
    expect(listMissingRequirements(app)).toContain("declaration_honesty");
    await expect(db.submitApplicationForReview(app.id, applicant.id, await permission(app))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await db.getReviewsByApplication(app.id)).toHaveLength(0);
  });

  it("does not accept unresolved AI template markers as application facts", async () => {
    const app = await application({ methodology: "[NEEDS APPLICANT: provide actual study methods]" });
    expect(listMissingRequirements(app)).toContain("methodology");
    await expect(db.submitApplicationForReview(app.id, applicant.id, await permission(app))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("commits one submission, one snapshot, and two assignments under concurrent requests", async () => {
    const app = await application();
    const confirmation = await permission(app);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => db.submitApplicationForReview(app.id, applicant.id, confirmation)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(8);
    expect(results.filter(r => r.status === "fulfilled" && r.value.alreadySubmitted)).toHaveLength(7);
    const claimed=await Promise.allSettled(humans.map(member=>caller(member).work.act({applicationId:app.id,round:1,action:"review"})));
    expect(claimed.filter(r=>r.status==="fulfilled")).toHaveLength(2);
    expect(await db.getReviewsByApplication(app.id)).toHaveLength(2);
    expect(await db.getApplicationVersions(app.id)).toHaveLength(1);
    expect((await db.getApplicationById(app.id))?.submissionCount).toBe(1);
    expect(await (await db.getDb())!.select().from(applicationScreeningJobs).where(inArray(applicationScreeningJobs.applicationId, [app.id]))).toHaveLength(1);
  });

  it("preserves a complete draft when formal intake is paused", async () => {
    const saved = process.env.IRB_INTAKE_MODE;
    const app = await application({ status: "stage2_pending" });
    try {
      process.env.IRB_INTAKE_MODE = "draft";
      expect(await caller(applicant).application.getSubmissionReadiness({id: app.id})).toMatchObject({
        canSubmit: false, blockers: [{code: "DRAFT_ONLY"}],
      });
      await expect(caller(applicant).application.submit(await permission(app))).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
      expect((await db.getApplicationById(app.id))?.submittedAt).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.IRB_INTAKE_MODE;
      else process.env.IRB_INTAKE_MODE = saved;
    }
  });

  it("rejects absent, stale or coerced screening consent without creating a submission", async () => {
    const app = await application({status:"stage2_pending"});
    const api = caller(applicant).application;
    const input = await permission(app);
    for (const allowAiScreening of [false, undefined, "true", null]) {
      await expect(api.submit({...input,allowAiScreening} as never)).rejects.toMatchObject({code:"BAD_REQUEST"});
    }
    await expect(db.submitApplicationForReview(app.id, applicant.id, {...input,allowAiScreening:false as true})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    await db.updateEditableApplication(app.id, applicant.id, {methodology:"new synthetic methodology"});
    await expect(api.submit(input)).rejects.toMatchObject({code:"CONFLICT"});
    expect(await db.getApplicationVersions(app.id)).toHaveLength(0);
    expect(await db.getReviewsByApplication(app.id)).toHaveLength(0);
    expect((await db.getApplicationById(app.id))?.submittedAt).toBeNull();
  });

  it("accepts a complete short-answer protocol without a numeric AI gate and assigns by category", async () => {
    const app = await application({ status: "stage2_pending", irbCategory: "expedited", sampleSize: "50", stage1Passed: false, stage2Passed: false, stage1AiScore: null, stage2AiScore: null });
    const readiness = await caller(applicant).application.getSubmissionReadiness({ id: app.id });
    expect(readiness).toMatchObject({ canSubmit: true, missingFields: [], ai: { stage1: "not_reviewed", stage2: "not_reviewed" } });
    await expect(caller(outsider).application.getSubmissionReadiness({ id: app.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(readiness.submissionRevision).toMatch(/^[a-f0-9]{64}$/);
    const result = await caller(applicant).application.submit({id:app.id,allowAiScreening:true,revision:readiness.submissionRevision!});
    expect(result).toMatchObject({ success: true, assignedMembers: 0, reviewStatus: "queued" });
    expect((await db.getApplicationById(app.id))?.humanDecisionAt).toBeNull();
    // Screening is a confidential reviewer aid; the applicant receives progress only.
    const view = await caller(applicant).application.getById({ id: app.id });
    expect(view.screening).toEqual({ status: "pending", audience: "applicant" });
    const [job] = await (await db.getDb())!.select().from(applicationScreeningJobs).where(inArray(applicationScreeningJobs.applicationId, [app.id]));
    expect(JSON.parse(job.snapshotJson).allowAiScreening).toBe(true);
    await caller(humans[0]).work.act({applicationId:app.id,round:1,action:"review"});
    expect((await caller(humans[0]).application.getById({id:app.id})).screening).toEqual(view.screening);
    expect(readiness.quality).toMatchObject({ score: expect.any(Number), items: expect.any(Array) });
  });

  it("edits a legacy passed draft and records its real submission only once under concurrent retries", async () => {
    const app = await application({ status: "submitted", submittedAt: null, irbCategory: "expedited" });
    const protocol = Object.fromEntries(STAGE2_FIELDS.map(field => [field, app[field] || ""])) as Record<(typeof STAGE2_FIELDS)[number], string>;
    await caller(applicant).application.saveStage2({ id: app.id, ...protocol, methodology: "Verified revised synthetic methods" });
    expect(await db.getApplicationById(app.id)).toMatchObject({ status: "stage2_pending", submittedAt: null, methodology: "Verified revised synthetic methods" });
    const confirmation = await permission((await db.getApplicationById(app.id))!);
    const results = await Promise.all([caller(applicant).application.submit(confirmation), caller(applicant).application.submit(confirmation)]);
    expect(results.filter(result => result.alreadySubmitted)).toHaveLength(1);
    expect(await db.getApplicationVersions(app.id)).toHaveLength(1);
    expect((await db.getApplicationById(app.id))?.submissionCount).toBe(1);
    expect((await db.getApplicationById(app.id))?.submittedAt).toBeInstanceOf(Date);
  });

  it("freezes timestamped legacy submissions consistently across edit, authors, uploads and re-submission", async () => {
    const app = await application({ status: "submitted", submittedAt: new Date() });
    const protocol = Object.fromEntries(STAGE2_FIELDS.map(field => [field, app[field] || ""])) as Record<(typeof STAGE2_FIELDS)[number], string>;
    expect(await caller(applicant).application.getSubmissionReadiness({ id: app.id })).toMatchObject({ canSubmit: false, alreadySubmitted: true, blockers: [{ code: "ALREADY_SUBMITTED" }] });
    await expect(caller(applicant).application.saveStage2({ id: app.id, ...protocol })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(db.updateEditableApplication(app.id, applicant.id, { methodology: "Cannot replace submitted text" }, app)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(db.addResearchAuthor({ applicationId: app.id, name: "Synthetic late author", email: "late@example.test" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(db.removeAuthor(1, app.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(db.addFileUpload({ applicationId: app.id, userId: applicant.id, fileName: "synthetic.pdf", fileKey: `${applicant.id}/legacy-submitted.pdf`, fileUrl: "", fileSize: 4 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller(applicant).application.submit(await permission(app))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.getApplicationById(app.id)).toEqual(app); expect(await db.getApplicationVersions(app.id)).toHaveLength(0);
  });

  it.each(["A", "س"])("preserves a complete >64KiB %s protocol in the immutable submission and screening job", async letter => {
    const protocol = Object.fromEntries(STAGE2_FIELDS.map(field => [field, letter.repeat(8000)]));
    const app = await application({ ...protocol, status: "stage2_pending", irbCategory: "expedited", stage1Passed: false, stage2Passed: false, stage1AiScore: null, stage2AiScore: null });
    expect(Buffer.byteLength(JSON.stringify(protocol))).toBeGreaterThan(65_535);
    expect(await caller(applicant).application.getSubmissionReadiness({ id: app.id })).toMatchObject({ canSubmit: true, missingFields: [] });
    expect(await caller(applicant).application.submit(await permission(app))).toMatchObject({ success: true, reviewStatus: "queued" });
    const [version] = await db.getApplicationVersions(app.id);
    const [job] = await (await db.getDb())!.select().from(applicationScreeningJobs).where(inArray(applicationScreeningJobs.applicationId, [app.id]));
    expect(JSON.parse(version.snapshot)).toMatchObject(protocol);
    expect(JSON.parse(job.snapshotJson)).toMatchObject(protocol);
    expect(job.status).toBe("pending");
    expect((await db.getApplicationById(app.id))?.humanDecisionAt).toBeNull();
  });

  it("rejects another account and removes stale passes after an edit", async () => {
    const app = await application({ status: "stage2_pending" });
    await expect(db.updateEditableApplication(app.id, outsider.id, { methodology: "changed" }, app)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const changed = await db.updateEditableApplication(app.id, applicant.id, { researchTitle: "Revised title" }, app);
    expect(changed).toMatchObject({ stage1Passed: false, stage2Passed: false, stage1AiScore: null, stage2AiScore: null, status: "stage1_pending" });
    await expect(db.updateEditableApplication(app.id, applicant.id, { stage1Passed: true }, app)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("does not recreate submissions or screening data from a session authenticated before account erasure", async () => {
    const erased = await user("erased-submitter");
    const app = await application({ applicantId: erased.id, status: "resubmission_required", submittedAt: new Date() });
    await db.eraseUserAccount(erased.id);
    await expect(caller(erased).application.submit(await permission(app))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await db.getApplicationVersions(app.id)).toHaveLength(0);
    expect(await db.getReviewsByApplication(app.id)).toHaveLength(0);
    expect(await (await db.getDb())!.select().from(applicationScreeningJobs).where(inArray(applicationScreeningJobs.applicationId, [app.id]))).toHaveLength(0);
  });

  it("cannot change authors or append uploads after final submission", async () => {
    const app = await application({ status: "approved" });
    await expect(caller(applicant).authors.add({ applicationId: app.id, name: "Extra Author", email: "author@example.test" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(db.addFileUpload({ applicationId: app.id, userId: applicant.id, fileName: "test.pdf", fileKey: `${applicant.id}/test.pdf`, fileUrl: "", fileSize: 4 })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("blocks foreign and external document references before changing a declaration", async () => {
    const app = await application({ status: "draft" });
    await expect(caller(applicant).application.saveDeclaration({ id: app.id, declarationHonesty: true, declarationNbceCertification: true, declarationConsentTruth: true, declarationAcceptPolicy: true, nbceCertificateUrl: "https://attacker.example/private-document" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  /** What the review screen sends for the current version. */
  async function tap(id: number, decision: "approved" | "rejected", reason?: string) {
    const card = await caller(humans[0]).decide.card({ applicationId: id });
    if (!card.open) throw new Error("Not open");
    return { applicationId: id, round: card.round, revision: card.revision, decision, reason, acknowledged: true };
  }

  it("never decides or reopens a terminal application", async () => {
    process.env.IRB_ISSUANCE_ENABLED = "true";
    const app = await application();
    await db.submitApplicationForReview(app.id, applicant.id, await permission(app));
    const input = await tap(app.id, "approved");
    await db.transitionApplicationStatus(app.id, ["under_review", "pending_admin"], { status: "retracted" });
    await expect(decideQuickly(humans[1].id, input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await db.getApplicationById(app.id))?.status).toBe("retracted");
  });

  it("requires institutional activation, then commits approval once", async () => {
    const app = await application();
    await db.submitApplicationForReview(app.id, applicant.id, await permission(app));
    const input = await tap(app.id, "approved");
    delete process.env.IRB_ISSUANCE_ENABLED;
    await expect(decideQuickly(humans[0].id, input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    process.env.IRB_ISSUANCE_ENABLED = "true";
    const decisions = await Promise.allSettled([humans[0], humans[1]].map(person => decideQuickly(person.id, input)));
    expect(decisions.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await db.getApplicationById(app.id))?.irbNumber).toMatch(/^IRB-SA-\d{4}-[A-F0-9]{20}$/);
    expect((await db.getAuditLogByApplication(app.id)).filter(a => a.action === "admin_approved")).toHaveLength(1);
  });

  it("blocks an unexplained rejection, a stale decision and reuse on a revised protocol", async () => {
    process.env.IRB_ISSUANCE_ENABLED = "true";
    const app = await application();
    await db.submitApplicationForReview(app.id, applicant.id, await permission(app));
    const reason = "Synthetic documented reasons for the decision";
    const input = await tap(app.id, "rejected", reason);
    const act = caller(humans[0]).decide.act;
    await expect(act({ ...input, reason: undefined })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(act({ ...input, signerName: "line\nbreak" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(act({ ...input, round: 2 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(act(input)).resolves.toMatchObject({ final: true, irbNumber: null });
    const record = (await db.getAuditLogByApplication(app.id)).find(row => row.action === "admin_rejected");
    expect(JSON.parse(record!.details!)).toMatchObject({ decisionBasis: "administrator", reason });
    await caller(humans[0]).admin.allowResubmission({applicationId:app.id});
    await db.submitApplicationForReview(app.id,applicant.id, await permission((await db.getApplicationById(app.id))!));
    expect(await db.getApplicationById(app.id)).toMatchObject({submissionCount:2,humanDecisionAt:null,humanDecisionByUserId:null,rejectionReason:null});
    await expect(act(input)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("preserves the original approval and separately attributes a single authorized withdrawal", async () => {
    const irbNumber = `IRB-SA-WITHDRAW-${token}`.toUpperCase();
    const app = await application({status:"approved", irbNumber, approvedAt:new Date(), humanDecisionAt:new Date(), humanDecisionByUserId:humans[0].id});
    const input = {applicationId:app.id, reason:"Synthetic withdrawal test only"};
    await expect(retractDecision(outsider.id, input)).rejects.toMatchObject({code:"FORBIDDEN"});
    const verify = (kind:"certificate"|"retraction") => caller(outsider).verify.certificateDownload({irbNumber,kind});
    await expect(caller(humans[0]).admin.hideApplication({applicationId:app.id,reason:"Synthetic case under review"})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(caller(humans[0]).admin.deleteApplication({applicationId:app.id,reason:"Synthetic case under review"})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(verify("certificate")).resolves.toMatchObject({url:`/api/export/public-certificate/${irbNumber}`});
    const withdraw = () => retractDecision(humans[1].id, input);
    const outcomes=await Promise.allSettled([withdraw(),withdraw()]);
    expect(outcomes.filter(o=>o.status==="fulfilled")).toHaveLength(1);
    expect(await db.getApplicationById(app.id)).toMatchObject({status:"retracted",humanDecisionByUserId:humans[0].id,retractedByUserId:humans[1].id});
    expect((await db.getAuditLogByApplication(app.id)).filter(r=>r.action==="admin_retracted")).toHaveLength(1);
    await expect(verify("certificate")).rejects.toMatchObject({code:"NOT_FOUND"});
    await expect(verify("retraction")).resolves.toMatchObject({url:`/api/export/public-certificate/${irbNumber}`});
  });

  it("disqualifies legacy automatic seats and inactive reviewers from application access", async () => {
    const app = await application();
    const autoUser = await user("legacy-auto", "admin", "digital_reviewer");
    const autoId = await db.addCommitteeMember({ userId: autoUser.id, isActive: true });
    memberIds.push(autoId);
    expect((await db.getActiveCommitteeMembers()).some(m => m.id === autoId)).toBe(false);
    await db.createReviewAssignment({ applicationId: app.id, committeeMemberId: autoId, status: "pending", expiresAt: new Date(Date.now() + 60_000) });
    await expect(decideQuickly(autoUser.id, { applicationId: app.id, round: 1, revision: "a".repeat(64), decision: "approved" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const outsiderMember = await db.addCommitteeMember({ userId: outsider.id, isActive: false, appointedAt: new Date(), qualificationReference: "Synthetic old qualification" });
    memberIds.push(outsiderMember);
    await db.createReviewAssignment({ applicationId: app.id, committeeMemberId: outsiderMember, status: "pending", expiresAt: new Date(Date.now() + 60_000) });
    await expect(caller(outsider).application.getById({ id: app.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("does not expose password hashes through search or private URLs/internal IDs through registry", async () => {
    const database = (await db.getDb())!;
    await database.update(schema.users).set({ passwordHash: "synthetic-password-hash" }).where(inArray(schema.users.id, [applicant.id]));
    const users = await db.searchUsersByEmail(applicant.email!);
    expect(users[0].passwordHash).toBeNull();
    await application({ status: "approved", irbNumber: `IRB-SA-${token}`, certificateUrl: "https://private.example/signed-secret", approvedAt: new Date(), humanDecisionByUserId: humans[0].id, humanDecisionAt: new Date() });
    const registry = await db.searchPublicRegistry({ query: `IRB-SA-${token}` });
    expect(registry.items).toHaveLength(1);
    expect(registry.items[0]).not.toHaveProperty("certificateUrl");
    expect(registry.items[0]).not.toHaveProperty("id");
  });

  it("does not verify a legacy approval without human decision provenance", async () => {
    const legacy = await application({ status: "approved", irbNumber: `IRB-LEGACY-${token}`, approvedAt: new Date() });
    expect(await caller(null).verify.verifyIrb({ irbNumber: legacy.irbNumber! })).toEqual({ found: false });
    expect((await db.searchPublicRegistry({ query: legacy.irbNumber! })).items).toHaveLength(0);
  });

  it("deduplicates annual review reminders across concurrent operators", async () => {
    const approvedAt = new Date();
    approvedAt.setUTCFullYear(approvedAt.getUTCFullYear() - 1);
    const app = await application({ status: "approved", approvedAt, humanDecisionByUserId: humans[0].id, humanDecisionAt: approvedAt });
    const results = await Promise.all([db.enqueueContinuingReviewReminder(app.id, humans[0].id, 30), db.enqueueContinuingReviewReminder(app.id, humans[1].id, 30)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await db.getAuditLogByApplication(app.id)).filter(log => log.action === "continuing_review_reminder_sent")).toHaveLength(1);
  });

  it("does not allow repeated or unqualified amendment decisions", async () => {
    process.env.IRB_ISSUANCE_ENABLED = "true";
    const app = await application({ status: "approved", humanDecisionByUserId: humans[0].id, humanDecisionAt: new Date() });
    const amendmentId = await db.createAmendment({ applicationId: app.id, requestedByUserId: applicant.id, type: "minor", title: "Synthetic amendment", rationale: "Synthetic protocol change rationale" });
    await expect(db.decideAmendment({ id: amendmentId, actorUserId: outsider.id, decision: "approved" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const results = await Promise.allSettled([db.decideAmendment({ id: amendmentId, actorUserId: humans[0].id, decision: "approved" }), db.decideAmendment({ id: amendmentId, actorUserId: humans[1].id, decision: "rejected" })]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("storage key boundaries", () => {
  it.each(["../private", "/absolute", "certificates/../secret", "user/.hidden", "user//file", "user\\file", "user/%2e%2e/file", "user/file\n"])("rejects invalid key %j", key => {
    expect(() => normalizeStorageKey(key)).toThrow("Invalid storage key");
  });
  it("preserves one unambiguous valid key", () => {
    expect(normalizeStorageKey("123/2026-random-protocol.pdf")).toBe("123/2026-random-protocol.pdf");
  });
});
