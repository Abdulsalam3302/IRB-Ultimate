import { workRouter, actOnWork } from "./services/committeeWork";
import { memberStatisticsRouter } from "./services/memberStatistics";
import { institutionPrefix } from "../shared/institutions";
import { assertCommitteeOpen, institutionRouter } from "./services/institutions";
import { accountRouter } from "./services/emailVerification";
import { mailboxSchema } from "./email/address";
import { clientIpKey } from "./_core/security";
import { blindApplication, blindVersion } from "./services/decisionPrivacy";
import { certificateRegisterRouter } from "./services/certificateRegister";
import { chairRouter } from "./services/chair";
import { canOfferExpedited } from "./services/expeditedEligibility";
import { recordsAssessment } from "./services/chairRules";
import { studyProfileSchema, type StudyProfile } from "../shared/studyProfile";
import { governanceRouter, revokeAdministrator, revokeAdministratorInput, seniorProcedure, appointmentInput, appoint, permitRevision, qualified, canReviewAppeal, assignedReviews } from "./services/governance";
import { canEditApplication, type ApplicationEditState } from "../shared/applicationWorkflow";
import { safeLogError } from "./_core/safeLog";
import { randomBytes } from "node:crypto";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, protectedProcedure, staffProcedure, adminProcedure, aiProcedure, ownerProcedure, isPlatformOwner, router } from "./_core/trpc";
import { assertStaffMfa, staffMfaRequired } from "./_core/staffAuth";
import { inspectLlmBudget, reserveLlmCall } from "./_core/budget";
import { ENV } from "./_core/env";
import { sdk } from "./_core/sdk";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import * as db from "./db";
import { runStage1AiReview, runStage2AiReview, aiAutoCompleteFields, aiResolveField, aiFixAllComments, calculateSampleSize, aiEnhanceStage1Fields } from "./aiReview";
import { startOwnerSwarmAudit } from "./services/ownerSwarmAudit";
import { hasDecisionProvenance } from "./certificateV2";
import { saveDecisionCopy } from "./services/decisionArchive";
import { notifyOwner } from "./_core/notification";
import { runApplicationStageReview } from "./services/applicationStageReview";
import { mailAdminRouter } from "./email/adminRouter";
import { chatApplicationTurn } from "./services/chatApplication.service";
import { formalScreeningQueue, applicantScreeningView, currentScreeningJob, decodeSubmissionScreening, wakeSubmissionScreeningWorker } from "./services/submissionScreening";
import { reassignExpiredReviews } from "./services/reviewSla";
import { ownerStatistics } from "./services/ownerStatistics";
import { advisoryEnabled, draftOnly as intakeIsRestricted } from "./services/intake";
import { advisoryQueue, advisoryStatus, submitAdvisory, respondAdvisory } from "./services/advisory";
import { announceDecision } from "./services/announceDecision";
import { decideRouter } from "./services/decisionRouter";
import { committeeVote } from "../shared/committeeVote";
import { screeningConsent } from "../shared/submissionConsent";
import { formalSubmissionRevision } from "./services/submissionRevision";
import { preparationStatus, registerPreparation } from "./services/preparation";
import { getSubmissionReadiness } from "./services/submissionReadiness";
import { IRB_REQUIREMENTS } from "./services/irb.validation";
import { assertStorageBinding, storagePut } from "./storage";
import { reserveStorageUpload, expediteStorageCleanup } from "./services/storageDeletion";
import { scanUploadedFile } from "./services/uploadScanner";
import { assertUploadArchiveSafe } from "./services/uploadArchiveGuard";
import { appendUploadChunk, consumeUploadChunks } from "./services/uploadChunks";
import type { TrpcContext } from "./_core/context";
import * as emailService from "./emailService";
import { searchLiterature } from "./literature";
import { protectModelText } from "./_core/modelPrivacy";
import { classifyUa, resolveCoarseGeo } from "./_core/analyticsGeo";
import { analyticsPath } from "@shared/publicPaths";
import { auditPage, exportReport, intakeMetrics, operationsQueue, performanceReport } from "./services/oversight";
import { CERT_DOWNLOAD_TTL_SEC } from "@shared/const";
import { IRB_NUMBER_PATTERN, publicCertificatePath } from "@shared/verification";


// ─── Shared access helpers ──────────────────────────────────────────────────
async function submissionRevision(app: import("../drizzle/schema").Application) {
  if (intakeIsRestricted() || !canEditApplication(app)) return null;
  const reader = await db.getDb();
  if (!reader) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return formalSubmissionRevision(reader, app);
}

// One viewer policy for protocols and attached files. A vote or an unexpired
// assignment cannot carry access into an appeal or a reopened draft.
export async function loadApplicationForViewer(ctx: { user: { id: number; role: string; authLevel?: string } }, applicationId: number) {
  const app = await db.getApplicationById(applicationId);
  if (!app) throw new TRPCError({ code: "NOT_FOUND", message: "Application not found" });
  if (app.applicantId === ctx.user.id) return app;
  assertStaffMfa(ctx.user);
  if (ctx.user.role === "admin") return app;
  const member = await db.getCommitteeMemberByUserId(ctx.user.id);
  if (member && qualified(member) && app.submittedAt) {
    if (["under_review","pending_admin"].includes(app.status)) {
      if (member.isSenior) return app;
      const reviews = await db.getReviewsByApplication(applicationId, true);
      if (reviews.some(r => r.committeeMemberId === member.id && r.status !== "expired" && r.expiresAt.getTime() > Date.now())) return app;
    } else if (member.isSenior && app.status === "approved" && app.humanDecisionAt && app.humanDecisionByUserId) return app;
    else if (member.isSenior && ["rejected", "permanently_rejected"].includes(app.status)
        && await canReviewAppeal(ctx.user.id, applicationId)) return app;
  }
  throw new TRPCError({ code: "FORBIDDEN" });
}

// SA-04: URL fields submitted by applicants must be limited to safe shapes.
// We accept:
//   - server-relative /uploads/... or /api/... keys
//   - absolute http:// or https:// links (http kept for dev/localhost; in
//     prod the CSP + httpOnly cookies block any active-content abuse)
// Reject javascript:, data:, file:, vbscript:, blob:, plus control chars
// (newlines / NULs) that header-inject. URL parser does the heavy lifting
// so we don't have to maintain a fragile regex.
const uploadedUrl = z
  .string()
  .max(2048)
  .refine(s => {
    if (!s) return true;
    // Reject control chars (NUL / tab / newlines / DEL) — used for
    // header-injection and log poisoning. Codepoint scan instead of a
    // regex so the source file stays ASCII-clean.
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x20 || c === 0x7f) return false;
    }
    // Server-relative paths.
    if (s.startsWith("/uploads/") || s.startsWith("/api/")) return true;
    // Anything else must parse as a URL with an http(s) protocol + host.
    try {
      const u = new URL(s);
      return (u.protocol === "http:" || u.protocol === "https:") && !!u.host;
    } catch {
      return false;
    }
  }, { message: "URL must be a /uploads/ path or http(s):// link" });

async function assertOwnedUploadReferences(userId: number, applicationId: number, urls: Array<string | undefined>) {
  for (const url of urls.filter((value): value is string => Boolean(value))) {
    const file = await db.getFileUploadByUrl(url);
    if (!file || file.userId !== userId || (file.applicationId !== null && file.applicationId !== applicationId)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Documents must be uploaded through this account for this application." });
    }
    if (file.applicationId === null && !(await db.bindOwnedUpload(file.id, userId, applicationId))) throw new TRPCError({ code: "CONFLICT", message: "Document was attached to another application. Upload it again for this application." });
  }
}

function supplementaryUploadUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = z.array(z.object({ name: z.string().max(512), url: uploadedUrl })).max(25).parse(JSON.parse(raw));
    return parsed.map(file => file.url);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Supplementary documents must be a valid list of uploaded files." });
  }
}

function assertApplicantCanEdit(app: ApplicationEditState): void {
  if (!canEditApplication(app)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This application can no longer be edited at this stage.",
    });
  }
}

// File upload limits
const UPLOAD_MAX_BYTES = 15 * 1024 * 1024; // 15 MB per file
const UPLOAD_ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const UPLOAD_EXTENSIONS: Record<string, string[]> = {
  "application/pdf": ["pdf"], "image/png": ["png"], "image/jpeg": ["jpg", "jpeg"],
  "image/gif": ["gif"], "image/webp": ["webp"], "text/plain": ["txt"], "text/csv": ["csv"],
  "application/msword": ["doc"], "application/vnd.ms-excel": ["xls"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
};
const FILENAME_SAFE_RE = /[^A-Za-z0-9._-]+/g;
function sanitizeUploadFileName(input: string): string {
  const sanitized = input.trim().replace(FILENAME_SAFE_RE, "_").replace(/^[_\.]+/, "");
  if (sanitized.length <= 160) return sanitized || "file";
  const dot = sanitized.lastIndexOf(".");
  const extension = dot > 0 ? sanitized.slice(dot) : "";
  return sanitized.slice(0, 160 - extension.length) + extension;
}

// SA-27: magic-byte validation — the declared Content-Type is attacker
// controlled, so verify the actual file signature before storing. Text
// types have no signature; for those we reject NUL bytes (binary smuggled
// as text) and leading active-content markers.
function matchesMagicBytes(buffer: Buffer, contentType: string): boolean {
  const startsWith = (sig: number[], offset = 0) =>
    buffer.length >= offset + sig.length &&
    sig.every((b, i) => buffer[offset + i] === b);

  switch (contentType) {
    case "application/pdf":
      return startsWith([0x25, 0x50, 0x44, 0x46]); // %PDF
    case "image/png":
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith([0xff, 0xd8, 0xff]);
    case "image/gif":
      return startsWith([0x47, 0x49, 0x46, 0x38]); // GIF8
    case "image/webp":
      return startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8); // RIFF….WEBP
    case "application/msword":
    case "application/vnd.ms-excel":
      // Legacy OLE compound file
      return startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      // OOXML = ZIP container
      return startsWith([0x50, 0x4b, 0x03, 0x04]);
    case "text/plain":
    case "text/csv": {
      const head = buffer.subarray(0, Math.min(buffer.length, 8192));
      if (head.includes(0)) return false; // binary payload disguised as text
      const lead = head.toString("utf8", 0, Math.min(head.length, 256)).trimStart().toLowerCase();
      return !lead.startsWith("<!doctype") && !lead.startsWith("<html") &&
        !lead.startsWith("<script") && !lead.startsWith("<svg") && !lead.startsWith("<?xml");
    }
    default:
      return false;
  }
}

// Cap co-investigators per application — unbounded rows are a storage /
// export-bloat vector, and no legitimate study lists more than this.
const MAX_AUTHORS_PER_APPLICATION = 25;

// ─── Application Router ─────────────────────────────────────────────────────

async function requireEditableUpload(user: NonNullable<TrpcContext["user"]>, applicationId: number) {
  const app = await db.getApplicationById(applicationId);
  if (!app) throw new TRPCError({ code: "NOT_FOUND", message: "Application not found" });
  if (app.applicantId !== user.id) {
    if (user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
    assertStaffMfa(user);
  }
  assertApplicantCanEdit(app);
}

const previousStudyProfile = z.string().max(100_000).nullable();

function studyProfileChange(current: string | null, previous: string | null | undefined, value: StudyProfile | null) {
  if ((current ?? null) !== previous)
    throw new TRPCError({ code: "CONFLICT", message: "Study sites changed. Reload the application before editing them." });
  if (!value) return null;
  // A site used only for analysis must not retain a hidden data source after a role change.
  return JSON.stringify({ ...value, sites: value.sites.map(site => site.role === "conduct" ? { ...site, source: "" } : site) });
}

const applicationRouter = router({
  // The committee is part of the draft. Submission rechecks it and then locks it.
  setCommittee: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), institutionId: z.number().int().positive().nullable() }).strict())
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app || app.applicantId !== ctx.user.id) throw new TRPCError({ code: "NOT_FOUND" });
      const reader = await db.getDb();
      if (!reader) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
      await assertCommitteeOpen(reader, input.institutionId);
      const saved = await db.updateEditableApplication(input.id, ctx.user.id, { institutionId: input.institutionId });
      return { success: true, institutionId: saved.institutionId };
    }),

  saveStudyProfile: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(), studyProfile: studyProfileSchema.nullable(), previous: previousStudyProfile,
    }).strict())
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app || app.applicantId !== ctx.user.id) throw new TRPCError({ code: "NOT_FOUND" });
      assertApplicantCanEdit(app);
      const studyProfileJson = studyProfileChange(app.studyProfileJson, input.previous, input.studyProfile);
      await db.updateEditableApplication(input.id, ctx.user.id, { studyProfileJson }, app);
      return { success: true, studyProfileJson };
    }),

  create: protectedProcedure
    .input(z.object({
      intakeChannel: z.enum(["traditional", "chatbot"]).optional(),
      institutionId: z.number().int().positive().optional(),
    }).optional())
    .mutation(async ({ ctx, input }) => {
    if (input?.institutionId) {
      const reader = await db.getDb();
      if (!reader) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
      await assertCommitteeOpen(reader, input.institutionId);
    }
    // Cap open drafts per user so a script can't insert unbounded
    // applications + audit rows (the general limiter alone allows ~200/min).
    const MAX_OPEN_DRAFTS = parseInt(process.env.MAX_OPEN_DRAFTS_PER_USER ?? "25", 10);
    const mine = await db.getApplicationsByApplicant(ctx.user.id);
    const openDrafts = mine.filter(a =>
      ["draft", "declaration_pending", "stage1_pending", "stage1_failed", "stage2_pending", "stage2_failed"].includes(a.status),
    ).length;
    if (openDrafts >= MAX_OPEN_DRAFTS) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: `You have ${openDrafts} unfinished applications. Please submit or delete some before starting a new one.`,
      });
    }
    const intakeChannel = input?.intakeChannel === "chatbot" ? "chatbot" : "traditional";
    const id = await db.createApplication({
      applicantId: ctx.user.id,
      status: "draft",
      intakeChannel,
      institutionId: input?.institutionId ?? null,
    });
    await db.addAuditLog({
      applicationId: id,
      userId: ctx.user.id,
      action: "application_created",
      details: intakeChannel === "chatbot" ? "New chatbot application draft created" : "New application draft created",
    });
    return { id };
  }),

  getById: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const app = await loadApplicationForViewer(ctx, input.id);
      const applicant = await db.getUserById(app.applicantId);
      const authors = await db.getAuthorsByApplication(input.id);
      const job = await currentScreeningJob(input.id);
      const screening = job && decodeSubmissionScreening(job);
      const signer = app.applicantId !== ctx.user.id && ["under_review", "pending_admin"].includes(app.status)
        ? await db.getCommitteeMemberByUserId(ctx.user.id) : null;
      const canRecord = signer && qualified(signer) && (signer.isSenior || ctx.user.role === "admin");
      const standard = canRecord && canOfferExpedited(app, screening?.route, 0);
      const assessRecords = canRecord && !standard && isPlatformOwner(ctx.user) && job &&
        (screening?.route === "attention" || screening?.route === "standard") &&
        await db.chairRecordsPlan(app, signer, job);
      const unobstructed = (standard || assessRecords) &&
        !(await db.getReviewsByApplication(app.id)).some(review => review.status === "rejected");
      // Only the owner can see cross-application AI findings. The owner's own
      // application always has the same progress-only view as any applicant.
      return { ...blindApplication(app), decisionVerified: hasDecisionProvenance(app), applicantName: applicant?.name, applicantEmail: applicant?.email, authors,
        submissionRevision: app.applicantId === ctx.user.id ? await submissionRevision(app) : null,
        ...(canRecord ? { decisionRoute: screening?.route ?? "blocked" as const,
          approvalPlan: { mayExpedite: !!(standard && unobstructed),
            ...(assessRecords && unobstructed && { recordsReview: true }) } } : {}),
        screening: app.applicantId !== ctx.user.id && isPlatformOwner(ctx.user) ? screening : applicantScreeningView(screening) };
    }),

  myApplications: protectedProcedure.query(async ({ ctx }) => {
    const rows = await db.getApplicationsByApplicant(ctx.user.id);
    return rows.map(app => ({ ...blindApplication(app), decisionVerified: hasDecisionProvenance(app) }));
  }),

  // Alias for older SPA builds / fallbacks when chatApplication.* is missing.
  sendChatMessage: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      messages: z.array(z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })).max(16),
      lang: z.enum(["ar", "en"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      return chatApplicationTurn({
        applicationId: input.applicationId,
        userId: ctx.user.id,
        messages: input.messages,
        langHint: input.lang,
      });
    }),

  // Phase 0: Save Declaration
  saveDeclaration: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      declarationHonesty: z.boolean(),
      declarationNbceCertification: z.boolean(),
      declarationConsentTruth: z.boolean(),
      declarationAcceptPolicy: z.boolean(),
      nbceCertificateUrl: uploadedUrl.optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);
      await assertOwnedUploadReferences(ctx.user.id, input.id, [input.nbceCertificateUrl]);

      // All declarations must be true
      if (!input.declarationHonesty || !input.declarationNbceCertification || !input.declarationConsentTruth || !input.declarationAcceptPolicy) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "All declarations must be accepted to proceed" });
      }

      // Don't regress the application to "declaration_pending" if it has
      // already moved past Phase 0 — preserves the in-flight workflow.
      const shouldRegressStatus = app.status === "draft" || app.status === "declaration_pending";
      await db.updateEditableApplication(input.id, ctx.user.id, {
        declarationHonesty: input.declarationHonesty,
        declarationNbceCertification: input.declarationNbceCertification,
        declarationConsentTruth: input.declarationConsentTruth,
        declarationAcceptPolicy: input.declarationAcceptPolicy,
        nbceCertificateUrl: input.nbceCertificateUrl || null,
        declarationCompletedAt: new Date(),
        ...(shouldRegressStatus ? { status: "declaration_pending" as const } : {}),
      }, app);

      await db.addAuditLog({
        applicationId: input.id,
        userId: ctx.user.id,
        action: "declaration_completed",
        details: "Phase 0 declaration of honesty and consent completed",
      });

      return { success: true };
    }),

  // Stage 1: Save research type info with research-type-specific fields
  saveStage1: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      studyProfile: studyProfileSchema.nullable().optional(),
      previousStudyProfile: previousStudyProfile.optional(),
      researchType: z.enum(IRB_REQUIREMENTS.studyTypes),
      irbCategory: z.enum(IRB_REQUIREMENTS.irbCategories),
      researchTitle: z.string().trim().min(1).max(2000),
      principalInvestigator: z.string().max(255),
      piEmail: mailboxSchema,
      piInstitution: z.string().max(255),
      piDepartment: z.string().max(255),
      fundingSource: z.string().max(255).optional(),
      estimatedDuration: z.string().max(128).optional(),
      questionnaireFileUrl: uploadedUrl.optional(),
      retrospectiveDataSource: z.string().max(20_000).optional(),
      clinicalTrialDetails: z.string().max(20_000).optional(),
      supplementaryFilesJson: z.string().max(20_000).optional(),
      labHeadApproval: z.boolean().optional(),
      labHeadName: z.string().max(255).optional(),
      labHeadEmail: z.string().max(320).optional(),
      labHeadPhone: z.string().max(64).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);
      await assertOwnedUploadReferences(ctx.user.id, input.id, [input.questionnaireFileUrl, ...supplementaryUploadUrls(input.supplementaryFilesJson)]);

      if (input.researchType === "survey_questionnaire" && !input.questionnaireFileUrl) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Questionnaire file is required for Survey/Questionnaire research type" });
      }
      if (input.researchType === "retrospective" && !input.retrospectiveDataSource) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Data source is required for Retrospective Study research type" });
      }

      const profile = input.studyProfile === undefined ? {} : {
        studyProfileJson: studyProfileChange(app.studyProfileJson, input.previousStudyProfile, input.studyProfile),
      };
      await db.updateEditableApplication(input.id, ctx.user.id, {
        ...profile,
        researchType: input.researchType as any,
        irbCategory: input.irbCategory as any,
        researchTitle: input.researchTitle,
        principalInvestigator: input.principalInvestigator,
        piEmail: input.piEmail,
        piInstitution: input.piInstitution,
        piDepartment: input.piDepartment,
        fundingSource: input.fundingSource || null,
        estimatedDuration: input.estimatedDuration || null,
        questionnaireFileUrl: input.questionnaireFileUrl || null,
        retrospectiveDataSource: input.retrospectiveDataSource || null,
        clinicalTrialDetails: input.clinicalTrialDetails || null,
        supplementaryFilesJson: input.supplementaryFilesJson || null,
        labHeadApproval: input.labHeadApproval ?? null,
        labHeadName: input.labHeadName || null,
        labHeadEmail: input.labHeadEmail || null,
        labHeadPhone: input.labHeadPhone || null,
        // Only seed the status when the app is still in early stages;
        // otherwise leave the existing status intact so we don't drop a
        // pass back to "pending".
        ...((app.status === "draft" || app.status === "declaration_pending" || app.status === "stage1_pending" || app.status === "stage1_failed")
          ? { status: "stage1_pending" as const }
          : {}),
      }, app);

      return { success: true, ...profile };
    }),

  // Ownership, incomplete-input checks and cached reviews do not consume AI quota.
  runStage1Review: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(({ ctx, input }) => runApplicationStageReview(1, input.id, ctx.user.id)),

  // Save draft (auto-save)
  saveDraft: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      researchObjectives: z.string().max(20_000).optional(),
      methodology: z.string().max(20_000).optional(),
      sampleSize: z.string().max(20_000).optional(),
      targetPopulation: z.string().max(20_000).optional(),
      inclusionCriteria: z.string().max(20_000).optional(),
      exclusionCriteria: z.string().max(20_000).optional(),
      dataCollectionMethods: z.string().max(20_000).optional(),
      informedConsentProcess: z.string().max(20_000).optional(),
      riskAssessment: z.string().max(20_000).optional(),
      benefitAssessment: z.string().max(20_000).optional(),
      confidentialityMeasures: z.string().max(20_000).optional(),
      conflictOfInterest: z.string().max(20_000).optional(),
      rejectionFileUrl: uploadedUrl.optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);
      await assertOwnedUploadReferences(ctx.user.id, input.id, [input.rejectionFileUrl]);

      const updates: Record<string, any> = {};
      const fields = ["researchObjectives", "methodology", "sampleSize", "targetPopulation", "inclusionCriteria", "exclusionCriteria", "dataCollectionMethods", "informedConsentProcess", "riskAssessment", "benefitAssessment", "confidentialityMeasures", "conflictOfInterest", "rejectionFileUrl"];
      for (const f of fields) {
        if ((input as any)[f] !== undefined) updates[f] = (input as any)[f];
      }
      if (Object.keys(updates).length > 0) {
        await db.updateEditableApplication(input.id, ctx.user.id, updates, app);
      }
      return { success: true };
    }),

  // AI auto-complete fields (aims for 100/100) — SA-03 budget-bound.
  aiAutoComplete: aiProcedure
    .input(z.object({
      id: z.number().int().positive(),
      // SA-35: bound the existingFields map so a hostile payload can't
      // explode prompt token usage. 64 fields × 8 KB each ≈ 500 KB cap on
      // the inbound side, which after JSON.stringify still fits inside our
      // LLM token budget without breaching the AI budget reservation.
      existingFields: z
        .record(z.string().max(64), z.string().max(8000))
        .refine(o => Object.keys(o).length <= 64, "too many fields")
        .refine(
          o => Object.values(o).reduce((a, v) => a + v.length, 0) <= 200_000,
          "fields exceed total length cap",
        ),
      stage: z.enum(["stage1", "stage2"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      // For Stage 2 auto-complete, pass Stage 1 gateway facts so the
      // generated text references the same PI / institution / funding
      // / duration the applicant declared on Stage 1, instead of
      // generic boilerplate.
      let stage1Summary: string | undefined;
      if (app.stage1AiFeedback) {
        try {
          const parsed = JSON.parse(app.stage1AiFeedback);
          stage1Summary = String(parsed.feedback || "").slice(0, 800);
        } catch {}
      }
      const result = await aiAutoCompleteFields({
        researchType: app.researchType || "",
        researchTitle: app.researchTitle || "",
        existingFields: input.existingFields,
        stage: input.stage,
        stage1Context: input.stage === "stage1" ? undefined : {
          principalInvestigator: app.principalInvestigator || undefined,
          piInstitution: app.piInstitution || undefined,
          piDepartment: app.piDepartment || undefined,
          fundingSource: app.fundingSource || undefined,
          estimatedDuration: app.estimatedDuration || undefined,
          irbCategory: app.irbCategory || undefined,
          stage1AiScore: app.stage1AiScore ?? null,
          stage1FeedbackSummary: stage1Summary,
        },
      });
      return result;
    }),

  // Stage 1 AI Enhance & Re-review — one-click flow:
  //   1) AI rewrites the gateway fields to address the current review.
  //   2) Persist the enhanced fields.
  //   3) Re-run Stage 1 AI review against the enhanced fields.
  //   4) Persist the new score + feedback.
  // Returns both the enhanced fields and the new review result so the
  // client can update form + result card in a single render. SA-03 budget-bound.
  aiEnhanceStage1: aiProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      // The middleware reserves the editor call. This flow also runs a second
      // model review; reserve it before either attempt or any draft mutation.
      const reviewBudget = await reserveLlmCall(ctx.user.id);
      if (!reviewBudget.ok) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `Enhance and re-review requires two AI calls. The remaining daily budget is too low. Resets at ${reviewBudget.resetAt}.`,
        });
      }

      const stage1Fields = {
        researchTitle: app.researchTitle || "",
        principalInvestigator: app.principalInvestigator || "",
        piInstitution: app.piInstitution || "",
        piDepartment: app.piDepartment || "",
        fundingSource: app.fundingSource || "",
        estimatedDuration: app.estimatedDuration || "",
      };

      // 1) Polish/expand the existing values via the dedicated editor
      // function (does not invent data, does not refuse sloppy-but-real
      // input). Pulls the previous AI feedback summary so the rewrite
      // directly addresses what the reviewer flagged.
      let prevSummary = "";
      if (app.stage1AiFeedback) {
        try {
          const parsed = JSON.parse(app.stage1AiFeedback);
          prevSummary = String(parsed.feedback || "").slice(0, 1200);
        } catch {}
      }
      const merged = await aiEnhanceStage1Fields({
        researchType: app.researchType || "",
        irbCategory: app.irbCategory || "",
        current: stage1Fields,
        stage1FeedbackSummary: prevSummary,
      });

      // 2) Persist and invalidate old review results.
      const enhancedApp = await db.updateEditableApplication(input.id, ctx.user.id, {
        researchTitle: merged.researchTitle,
        principalInvestigator: merged.principalInvestigator,
        piInstitution: merged.piInstitution,
        piDepartment: merged.piDepartment,
        fundingSource: merged.fundingSource,
        estimatedDuration: merged.estimatedDuration,
      }, app);

      // 3) Re-run Stage 1 review against the enhanced data.
      const review = await runStage1AiReview({
        researchType: app.researchType || "",
        irbCategory: app.irbCategory || "",
        researchTitle: merged.researchTitle,
        principalInvestigator: merged.principalInvestigator,
        piInstitution: merged.piInstitution,
        piDepartment: merged.piDepartment,
        fundingSource: merged.fundingSource,
        estimatedDuration: merged.estimatedDuration,
      });

      // 4) Persist the new review (skip if AI was unavailable).
      if (review.status === "completed") {
        await db.updateEditableApplication(input.id, ctx.user.id, {
          stage1AiScore: review.score,
          stage1AiFeedback: JSON.stringify({
            status: review.status,
            issues: review.issues,
            feedback: review.feedback,
            recommendations: review.recommendations,
            fieldScores: review.fieldScores,
            hasRedFlags: review.hasRedFlags,
          }),
          stage1Passed: review.passed,
          status: review.passed ? "stage2_pending" : "stage1_failed",
        }, enhancedApp);

        await db.addAuditLog({
          applicationId: input.id,
          userId: ctx.user.id,
          action: "stage1_ai_enhance",
          details: `AI Enhance & Re-review: score ${review.score}/100 — ${review.passed ? "PASSED" : "FAILED"}`,
        });
      } else {
        await db.addAuditLog({
          applicationId: input.id,
          userId: ctx.user.id,
          action: "stage1_ai_enhance_unavailable",
          details: "Edited draft saved; no validated new AI score was recorded. Previous scores are invalidated when study details change.",
        });
      }

      return { fields: merged, review };
    }),

  // AI resolve single field — SA-03 budget-bound. SA-34: cap every text
  // input so a 1 MB payload can't burn the LLM token budget on one call.
  aiResolveField: aiProcedure
    .input(z.object({
      id: z.number().int().positive(),
      fieldName: z.string().max(128),
      currentValue: z.string().max(20_000),
      feedback: z.string().max(4000),
      context: z
        .record(z.string().max(64), z.string().max(8000))
        .refine(o => Object.keys(o).length <= 32, "too many context fields")
        .optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      const result = await aiResolveField({
        fieldName: input.fieldName,
        currentValue: input.currentValue,
        feedback: input.feedback,
        researchType: app.researchType || "",
        researchTitle: app.researchTitle || "",
        context: input.context || {},
      });

      await db.addAuditLog({
        applicationId: input.id,
        userId: ctx.user.id,
        action: "ai_resolve_field",
        details: `AI resolved field: ${input.fieldName}`,
      });

      return result;
    }),

  // Sample size calculator — SA-33: bound every numeric input so a hostile
  // payload can't trigger Infinity/NaN math or pre-allocate huge buffers.
  calculateSampleSize: protectedProcedure
    .input(z.object({
      studyType: z.string().max(64),
      confidenceLevel: z.number().int().min(80).max(99),
      marginOfError: z.number().min(0.01).max(50),
      populationSize: z.number().int().min(1).max(1_000_000_000).optional(),
      expectedProportion: z.number().min(0.001).max(0.999).optional(),
      effectSize: z.string().max(64).optional(),
      power: z.number().min(0.5).max(0.999).optional(),
    }))
    .mutation(async ({ input }) => {
      return calculateSampleSize(input);
    }),

  // AI review feedback — SA-32: require that the caller can actually view
  // the application, otherwise any logged-in user could pollute another
  // application's audit log. Also cap the comment so it can't be a 1 MB
  // log-bomb (SA-34).

  // Per-user LLM call budget for the dashboard footer. Lets the SPA show
  // "42/60 AI calls remaining today" so users know what's left before
  // the next UTC midnight rollover. Read-only, no budget consumed.
  aiBudget: protectedProcedure.query(async ({ ctx }) => {
    return inspectLlmBudget(ctx.user.id);
  }),
  submitAiFeedback: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      stage: z.number().int().min(1).max(2),
      rating: z.number().int().min(1).max(5),
      comment: z.string().max(2000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await loadApplicationForViewer(ctx, input.applicationId);
      await db.addAuditLog({
        applicationId: input.applicationId,
        userId: ctx.user.id,
        action: `ai_feedback_stage${input.stage}`,
        details: `Rating: ${input.rating}/5${input.comment ? " - " + input.comment : ""}`,
      });
      return { success: true };
    }),

  // Stage 2: Save research details
  saveStage2: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      researchObjectives: z.string().max(20_000),
      methodology: z.string().max(20_000),
      sampleSize: z.string().max(20_000),
      targetPopulation: z.string().max(20_000),
      inclusionCriteria: z.string().max(20_000),
      exclusionCriteria: z.string().max(20_000),
      dataCollectionMethods: z.string().max(20_000),
      informedConsentProcess: z.string().max(20_000),
      riskAssessment: z.string().max(20_000),
      benefitAssessment: z.string().max(20_000),
      confidentialityMeasures: z.string().max(20_000),
      conflictOfInterest: z.string().max(20_000),
      rejectionFileUrl: uploadedUrl.optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);
      await assertOwnedUploadReferences(ctx.user.id, input.id, [input.rejectionFileUrl]);

      await db.updateEditableApplication(input.id, ctx.user.id, {
        researchObjectives: input.researchObjectives,
        methodology: input.methodology,
        sampleSize: input.sampleSize,
        targetPopulation: input.targetPopulation,
        inclusionCriteria: input.inclusionCriteria,
        exclusionCriteria: input.exclusionCriteria,
        dataCollectionMethods: input.dataCollectionMethods,
        informedConsentProcess: input.informedConsentProcess,
        riskAssessment: input.riskAssessment,
        benefitAssessment: input.benefitAssessment,
        confidentialityMeasures: input.confidentialityMeasures,
        conflictOfInterest: input.conflictOfInterest,
        rejectionFileUrl: input.rejectionFileUrl || null,
      }, app);

      return { success: true };
    }),

  runStage2Review: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(({ ctx, input }) => runApplicationStageReview(2, input.id, ctx.user.id)),

  getSubmissionReadiness: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      const preparation = await preparationStatus(app);
      return { ...getSubmissionReadiness(app), preparation, advisoryEnabled: advisoryEnabled(),
        ...(canEditApplication(app) && !intakeIsRestricted() ? { signerAvailable: await db.availableSignerFor(app.applicantId) } : {}),
        submissionRevision: await submissionRevision(app),
        advisory: await advisoryStatus(app, preparation?.revision) };
    }),

  submitAdvisory: protectedProcedure
    .input(screeningConsent.extend({
      id: z.number().int().positive(),
      acknowledge: z.literal(true),
    }))
    .mutation(({ ctx, input }) => submitAdvisory(ctx.user.id, input)),

  registerPreparation: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      revision: z.string().regex(/^[a-f0-9]{64}$/),
      acknowledge: z.literal(true),
    }).strict())
    .mutation(({ ctx, input }) => registerPreparation(ctx.user.id, input)),

  // Atomically acknowledge once; the durable worker performs screening and email.
  submit: protectedProcedure
    .input(screeningConsent.extend({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const result = await db.submitApplicationForReview(input.id, ctx.user.id, input);
      // Screening starts now; the durable job still guarantees completion after a restart.
      if (!result.alreadySubmitted) wakeSubmissionScreeningWorker();
      return { success: true, assignedMembers: result.selected.length, accelerated: null,
        alreadySubmitted: result.alreadySubmitted, reviewStatus: "queued" as const };
    }),

  // Proceed despite Stage 1 AI score (red flag)
  proceedDespiteStage1: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      reason: z.string().trim().min(1, "Please provide a reason.").max(5000),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      await db.updateEditableApplication(input.id, ctx.user.id, {
        proceedDespiteStage1: true,
        proceedDespiteStage1Reason: input.reason,
        stage1Passed: false,
        status: "stage2_pending",
      }, app);

      await db.addAuditLog({
        applicationId: input.id,
        userId: ctx.user.id,
        action: "proceed_despite_stage1",
        details: `RED FLAG: Proceeded despite AI Stage 1 score. Reason: ${input.reason}`,
      });

      try {
        await emailService.notifyProceedDespiteScore(ctx.user.id, input.id, 1, input.reason);
      } catch (e) { /* best-effort */ }

      return { success: true };
    }),

  // Proceed despite Stage 2 AI score (red flag)
  proceedDespiteStage2: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      reason: z.string().trim().min(1, "Please provide a reason.").max(5000),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      await db.updateEditableApplication(input.id, ctx.user.id, {
        proceedDespiteStage2: true,
        proceedDespiteStage2Reason: input.reason,
        stage2Passed: false,
        status: "stage2_pending",
      }, app);

      await db.addAuditLog({
        applicationId: input.id,
        userId: ctx.user.id,
        action: "proceed_despite_stage2",
        details: `RED FLAG: Proceeded despite AI Stage 2 score. Reason: ${input.reason}`,
      });

      try {
        await emailService.notifyProceedDespiteScore(ctx.user.id, input.id, 2, input.reason);
      } catch (e) { /* best-effort */ }

      return { success: true };
    }),

  // Fix All Comments — batch AI resolve for all flagged fields. SA-03
  // budget-bound. SA-34: every string is capped so a hostile payload can't
  // amplify token usage on a single call.
  fixAllComments: aiProcedure
    .input(z.object({
      id: z.number().int().positive(),
      fields: z
        .record(z.string().max(64), z.string().max(20_000))
        .refine(o => Object.keys(o).length <= 64, "too many fields"),
      fieldScores: z
        .array(z.object({
          field: z.string().max(128),
          score: z.number().int().min(0).max(100),
          color: z.string().max(32),
          feedback: z.string().max(4000),
          suggestion: z.string().max(8000),
        }))
        .max(64),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.id);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      const result = await aiFixAllComments({
        researchType: app.researchType || "",
        researchTitle: app.researchTitle || "",
        fields: input.fields,
        fieldScores: input.fieldScores as any,
      });

      await db.addAuditLog({
        applicationId: input.id,
        userId: ctx.user.id,
        action: "ai_fix_all_comments",
        details: "AI batch-resolved all flagged fields",
      });

      return result;
    }),

  // Keep requests below the edge payload limit. Unscanned fragments have no
  // download URL and cannot reach durable storage through this procedure.
  uploadChunk: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      uploadId: z.string().uuid(),
      index: z.number().int().min(0).max(9),
      total: z.number().int().min(1).max(10),
      fileData: z.string().min(1).max(2_097_152),
    }))
    .mutation(async ({ ctx, input }) => {
      await requireEditableUpload(ctx.user, input.applicationId);
      return appendUploadChunk(ctx.user.id, input);
    }),

  // One final validation, scan and storage path for both transfer modes.
  uploadFile: protectedProcedure
    .input(z.object({
      fileName: z.string().min(1).max(255),
      fileData: z.string().max(28_000_000),
      uploadId: z.string().uuid().optional(),
      contentType: z.string().min(1).max(128),
      applicationId: z.number().int().positive().optional(),
      category: z.enum(["questionnaire", "supplementary", "nbce_certificate", "rejection_file", "additional_document", "other"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (input.uploadId && (input.applicationId === undefined || input.fileData !== "")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid upload finalization" });
      }
      if (input.applicationId !== undefined) await requireEditableUpload(ctx.user, input.applicationId);

      const usage = await db.getUserUploadUsage(ctx.user.id);
      if (usage.count >= 500 || usage.bytes >= 250 * 1024 * 1024) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Upload allowance reached. Contact support to review your storage needs." });

      // Strict MIME allow-list — uploaded files are served back from same
      // origin (or signed S3 URLs); HTML / SVG with active content would
      // be stored-XSS otherwise.
      const contentType = input.contentType.toLowerCase().split(";")[0].trim();
      if (!UPLOAD_ALLOWED_MIME.has(contentType)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `File type "${contentType}" is not allowed. Permitted: PDF, images (PNG/JPG/GIF/WEBP), text, CSV, Word, Excel.`,
        });
      }
      const extension = input.fileName.trim().split(".").pop()?.toLowerCase() || "";
      if (!UPLOAD_EXTENSIONS[contentType]?.includes(extension)) throw new TRPCError({ code: "BAD_REQUEST", message: "Filename extension must match the declared document type." });

      if (input.fileData.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(input.fileData) || !/^[^=]*={0,2}$/.test(input.fileData)) throw new TRPCError({ code: "BAD_REQUEST", message: "File must use canonical base64 encoding." });
      const buffer = input.uploadId && input.applicationId !== undefined
        ? consumeUploadChunks(ctx.user.id, input.applicationId, input.uploadId)
        : Buffer.from(input.fileData, "base64");
      if (buffer.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Empty file" });
      }
      if (buffer.length > UPLOAD_MAX_BYTES) {
        throw new TRPCError({
          code: "PAYLOAD_TOO_LARGE",
          message: `File too large. Maximum size is ${Math.floor(UPLOAD_MAX_BYTES / 1024 / 1024)} MB.`,
        });
      }
      if (usage.bytes + buffer.length > 250 * 1024 * 1024) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Upload would exceed your storage allowance." });

      // SA-27: the declared MIME must match the actual bytes.
      if (!matchesMagicBytes(buffer, contentType)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "File content does not match the declared file type. Please upload the original, unmodified file.",
        });
      }

      // ZIP container expansion and structural limits are enforced before scanner work.
      assertUploadArchiveSafe(buffer, contentType);

      // Request cancellation stops a queued/active scan. No bytes enter storage
      // until the configured daemon has returned a complete clean verdict.
      const cancellation = new AbortController();
      const cancelUpload = () => cancellation.abort();
      ctx.req.once?.("aborted", cancelUpload);
      ctx.res.once?.("close", cancelUpload);
      if (ctx.req.aborted || ctx.res.destroyed) cancelUpload();
      let scan;
      try {
        scan = await scanUploadedFile(buffer, cancellation.signal, ctx.user.id);
      } finally {
        ctx.req.off?.("aborted", cancelUpload);
        ctx.res.off?.("close", cancelUpload);
      }
      if (cancellation.signal.aborted || ctx.req.aborted || ctx.res.destroyed) throw new TRPCError({ code: "CLIENT_CLOSED_REQUEST", message: "Upload request was cancelled." });

      const safeFileName = sanitizeUploadFileName(input.fileName);
      // Cryptographically random suffix — the local-disk driver serves
      // /uploads/* with only this path as the auth gate when sessions
      // aren't bound. Math.random is not strong enough for that.
      const randomSuffix = randomBytes(8).toString("hex");
      // Drop the redundant "uploads/" prefix — the storage layer
      // already partitions under /uploads/<key> for the local driver
      // and namespaces by bucket for S3/Forge.
      const fileKey = `${ctx.user.id}/${Date.now()}-${randomSuffix}-${safeFileName}`;
      const reservation = await reserveStorageUpload({ userId: ctx.user.id, applicationId: input.applicationId, fileKey, fileSize: buffer.length });
      let fileId: number;
      let confirmedStored = false;
      try {
        assertStorageBinding(reservation.binding);
        const stored = await storagePut(fileKey, buffer, contentType);
        if (stored.key !== fileKey) throw new Error("Storage returned a different object key");
        confirmedStored = true;
        // Metadata and reservation cancellation commit atomically.
        fileId = await db.addFileUpload({
          applicationId: input.applicationId || null,
          userId: ctx.user.id,
          fileName: safeFileName,
          fileKey: stored.key,
          fileUrl: "",
          ...reservation.binding,
          mimeType: contentType,
          fileSize: buffer.length,
          category: (input.category || "other") as any,
        }, reservation.id);
      } catch (error) {
        // Even if this update fails, the pre-write reservation remains durable.
        await expediteStorageCleanup(reservation.id, confirmedStored).catch(() => {});
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE",
          message: "We could not confirm that the document was saved. Check your attachments before trying again." });
      }
      await db.addAuditLog({ applicationId: input.applicationId || null, userId: ctx.user.id, action: "file_upload_stored", details: `Upload #${fileId}; malware scan ${scan.status}${scan.status === "skipped" ? " under configured development/pilot policy" : " using ClamAV"}.` });

      return { url: `/api/irb/files/${fileId}`, fileKey, scanStatus: scan.status };
    }),

  // Version history
  getVersions: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      await loadApplicationForViewer(ctx, input.applicationId);
      return (await db.getApplicationVersions(input.applicationId)).map(blindVersion);
    }),
});

// ─── Authors Router ─────────────────────────────────────────────────────────

const authorsRouter = router({
  getByApplication: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      await loadApplicationForViewer(ctx, input.applicationId);
      return db.getAuthorsByApplication(input.applicationId);
    }),

  add: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      name: z.string().trim().min(1).max(255),
      email: mailboxSchema,
      phone: z.string().max(64).optional(),
      institution: z.string().max(255).optional(),
      department: z.string().max(255).optional(),
      country: z.string().trim().max(128).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);

      const existing = await db.getAuthorsByApplication(input.applicationId);
      if (existing.length >= MAX_AUTHORS_PER_APPLICATION) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `An application can list at most ${MAX_AUTHORS_PER_APPLICATION} co-investigators.`,
        });
      }

      const id = await db.addResearchAuthor({
        applicationId: input.applicationId,
        name: input.name,
        email: input.email,
        phone: input.phone || null,
        institution: input.institution || null,
        department: input.department || null,
        // Explicit null prevents the legacy database default from inventing a country.
        country: input.country || null,
      });
      return { id };
    }),

  remove: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), applicationId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      assertApplicantCanEdit(app);
      await db.removeAuthor(input.id, input.applicationId);
      return { success: true };
    }),
});

// ─── Verification Router (Public) ──────────────────────────────────────────

const verificationInput = z.string().trim().regex(IRB_NUMBER_PATTERN).toUpperCase();
const verifyRouter = router({
  verifyIrb: publicProcedure
    .input(z.object({ irbNumber: verificationInput }))
    .query(async ({ input }) => {
      // An IRB number grants a decision lookup only. Registry publication
      // and authenticated access to the protocol are separate permissions.
      const app = await db.getApplicationByIrbNumber(input.irbNumber);
      if (!app) return { found: false as const };
      if (!hasDecisionProvenance(app)) return { found: false as const };

      const record = { found: true as const, irbNumber: app.irbNumber!, approvedAt: app.approvedAt! };
      if (app.status === "retracted") {
        return {
          ...record,
          retracted: true as const,
          retractedAt: app.retractedAt!,
          hasRetractionCertificate: true,
        };
      }
      if (app.status !== "approved") return { found: false as const };
      return { ...record, retracted: false as const, hasCertificate: true };
    }),

  /** Resolve the current public decision without disclosing a private artifact. */
  certificateDownload: publicProcedure
    .input(z.object({
      irbNumber: verificationInput,
      kind: z.enum(["certificate", "retraction"]).default("certificate"),
    }))
    .mutation(async ({ input }) => {
      const app = await db.getApplicationByIrbNumber(input.irbNumber);
      if (!app || !hasDecisionProvenance(app)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Certificate not found" });
      }
      // Public copies are always redacted and regenerated from the current decision.
      const available = input.kind === "retraction"
        ? app.status === "retracted" && app.retractedAt
        : app.status === "approved";
      if (!available || !app.irbNumber) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Certificate not available" });
      }
      return { url: publicCertificatePath(app.irbNumber), expiresInSec: CERT_DOWNLOAD_TTL_SEC };
    }),
});

// ─── Support Ticket Router ──────────────────────────────────────────────────

const supportRouter = router({
  create: publicProcedure
    .input(z.object({
      name: z.string().trim().min(1).max(200),
      email: mailboxSchema,
      subject: z.string().trim().min(1).max(200).refine(value => !value.toLowerCase().startsWith(institutionPrefix.toLowerCase())),
      category: z.enum(["issue", "suggestion", "question", "other"]),
      message: z.string().trim().min(1).max(5000),
    }))
    .mutation(async ({ ctx, input }) => {
      const id = await db.createSupportTicket({
        name: input.name,
        email: input.email,
        subject: input.subject,
        category: input.category,
        message: input.message,
        userId: ctx.user?.id || null,
      });

      try {
        // SA-29: the full message stays in the DB ticket; the notification
        // carries only a short preview so a hostile payload can't abuse the
        // notification channel. Control chars are stripped downstream too.
        const preview = input.message.replace(/\s+/g, " ").slice(0, 300);
        await notifyOwner({
          title: `New Support Ticket: ${input.subject.slice(0, 120)}`,
          content: `From: ${input.name} (${input.email})\nCategory: ${input.category}\n\nPreview: ${preview}${input.message.length > 300 ? "…" : ""}\n\nOpen the admin panel → Support to read and respond.`,
        });
      } catch (e) { /* best-effort */ }

      return { id, success: true };
    }),

  all: adminProcedure.query(async () => {
    return db.getAllSupportTickets();
  }),

  updateStatus: adminProcedure
    .input(z.object({
      id: z.number().int().positive(),
      status: z.enum(["open", "in_progress", "resolved", "closed"]),
    }))
    .mutation(async ({ input }) => {
      await db.updateSupportTicket(input.id, { status: input.status as any });
      return { success: true };
    }),
});

// ─── Review Router ──────────────────────────────────────────────────────────

const reviewRouter = router({
  myPendingReviews: staffProcedure.query(async ({ ctx }) => {
    const member = await db.getCommitteeMemberByUserId(ctx.user.id);
    if (!member || !qualified(member)) return [];
    return assignedReviews(member, true);
  }),

  myAllReviews: staffProcedure.query(async ({ ctx }) => {
    const member = await db.getCommitteeMemberByUserId(ctx.user.id);
    if (!member || !qualified(member)) return [];
    return assignedReviews(member, false);
  }),

  getByApplication: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const app = await loadApplicationForViewer(ctx, input.applicationId);
      if (app.applicantId === ctx.user.id) return [];
      const reviews = await db.getReviewsByApplication(input.applicationId);
      // Single fetch of committee members + users to avoid the N+1 that
      // bites the admin dashboard on large review lists.
      const allMembers = await db.getAllCommitteeMembers();
      const memberById = new Map(allMembers.map(m => [m.id, m]));
      const userIds = Array.from(new Set(reviews
        .map(r => memberById.get(r.committeeMemberId)?.userId)
        .filter((u): u is number => typeof u === "number")));
      const userById = new Map<number, { name?: string | null }>();
      await Promise.all(userIds.map(async (uid) => {
        const u = await db.getUserById(uid);
        if (u) userById.set(uid, { name: u.name });
      }));
      return reviews.map((r) => {
        const memberInfo = memberById.get(r.committeeMemberId);
        const memberName = memberInfo
          ? (userById.get(memberInfo.userId)?.name || "Committee Member")
          : "Committee Member";
        return { ...r, memberName };
      });
    }),

  submitReview: staffProcedure
    .input(z.object({
      reviewId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
      comments: z.string().trim().min(10).max(4000),
      independent: z.literal(true),
    }))
    .mutation(async ({ ctx, input }) => {
      const result = await db.recordHumanReview({ ...input, userId: ctx.user.id });
      try {
        await emailService.notifyReviewReceived(result.applicantId, result.applicationId);
      } catch { /* Review is durable; notifications are best effort. */ }
      return { success: true, approvals: result.approvals, rejections: result.rejections };

    }),
});

// ─── Admin Router ───────────────────────────────────────────────────────────

const adminRouter = router({
  signingDefaults: seniorProcedure.query(async ({ ctx }) => {
    const seat = await db.getCommitteeMemberByUserId(ctx.user.id);
    if (!seat || !qualified(seat) || isPlatformOwner(ctx.user))
      throw new TRPCError({ code: "FORBIDDEN" });
    return db.signingDefaults(seat);
  }),
  allApplications: adminProcedure.query(() => db.getAdminApplicationList()),

  stats: adminProcedure.query(async () => {
    return db.getApplicationStats();
  }),

  finalDecision: seniorProcedure.input(z.object({
    applicationId:z.number().int().positive(), round:z.number().int().positive(),
    decision:z.enum(["approved","rejected"]), notes:z.string().trim().min(20).max(4000),
    issuingInstitution:z.string().min(2).max(200),
    authorityRevision: z.number().int().positive().optional(),
    ncbeRegistrationReference:z.string().min(1).max(200),
    signatoryAuthorizationReference:z.string().min(1).max(200),
    minutesReference:z.string().min(5).max(200),
    independent:z.literal(true), signatoryVerified:z.literal(true),
    decisionBasis: z.enum(["delegated","minutes","signed_minutes","expedited_review"]).optional(),
    signedMinutesVerified: z.literal(true).optional(),
    expeditedEligibilityVerified: z.literal(true).optional(),
    recordsReview: recordsAssessment.optional(),
    committeeVote: committeeVote.optional(), approvalPacketVerified: z.literal(true).optional(),
    escalationResolution: z.string().trim().min(20).max(2000).optional(),
    assessedCategory:z.enum(["full_board","expedited","exempt"]), confirm:z.string().max(64)
  }).strict().refine(record => db.validDecisionReferences(record), {
    message: "Check the institution and decision references. Use single-line text without control characters.",
  })).mutation(async({ctx,input})=>{
    if(input.confirm!==`DECIDE-${input.applicationId}`)throw new TRPCError({code:"BAD_REQUEST",message:"Confirmation does not match the application."});
    const decided=await db.finalizeApplicationDecision({...input,actorUserId:ctx.user.id});
    return announceDecision(decided);
  }),

  // Retract an approved application (generates red/white retraction PDF)
  retractApplication: seniorProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      reason: z.string().trim().min(10).max(2000),
      minutesReference: z.string().trim().min(5).max(200),
      independent: z.literal(true),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.retractApprovedStudy({...input,actorUserId:ctx.user.id});
      let retractionUrl = "";
      try {
        const retracted = await db.getApplicationById(app.id);
        if (retracted?.status === "retracted") retractionUrl = await saveDecisionCopy(retracted);
      } catch (e) {
        console.error("Retraction certificate generation failed:", safeLogError(e));
      }

      try {
        await emailService.notifyApplicationRetracted(app.applicantId, input.applicationId, input.reason, app.irbNumber || "");
      } catch (e) { /* best-effort */ }

      return { success: true, retractionCertificateUrl: retractionUrl };
    }),

  // Hide an application (not verifiable)
  hideApplication: adminProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      reason: z.string().trim().min(10).max(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({code:"NOT_FOUND"});
      await db.archiveApplication(input.applicationId, ctx.user.id, input.reason, "admin_hidden");

      try {
        await emailService.notifyApplicationHidden(app.applicantId, input.applicationId, input.reason || "Hidden by admin");
      } catch (e) { /* best-effort */ }

      return { success: true };
    }),

  // Delete an application (soft delete - moves to hidden/deleted state)
  deleteApplication: adminProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      reason: z.string().trim().min(10).max(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({code:"NOT_FOUND"});
      await db.archiveApplication(input.applicationId, ctx.user.id, input.reason, "admin_deleted");

      try {
        await emailService.notifyApplicationDeleted(app.applicantId, input.applicationId, input.reason || "Deleted by admin");
      } catch (e) { /* best-effort */ }

      return { success: true };
    }),

  allowResubmission: adminProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .mutation(({ctx,input}) => permitRevision(ctx.user.id,input.applicationId)),

  manualAssign: adminProcedure.input(z.object({
      applicationId: z.number().int().positive(),
      round: z.number().int().positive(),
      committeeMemberId: z.number().int().positive(),
    }).strict()).mutation(({ ctx, input }) =>
      actOnWork(ctx.user.id, {...input, action: "assign"}, true)),

  allCommitteeMembers: adminProcedure.query(() => db.getAdminCommitteeList()),

  addCommitteeMember: seniorProcedure.input(appointmentInput)
    .mutation(({ctx,input})=>appoint(ctx.user.id,input)),

  removeCommitteeMember: adminProcedure
    .input(z.object({ id: z.number().int().positive(), expectedSenior: z.boolean().optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      await db.removeCommitteeMember(input.id,ctx.user.id,input.expectedSenior);
      return { success: true };
    }),

  revokeAdministrator: ownerProcedure.input(revokeAdministratorInput)
    .mutation(({ ctx, input }) => revokeAdministrator(ctx.user.id, input)),

  allUsers: adminProcedure.query(async () => {
    const users = await db.getAllUsers();
    // Flag the platform-owner row so the UI can show an Owner badge and
    // suppress the demote action against it.
    return users.map(({openId,...u}) => ({ ...u, isOwner: isPlatformOwner({openId,role:u.role}) }));
  }),

  // Disposable development databases only. Production erasure uses the
  // durable object and identity deletion workflow, including for test accounts.
  purgeTestAccounts: ownerProcedure.mutation(async ({ ctx }) => {
    if (ENV.isProduction) throw new TRPCError({ code: "FORBIDDEN", message: "Bulk test-account purge is disabled in production. Use the account erasure workflow." });
    const result = await db.purgeExampleTestAccounts();
    await db.addAuditLog({
      userId: ctx.user.id,
      action: "test_accounts_purged",
      details: `Removed ${result.users} @example.com test account(s) and ${result.applications} application(s).`,
    });
    return result;
  }),

  userCount: adminProcedure.query(async () => {
    return db.getUserCount();
  }),

  operations: adminProcedure.query(({ctx}) => operationsQueue(isPlatformOwner(ctx.user))),

  auditPage: ownerProcedure
    .input(z.object({
      role: z.enum(["user", "committee", "senior", "admin", "unattributed"]).optional(),
      applicationId: z.number().int().positive().optional(),
      userId: z.number().int().positive().optional(),
      before: z.number().int().positive().optional(),
    }))
    .query(({ input }) => auditPage(input)),

  auditLog: ownerProcedure
    .input(z.object({ applicationId: z.number().int().positive().optional() }).optional())
    .query(async ({ input }) => {
      if (input?.applicationId) {
        return db.getAuditLogByApplication(input.applicationId);
      }
      return db.getFullAuditLog();
    }),

  supportTickets: adminProcedure.query(async () => {
    return db.getAllSupportTickets();
  }),

  // Analytics endpoints
  monthlyAnalytics: ownerProcedure
    .input(z.object({ months: z.number().int().min(1).max(60).optional() }).optional())
    .query(async ({ input }) => {
      return db.getMonthlyAnalytics(input?.months || 12);
    }),

  periodAnalytics: ownerProcedure
    .input(z.object({
      granularity: z.enum(["day", "week", "month", "quarter", "year"]).default("month"),
    }).optional())
    .query(async ({ input }) => {
      return db.getPeriodAnalytics(input?.granularity || "month");
    }),

  statusDistribution: ownerProcedure.query(async () => {
    return db.getStatusDistribution();
  }),

  researchTypeDistribution: ownerProcedure.query(async () => {
    return db.getResearchTypeDistribution();
  }),

  // Expire lapsed assignments and reassign (also runs automatically every 30 minutes).
  expireAndReassignReviews: adminProcedure.mutation(async ({ ctx }) => {
    const result = await reassignExpiredReviews(ctx.user.id);
    return { expired: result.expired, reassigned: result.reassigned + result.renewed };
  }),
  // ─── Continuing-review cron — runs daily, sends a reminder for any
  //   approved IRB whose anniversary is within `daysAhead` (default 30)
  //   and creates an in-app notification + audit entry. Idempotent
  //   within a 7-day window so the same applicant isn't spammed.
  continuingReviewSweep: adminProcedure
    .input(z.object({ daysAhead: z.number().int().min(1).max(365).default(30) }))
    .mutation(async ({ ctx, input }) => {
      const all = await db.getApplicationsByStatus("approved");
      let dueSoon = 0;
      let notified = 0;
      for (const app of all) {
        if (!app.approvedAt || !app.humanDecisionAt) continue;
        const anniversary = new Date(app.approvedAt);
        anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
        if (anniversary.getTime() - Date.now() > input.daysAhead * 86_400_000) continue;
        dueSoon++;
        if (await db.enqueueContinuingReviewReminder(app.id, ctx.user.id, input.daysAhead)) notified++;
      }
      return { dueSoon, notified };
    }),
});

// ─── Notification Router ───────────────────────────────────────────────────

const notificationRouter = router({
  myNotifications: protectedProcedure.query(async ({ ctx }) => {
    return emailService.getUserNotifications(ctx.user.id);
  }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    return emailService.getUnreadCount(ctx.user.id);
  }),

  markRead: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      await emailService.markNotificationRead(input.id, ctx.user.id);
      return { success: true };
    }),

  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    await emailService.markAllRead(ctx.user.id);
    return { success: true };
  }),
});

// ─── Reports Router (owner only) ───────────────────────────────────────────

const reportsRouter = router({
  statistics: ownerProcedure.query(() => ownerStatistics()),
  intake: ownerProcedure
    .input(z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]) }))
    .query(({ input }) => intakeMetrics(input.days)),

  download: ownerProcedure
    .input(z.object({
      type: z.enum(["summary", "applications", "committee"]),
      before: z.number().int().positive().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const result = await exportReport(input.type, input.before);
      await db.addAuditLog({ userId: ctx.user.id, action: "report_export_requested",
        details: `${input.type} · ${result.rows.length} rows` });
      return result;
    }),

  performance: ownerProcedure
    .input(z.object({
      period: z.enum(["monthly", "annual"]),
      year: z.number().int().min(1900).max(3000).optional(),
      month: z.number().int().min(1).max(12).optional(),
    }))
    .query(({ input }) => performanceReport(input)),
});

// ─── Public Stats Router ───────────────────────────────────────────────────

const publicStatsRouter = router({
  // Public, paginated registry of approved IRBs. PII-light projection;
  // search by title / PI / institution / IRB number, filter by research
  // type and approval year. Read-only, no auth required.
  registrySearch: publicProcedure
    .input(z.object({
      query: z.string().max(500).optional(),
      researchType: z.string().max(64).optional(),
      year: z.number().int().min(1900).max(3000).optional(),
      page: z.number().int().min(1).max(1000).optional(),
      pageSize: z.number().int().min(1).max(50).optional(),
    }))
    .query(async ({ input }) => db.searchPublicRegistry(input)),

  registryStats: publicProcedure.query(async () => db.getRegistryStats()),
});

// ─── Adverse Events Router ─────────────────────────────────────────────────
// Required by NCBE for any active human-subjects study. Applicants file
// AE reports; admins review and acknowledge or escalate.

const adverseEventsRouter = router({
  report: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      occurredAt: z.string().datetime().or(z.date()),
      severity: z.enum(["mild", "moderate", "serious", "life_threatening", "fatal"]),
      expected: z.boolean().optional(),
      relatedToStudy: z.enum(["unrelated", "possibly", "probably", "definitely", "unknown"]),
      description: z.string().min(20).max(10000),
      actionTaken: z.string().max(10000).optional(),
      outcome: z.enum(["recovered", "recovering", "ongoing", "permanent_disability", "death", "unknown"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      // Applicants retain access to their own study and the owner manages the queue.
      if (app.applicantId !== ctx.user.id && !isPlatformOwner(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (app.applicantId !== ctx.user.id) assertStaffMfa(ctx.user);
      if (new Date(input.occurredAt).getTime() > Date.now() + 300_000) throw new TRPCError({ code: "BAD_REQUEST", message: "Adverse-event occurrence time cannot be in the future." });
      const isCritical = ["serious", "life_threatening", "fatal"].includes(input.severity);
      const id = await db.createAdverseEvent({
        status: isCritical ? "escalated" : "reported",
        applicationId: input.applicationId,
        reportedByUserId: ctx.user.id,
        occurredAt: new Date(input.occurredAt),
        severity: input.severity,
        expected: input.expected ?? false,
        relatedToStudy: input.relatedToStudy,
        description: input.description,
        actionTaken: input.actionTaken || null,
        outcome: input.outcome || null,
      });
      if (isCritical) {
        await notifyOwner({
          title: "IRB safety review required",
          content: "Sign in to the safety queue to review an escalated adverse event.",
        }).catch(() => false);
      }
      return { id, escalated: isCritical };
    }),

  byApplication: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id && !isPlatformOwner(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (app.applicantId !== ctx.user.id) assertStaffMfa(ctx.user);
      return db.getAdverseEventsByApplication(input.applicationId);
    }),

  // Owner queue
  all: ownerProcedure
    .input(z.object({ before: z.number().int().positive().optional(), openOnly: z.boolean().optional() }).optional())
    .query(({ input }) => db.getAllAdverseEvents(input)),

  // Admin updates an AE — change status, add notes
  adminUpdate: ownerProcedure
    .input(z.object({
      id: z.number().int().positive(),
      status: z.enum(["reported", "under_review", "acknowledged", "escalated", "closed"]).optional(),
      adminNotes: z.string().max(20000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (!input.status && input.adminNotes === undefined) throw new TRPCError({ code: "BAD_REQUEST" });
      await db.updateAdverseEvent(input.id, ctx.user.id, { status: input.status, adminNotes: input.adminNotes });
      return { success: true };
    }),
});

// ─── Amendments Router ─────────────────────────────────────────────────────
// Change requests against an active or in-review study. Each amendment
// carries a typed change set; admins approve or reject.

const amendmentsRouter = router({
  submit: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      type: z.enum(["minor", "moderate", "major"]),
      title: z.string().min(3).max(255),
      rationale: z.string().min(10).max(20000),
      changedFields: z.record(
        z.string().max(20_000),
        z.object({ before: z.string().max(20_000).optional(), after: z.string() })
      ).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id && !isPlatformOwner(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (app.applicantId !== ctx.user.id) assertStaffMfa(ctx.user);
      // Amendments only make sense post-approval (or at least after
      // submission). Block on draft / declaration_pending.
      if (!["under_review", "pending_admin", "approved"].includes(app.status)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Amendments apply only to active submitted or approved studies." });
      }
      const id = await db.createAmendment({
        applicationId: input.applicationId,
        requestedByUserId: ctx.user.id,
        type: input.type,
        title: input.title,
        rationale: input.rationale,
        changedFieldsJson: input.changedFields ? JSON.stringify(input.changedFields) : null,
      });
      await notifyOwner({
        title: "IRB amendment submitted",
        content: "Sign in to the safety queue to review a protocol amendment.",
      }).catch(() => false);
      return { id };
    }),

  byApplication: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id && !isPlatformOwner(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (app.applicantId !== ctx.user.id) assertStaffMfa(ctx.user);
      return db.getAmendmentsByApplication(input.applicationId);
    }),

  all: ownerProcedure
    .input(z.object({ before: z.number().int().positive().optional(), openOnly: z.boolean().optional() }).optional())
    .query(({ input }) => db.getAllAmendments(input)),

  adminDecide: ownerProcedure
    .input(z.object({
      id: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
      adminNotes: z.string().max(20000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await db.decideAmendment({ ...input, actorUserId: ctx.user.id });
      return { success: true };
    }),
});

// ─── Literature Router ─────────────────────────────────────────────────────
// Only manually supplied public keywords can reach third-party search providers.
// Keep the free-form API for existing clients. Browser requests use a POST body
// so that keywords stay out of request URLs, logs and browser history.
const publicKeywords = z.object({
  query: z.string().trim().min(2).max(500).refine(value => {
    try {
      return !/[\u0000-\u001f\u007f]/.test(value) && protectModelText(value) === value;
    } catch {
      return false;
    }
  }, "Use public keywords without personal information or credentials."),
  perSource: z.number().int().min(1).max(10).optional(),
}).strict();

function manualSearch({ input }: { input: z.infer<typeof publicKeywords> }) {
  return searchLiterature(input.query, { perSource: input.perSource });
}

const literatureRouter = router({
  search: protectedProcedure.input(publicKeywords).query(manualSearch),
  searchKeywords: protectedProcedure.input(publicKeywords).mutation(manualSearch),

  // Older tabs may still call this on mount. Never resolve an application ID.
  searchByApplication: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(() => {
      throw new TRPCError({ code: "FORBIDDEN", message: "Enter public keywords to search the literature." });
    }),
});

// ─── AI Swarm Review Router (owner-only, hidden from public) ────────────────
// AI panels offer advisory findings across specialty perspectives.
// Their output cannot approve studies or replace a qualified human committee.

const aiSwarmRouter = router({
  advisoryQueue: ownerProcedure
    .input(z.object({ before: z.number().int().positive().optional() }).strict())
    .query(({ctx,input}) => advisoryQueue(ctx.user.id, input.before)),
  respondAdvisory: ownerProcedure
    .input(z.object({ id: z.number().int().positive(), feedback: z.string().trim().min(10).max(2000) }).strict())
    .mutation(({ctx,input}) => respondAdvisory(ctx.user.id,input)),

  // The only non-owner-gated endpoint: lets the SPA decide whether to
  // render the owner console at all. Returns a bare boolean — leaks
  // nothing about the feature to non-owners beyond its existence in the
  // bundled client code.
  amOwner: protectedProcedure.query(({ ctx }) => ({
    isOwner: isPlatformOwner(ctx.user),
  })),

  formalQueue: ownerProcedure.input(z.object({ before: z.number().int().positive().optional() }).strict())
    .query(({ctx, input}) => formalScreeningQueue(ctx.user.id, input.before)),

  byApplication: ownerProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app || !app.submittedAt || app.applicantId === ctx.user.id) throw new TRPCError({ code: "NOT_FOUND" });
      const rows = await db.getAiSwarmReviewsByApplication(input.applicationId);
      // Watchdog: if the process restarted mid-deliberation, rows could be
      // stuck in "running" forever. Anything older than 15 minutes is dead.
      const STALE_MS = 15 * 60_000;
      const now = Date.now();
      for (const row of rows) {
        if (row.status === "running" && now - row.createdAt.getTime() > STALE_MS) {
          row.status = "failed";
          row.errorMessage = "Deliberation timed out (server restarted or provider hung). Run the audit again.";
          await db.updateAiSwarmReview(row.id, {
            status: "failed",
            errorMessage: row.errorMessage,
            completedAt: new Date(),
          });
        }
      }
      return rows;
    }),

  run: ownerProcedure
    .input(z.object({ applicationId: z.number().int().positive() }).strict())
    .mutation(({ ctx, input }) => startOwnerSwarmAudit(input.applicationId, ctx.user.id)),
});

// ─── Analytics (public ingest + owner metrics) ─────────────────────────────

const analyticsRouter = router({
  ingest: publicProcedure
    .input(z.object({
      sessionId: z.string().uuid(),
      path: z.string().min(1).max(255),
      eventType: z.enum(["pageview", "heartbeat", "leave"]),
      dwellMs: z.number().int().min(0).max(120_000).default(0),
    }))
    .mutation(async ({ ctx, input }) => {
      const path = analyticsPath(input.path);
      if (!path || input.eventType !== "pageview" || ctx.req.headers.dnt === "1" || ctx.req.headers["sec-gpc"] === "1") {
        return { ok: true as const };
      }
      const geo = await resolveCoarseGeo(ctx.req);
      const ua = typeof ctx.req.headers["user-agent"] === "string"
        ? ctx.req.headers["user-agent"]
        : undefined;
      if (classifyUa(ua) === "bot") return { ok: true as const };
      return db.ingestAnalyticsEvent({
        sessionId: input.sessionId,
        path,
        eventType: input.eventType,
        dwellMs: 0,
        country: geo.country,
        region: geo.region,
        city: geo.city,
        uaClass: classifyUa(ua),
      });
    }),

  metrics: ownerProcedure.query(async () => db.getObservabilityMetrics()),
});

const chatApplicationRouter = router({
  sendMessage: protectedProcedure
    .input(z.object({
      applicationId: z.number().int().positive(),
      messages: z.array(z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })).max(16),
      lang: z.enum(["ar", "en"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      return chatApplicationTurn({
        applicationId: input.applicationId,
        userId: ctx.user.id,
        messages: input.messages,
        langHint: input.lang,
      });
    }),
  history: protectedProcedure
    .input(z.object({ applicationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const app = await db.getApplicationById(input.applicationId);
      if (!app) throw new TRPCError({ code: "NOT_FOUND" });
      if (app.applicantId !== ctx.user.id && ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (app.applicantId !== ctx.user.id) assertStaffMfa(ctx.user);
      const rows = await db.getChatApplicationMessages(input.applicationId, app.applicantId);
      const { applicantChecklist } = await import("./services/irb.validation");
      return {
        editable: app.applicantId === ctx.user.id && canEditApplication(app),
        messages: rows
          .filter(r => r.role === "user" || r.role === "assistant")
          .map(r => ({ role: r.role as "user" | "assistant", content: r.content })),
        missing: applicantChecklist(app),
      };
    }),
});

// ─── Main Router ────────────────────────────────────────────────────────────

export const appRouter = router({
  decide: decideRouter,
  work: workRouter,
  memberStatistics: memberStatisticsRouter,
  mailAdmin: mailAdminRouter,
  system: systemRouter,
  chair: chairRouter,
  certificateRegister: certificateRegisterRouter,
  governance: governanceRouter,
  institution: institutionRouter,
  account: accountRouter,
  auth: router({
    me: publicProcedure.query(opts => {
      const u = opts.ctx.user;
      if (!u) return null;
      // Surface owner status so the client can show the Owner badge and
      // gate promote/demote (owner-only) in the UI. Authoritative checks
      // still happen server-side on ownerProcedure.
      const { passwordHash: _passwordHash, ...safeUser } = u;
      return {
        ...safeUser,
        authLevel: u.authLevel ?? "aal1",
        staffMfaRequired: staffMfaRequired(u),
        isOwner: isPlatformOwner(u),
      };
    }),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      try {
        await sdk.revokeRequestSession(ctx.req);
      } catch {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Session revocation is temporarily unavailable. Please retry signing out." });
      }
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, cookieOptions);
      return { success: true } as const;
    }),
    // ORCID linking — applicant types their iD; we validate format and
    // store. `verified=false` until the OAuth dance is wired (separate
    // Bundle once ORCID developer credentials are obtained).
    setOrcid: protectedProcedure
      .input(z.object({ orcidId: z.string().regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/, "Format must be 0000-0000-0000-0000").nullable() }))
      .mutation(async ({ ctx, input }) => {
        await db.setUserOrcid(ctx.user.id, input.orcidId, false);
        return { success: true, verified: false };
      }),
    // PDPL: right of access — everything we store about the caller, as a
    // JSON bundle the client downloads. Never includes password hashes.
    exportMyData: protectedProcedure.query(async ({ ctx }) => {
      return db.exportUserData(ctx.user.id);
    }),
    // PDPL: right to erasure — typed confirmation required. Drafts are
    // hard-deleted; submitted/approved applications are regulatory records
    // and are retained (per the platform policy shown in the UI). The
    // account itself is anonymised and every session stops resolving.
    deleteMyAccount: protectedProcedure
      .input(z.object({ confirm: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (input.confirm !== "DELETE-MY-ACCOUNT") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Confirmation phrase missing or incorrect" });
        }
        if (isPlatformOwner(ctx.user)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "The platform owner account cannot self-delete. Transfer ownership first.",
          });
        }
        const result = await db.eraseUserAccount(ctx.user.id);
        const cookieOptions = getSessionCookieOptions(ctx.req);
        ctx.res.clearCookie(COOKIE_NAME, cookieOptions);
        return { success: true, ...result };
      }),
  }),
  application: applicationRouter,
  chatApplication: chatApplicationRouter,
  authors: authorsRouter,
  review: reviewRouter,
  admin: adminRouter,
  verify: verifyRouter,
  support: supportRouter,
  notification: notificationRouter,
  reports: reportsRouter,
  publicStats: publicStatsRouter,
  literature: literatureRouter,
  adverseEvents: adverseEventsRouter,
  amendments: amendmentsRouter,
  aiSwarm: aiSwarmRouter,
  analytics: analyticsRouter,
});

export type AppRouter = typeof appRouter;
