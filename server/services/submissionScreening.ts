import { availableWork, eligibleSeat, humanAccount } from "./workControl";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { applicationScreeningJobs, type ApplicationScreeningJob } from "../../drizzle/screeningSchema";
import { applications, applicationVersions, auditLog, committeeMembers, reviewAssignments, notifications, users, type Application } from "../../drizzle/schema";
import { getDb } from "../db";
import { enqueueAdministrativeEmail, queueApplicationEmail } from "../emailService";
import { getColorFromScore, normalizeReviewJson, stageReviewPreflight, STAGE1_REVIEW_FIELDS, type AiReviewResult } from "../aiReview";
import { evaluateStageSnapshot, stageReviewFingerprint, stageReviewInput, STAGE_REVIEW_VERSION } from "./applicationStageReview";
import { STAGE1_FIELDS, STAGE2_FIELDS } from "./irb.validation";
import { startScreeningQueue, type ScreeningClaim } from "./screeningQueue";
import { notifyScreeningEscalation } from "./reviewSla";
import { ATTENTION_CHECKS, assessSubmissionQuality, isAttentionCheck, type AttentionCheck } from "../../shared/submissionQuality";
import { swarmDomains, swarmPasses, type SubmissionSwarm } from "../../shared/submissionSwarm";
import { assessSubmissionPass, readSubmissionSwarm, screeningBlock, swarmClear, type ScreeningSnapshot } from "./submissionSwarm";
import { classifyWithModel, readModelClassification, reviewPath, type ReviewPath } from "./reviewClassification";
import { draftOnly } from "./intake";

const LEASE_MS = 120_000;
const MAX_ATTEMPTS = 3;
const activeStatuses = ["under_review", "pending_admin"] as const;

// The swarm also reads fields outside the two stage fingerprints. Bind its
// receipt to the entire original job, including the submission version.
function screeningFingerprint(job: ApplicationScreeningJob) {
  return createHash("sha256").update(JSON.stringify([
    job.applicationId, job.applicationVersion, job.applicantId, job.snapshotJson,
  ])).digest("hex");
}

const submittedSnapshotSchema = z.object(Object.fromEntries([
  ...STAGE1_FIELDS, ...STAGE2_FIELDS, "fundingSource", "estimatedDuration", "clinicalTrialDetails", "retrospectiveDataSource", "stage1AiFeedback", "stage2AiFeedback",
].map(field => [field, z.string().max(field.endsWith("Feedback") ? 250_000 : 20_000).nullish()])));

export function parseScreeningSnapshot(job: Pick<ApplicationScreeningJob, "snapshotJson" | "applicationId" | "applicantId">): ScreeningSnapshot {
  if (Buffer.byteLength(job.snapshotJson) > 1_000_000) throw new Error("invalid_snapshot");
  const raw = JSON.parse(job.snapshotJson);
  const fields = submittedSnapshotSchema.parse(raw);
  // Identity and workflow properties inside JSON never override durable job bindings.
  return { ...fields, allowAiScreening: raw.allowAiScreening === true, id: job.applicationId, applicantId: job.applicantId } as ScreeningSnapshot;
}

/** Any AI concern, unavailable assessment or deterministic attention flag routes the submission to focused human attention. */
export function screeningOutcome(stage1: AiReviewResult, stage2: AiReviewResult, swarm: SubmissionSwarm, attention: readonly string[] = []) {
  return attention.length === 0 && swarmClear(swarm) && [stage1, stage2].every(result => result.status === "completed" && result.passed && result.score >= 70 && !result.hasRedFlags)
    ? "ready_for_human_decision" as const : "human_review_required" as const;
}

/** Deterministic checks on the immutable snapshot (no model call). */
function attentionFlags(snapshot: Application): AttentionCheck[] {
  return assessSubmissionQuality(snapshot).items.filter(item => item.status === "attention" && isAttentionCheck(item.id)).map(item => item.id as AttentionCheck);
}

function unavailable(reason: string): AiReviewResult {
  return { status: "unavailable", score: null, passed: false, issues: [], hasRedFlags: false,
    unavailableReason: "provider_unavailable", retryable: false, feedback: reason, recommendations: [], fieldScores: [] };
}

async function claimJob(applicationId?: number, busyApplicationIds: number[] = []): Promise<ScreeningClaim> {
  if (draftOnly()) return null;
  const db = await getDb(); if (!db) throw new Error("screening_storage_unavailable");
  return db.transaction(async tx => {
    const [job] = await tx.select().from(applicationScreeningJobs)
      .where(and(
        inArray(applicationScreeningJobs.status, ["pending", "running"]),
        lte(applicationScreeningJobs.nextAttemptAt, new Date()),
        applicationId === undefined ? undefined : eq(applicationScreeningJobs.applicationId, applicationId),
        busyApplicationIds.length ? notInArray(applicationScreeningJobs.applicationId, busyApplicationIds) : undefined,
      ))
      .orderBy(applicationScreeningJobs.nextAttemptAt, applicationScreeningJobs.id).limit(1).for("update");
    if (!job) return null;
    if (job.attempts >= MAX_ATTEMPTS) {
      const { changes, outcome } = recoverInterruptedJob(job);
      await tx.update(applicationScreeningJobs).set(changes).where(eq(applicationScreeningJobs.id, job.id));
      return { recovered: outcome };
    }
    const leaseToken = randomUUID(); const leaseUntil = new Date(Date.now() + LEASE_MS);
    await tx.update(applicationScreeningJobs).set({ status: "running", attempts: job.attempts + 1, leaseToken, leaseUntil, nextAttemptAt: leaseUntil })
      .where(eq(applicationScreeningJobs.id, job.id));
    return { ...job, status: "running", attempts: job.attempts + 1, leaseToken, leaseUntil, nextAttemptAt: leaseUntil };
  });
}

async function activeContext(job: ApplicationScreeningJob) {
  const db = await getDb(); if (!db) throw new Error("screening_storage_unavailable");
  const [account] = await db.select({ loginMethod: users.loginMethod }).from(users).where(eq(users.id, job.applicantId));
  const [app] = await db.select({ applicantId: applications.applicantId, submittedAt: applications.submittedAt, status: applications.status }).from(applications).where(eq(applications.id, job.applicationId));
  const [version] = await db.select({ version: applicationVersions.version }).from(applicationVersions).where(eq(applicationVersions.applicationId, job.applicationId)).orderBy(desc(applicationVersions.version)).limit(1);
  return Boolean(account && account.loginMethod !== "deleted" && app?.submittedAt && app.applicantId === job.applicantId && activeStatuses.includes(app.status as typeof activeStatuses[number]) && version?.version === job.applicationVersion);
}

/** Commit only while both account and immutable submission are still current. */
async function checkpoint(job: ApplicationScreeningJob, result: Record<string, unknown>, terminal?: "completed" | "escalated" | "pending", lastErrorCode: string | null = null, path?: ReviewPath) {
  const db = await getDb(); if (!db) throw new Error("screening_storage_unavailable");
  return db.transaction(async tx => {
    // Same user→application order as erasure. A late result cannot recreate erased data.
    const [account] = await tx.select({ loginMethod: users.loginMethod }).from(users).where(eq(users.id, job.applicantId)).for("update");
    const [app] = await tx.select({ status: applications.status, submittedAt: applications.submittedAt, applicantId: applications.applicantId }).from(applications).where(eq(applications.id, job.applicationId)).for("update");
    const [version] = await tx.select({ version: applicationVersions.version }).from(applicationVersions).where(eq(applicationVersions.applicationId, job.applicationId)).orderBy(desc(applicationVersions.version)).limit(1);
    if (!account || account.loginMethod === "deleted") {
      await tx.delete(applicationScreeningJobs).where(eq(applicationScreeningJobs.id, job.id)); return false;
    }
    const sameSubmission = app?.submittedAt && app.applicantId === job.applicantId && version?.version === job.applicationVersion;
    if (!sameSubmission || !activeStatuses.includes(app.status as typeof activeStatuses[number])) {
      // A decision can now beat the mail retry. Retire the reminder without
      // replacing the assessed version's evidence with a supersession error.
      if (sameSubmission && ["approved", "rejected", "permanently_rejected", "retracted"].includes(app.status)) {
        const receipt = completedMailRetry(job);
        if (receipt) {
          await tx.update(applicationScreeningJobs).set({ status: receipt.status, leaseToken: null, leaseUntil: null })
            .where(and(eq(applicationScreeningJobs.id, job.id), eq(applicationScreeningJobs.leaseToken, job.leaseToken!)));
          return false;
        }
      }
      await tx.update(applicationScreeningJobs).set({ status: "escalated", leaseToken: null, leaseUntil: null, lastErrorCode: "submission_superseded", resultJson: JSON.stringify({ outcome: "human_review_required", reason: "Submission changed; this screening result was not applied." }) }).where(and(eq(applicationScreeningJobs.id, job.id), eq(applicationScreeningJobs.leaseToken, job.leaseToken!)));
      return false;
    }
    const [current] = await tx.select().from(applicationScreeningJobs).where(eq(applicationScreeningJobs.id, job.id)).for("update");
    if (!current || current.status !== "running" || current.leaseToken !== job.leaseToken) return false;
    let prior: Record<string, unknown> = {};
    try { prior = JSON.parse(current.resultJson || "{}") || {}; } catch { /* no prior receipt */ }
    let inAppNotificationsQueued = prior.inAppNotificationsQueued === true;
    if (!inAppNotificationsQueued) {
      // Job receipt and notifications commit together under the application lock.
      // A retry or lease recovery cannot duplicate this submission's in-app notices.
      await tx.insert(notifications).values({ userId: job.applicantId, applicationId: job.applicationId, type: "application_submitted",
        title: "Application received | تم استلام الطلب",
        message: `#${job.applicationId} · ${job.createdAt.toISOString().slice(0, 10)} UTC · v${job.applicationVersion}. Receipt only. An authorized committee decision is required before research begins. إشعار استلام فقط. يلزم صدور قرار اللجنة المخوّلة قبل بدء البحث.` });
      // A pre-migration job may still have pending reviewers who never got
      // the new pool notice. Keep its receipt idempotent across worker retries.
      let notified = false;
      try { notified = JSON.parse(job.snapshotJson).poolNotified === true; } catch { /* invalid snapshot */ }
      if (!notified) {
        const priorAssignments=await tx.selectDistinct({userId:committeeMembers.userId}).from(reviewAssignments)
          .innerJoin(committeeMembers,eq(committeeMembers.id,reviewAssignments.committeeMemberId))
          .innerJoin(users,eq(users.id,committeeMembers.userId))
          .where(and(eq(reviewAssignments.applicationId,job.applicationId),eq(reviewAssignments.status,"pending"),
            gt(reviewAssignments.expiresAt,new Date()),eligibleSeat,humanAccount,ne(users.id,job.applicantId)));
        if(priorAssignments.length) await tx.insert(notifications).values(priorAssignments.map(({userId})=>({
          userId,applicationId:job.applicationId,type:"review_assignment" as const,title:"Review assigned | تكليف بالمراجعة",
          message:"Open your committee queue. افتح قائمة اللجنة لمراجعة التكليفات."
        })));
      }
      inAppNotificationsQueued = true;
    }
    if (!prior.outcome && (result.outcome === "ready_for_human_decision" || result.outcome === "human_review_required")) {
      await tx.insert(auditLog).values({
        applicationId: job.applicationId, userId: null, action: "ai_submission_screened",
        details: `Submission v${job.applicationVersion} · ${result.outcome}. External screening: ${result.screeningReason ?? lastErrorCode ?? "unavailable"}. Advisory only.`,
      });
    }
    // Same lock, same round: a decided, returned or resubmitted application
    // never reaches this line.
    if (path && terminal) await tx.update(applications).set({ aiCategory: path.category, aiCategoryReason: path.reason })
      .where(eq(applications.id, job.applicationId));
    // Each bounded provider request gets a fresh lease. A lease takeover
    // still invalidates the old token before any further call or result.
    const leaseUntil = new Date(Date.now() + LEASE_MS);
    await tx.update(applicationScreeningJobs).set({ resultJson: JSON.stringify({ ...result, inAppNotificationsQueued }), lastErrorCode,
      ...(terminal ? { status: terminal, leaseToken: null, leaseUntil: null } : { leaseUntil, nextAttemptAt: leaseUntil }),
      ...(terminal === "pending" ? { nextAttemptAt: new Date(Date.now() + 30_000 * 2 ** (job.attempts - 1)) } : {}),
    }).where(and(eq(applicationScreeningJobs.id, job.id), eq(applicationScreeningJobs.status, "running"), eq(applicationScreeningJobs.leaseToken, job.leaseToken!)));
    // SELECT FOR UPDATE above owns this exact token. An unchanged receipt
    // (e.g. an immediate retry) can report zero affected rows on MySQL.
    return true;
  });
}

/** Submissions whose screening ended without a review path: a crash on the last
 * attempt, an unreadable snapshot, or a case from before paths were assigned.
 * Reads the exact submitted text with the rules alone. */
async function assignPathWithoutModel(applicationId?: number) {
  const db = await getDb(); if (!db) return;
  const waiting = await db.select({ id: applications.id, applicantId: applications.applicantId }).from(applications)
    .innerJoin(applicationScreeningJobs, eq(applicationScreeningJobs.applicationId, applications.id))
    .where(and(isNull(applications.aiCategory), inArray(applications.status, [...activeStatuses]), isNull(applications.humanDecisionAt),
      isNotNull(applications.submittedAt), inArray(applicationScreeningJobs.status, ["completed", "escalated"]),
      applicationId === undefined ? undefined : eq(applications.id, applicationId)))
    .groupBy(applications.id, applications.applicantId).orderBy(applications.id).limit(200);
  for (const { id, applicantId } of waiting) await db.transaction(async tx => {
    // User, then application: the same lock order as erasure and checkpoints.
    const [account] = await tx.select({ loginMethod: users.loginMethod }).from(users).where(eq(users.id, applicantId)).for("update");
    const [app] = await tx.select().from(applications).where(eq(applications.id, id)).for("update");
    if (!account || account.loginMethod === "deleted" || !app?.submittedAt || app.aiCategory || app.humanDecisionAt ||
        app.applicantId !== applicantId || !activeStatuses.includes(app.status as typeof activeStatuses[number])) return;
    const [version] = await tx.select({ version: applicationVersions.version }).from(applicationVersions).where(eq(applicationVersions.applicationId, id)).orderBy(desc(applicationVersions.version)).limit(1);
    if (!version) return;
    const [job] = await tx.select().from(applicationScreeningJobs).where(and(eq(applicationScreeningJobs.applicationId, id), eq(applicationScreeningJobs.applicationVersion, version.version)));
    if (!job || !["completed", "escalated"].includes(job.status)) return;
    let text: Parameters<typeof reviewPath>[0] = {};
    try { text = parseScreeningSnapshot(job); } catch { /* unreadable: the full board path applies */ }
    const path = reviewPath(text, null);
    await tx.update(applications).set({ aiCategory: path.category, aiCategoryReason: path.reason }).where(eq(applications.id, id));
  });
}

async function queueSubmissionNotices(job: ApplicationScreeningJob) {
  const eventId = `submission:${job.applicationId}:version:${job.applicationVersion}`;
  const acknowledgement = await queueApplicationEmail({ applicationId: job.applicationId, event: "submitted", eventId });
  const db = await getDb(); if (!db) throw new Error("screening_storage_unavailable");
  const assigned = await db.select({ userId: committeeMembers.userId }).from(reviewAssignments)
    .innerJoin(committeeMembers, eq(committeeMembers.id, reviewAssignments.committeeMemberId))
    .innerJoin(users,eq(users.id,committeeMembers.userId))
    .where(and(eq(reviewAssignments.applicationId, job.applicationId), eq(reviewAssignments.status, "pending"), gt(reviewAssignments.expiresAt, new Date()), eligibleSeat, humanAccount, ne(users.id,job.applicantId))).limit(20);
  const recipients = assigned.length ? [...new Set(assigned.map(row => row.userId))] :
    (await db.select({ id: users.id }).from(users).where(and(ne(users.id, job.applicantId), eq(users.role, "admin"), sql`COALESCE(${users.loginMethod}, '') <> 'deleted'`)).limit(10)).map(row => row.id);
  const assignments = [];
  for (const userId of recipients) {
    const queued = await enqueueAdministrativeEmail({ userId, eventId: `${eventId}:worklist:${userId}`, category: "transactional",
      subjectEn: "Research ethics application awaiting review", subjectAr: "طلب أخلاقيات بحث بانتظار المراجعة",
      bodyEn: "A submitted application requires attention in your authorized worklist. Open the platform for the current assignment and required actions. Automated checks do not constitute an official ethics decision.",
      bodyAr: "يوجد طلب مُقدّم يتطلب المتابعة في قائمة أعمالك المصرح بها. افتح المنصة للاطلاع على التكليف الحالي والإجراءات المطلوبة. الفحوص الآلية لا تُعد قراراً أخلاقياً رسمياً.",
    });
    assignments.push({ userId, status: queued.status, id: queued.id });
  }
  return { acknowledgement: { status: acknowledgement.status, id: acknowledgement.id }, assignments };
}

export async function runSubmissionScreeningBatch(options: { applicationId?: number } = {}): Promise<{ processed: number; outcome?: string }> {
  const job = await claimJob(options.applicationId); if (!job) return { processed: 0 };
  if ("recovered" in job) {
    if (options.applicationId) await assignPathWithoutModel(options.applicationId).catch(() => undefined);
    return { processed: 1, outcome: job.recovered };
  }
  return processClaimedJob(job);
}

async function processClaimedJob(job: ApplicationScreeningJob) {
  let progress: Record<string, unknown> = {};
  try {
    if (!await activeContext(job)) {
      await checkpoint(job, { outcome: "human_review_required" }, "escalated", "submission_superseded");
      return { processed: 1, outcome: "submission_superseded" };
    }
    let snapshot: ScreeningSnapshot;
    try { snapshot = parseScreeningSnapshot(job); }
    catch {
      await checkpoint(job, { outcome: "human_review_required", reason: "The submitted snapshot could not be validated. Human review is required." }, "escalated", "invalid_snapshot", reviewPath({}, null));
      return { processed: 1, outcome: "human_review_required" };
    }
    // Progress is written only by this worker; validate completed results again below
    // by constructing fresh cache envelopes through the shared review evaluator.
    if (job.resultJson) {
      try { const saved = JSON.parse(job.resultJson); if (saved && typeof saved === "object" && !Array.isArray(saved)) progress = saved; } catch { /* start a clean bounded attempt */ }
    }
    let notificationRetry = false;
    try { progress.notifications = await queueSubmissionNotices(job); }
    catch { notificationRetry = true; progress.notifications = { status: job.attempts < MAX_ATTEMPTS ? "retry_pending" : "unavailable" }; }
    const retryMail = notificationRetry && job.attempts < MAX_ATTEMPTS;
    const notificationError = notificationRetry ? "notification_enqueue_unavailable" : null;
    const receipt = completedMailRetry(job);
    if (job.lastErrorCode === "notification_enqueue_unavailable") {
      // No intermediate checkpoint: keep the completed assessment visible
      // throughout this attempt, even if mail delivery fails again.
      // A damaged or incompatible receipt must not be rebuilt as a pass
      // from cached panels. The worker already attempted screening once.
      if (!receipt) {
        if (progress.screeningFingerprint !== screeningFingerprint(job) || progress.screeningReason === "completed")
          progress = { notifications: progress.notifications, screeningReason: "assessment_unavailable" };
        progress.outcome = "human_review_required";
      }
      const written = await checkpoint(job, progress, retryMail ? "pending" : receipt?.status ?? "escalated", notificationError);
      return { processed: 1, outcome: written ? receipt?.outcome ?? "human_review_required" : "superseded" };
    }
    if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
    const results: AiReviewResult[] = [];
    const blocked = screeningBlock(snapshot);
    let stopProviderRequests = Boolean(blocked);
    // The review path comes first, so it survives if the allowance runs out.
    // Same fence as the other passes: record the attempt before paying for it.
    let model = readModelClassification(progress.classification);
    if (!blocked && !Object.hasOwn(progress, "classification")) {
      progress.classification = "unavailable";
      if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
      const answer = await classifyWithModel(snapshot);
      model = answer.result;
      progress.classification = model ?? "unavailable";
      if (!answer.reachable) stopProviderRequests = true;
      if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
    }
    const path = reviewPath(snapshot, model);
    for (const stage of [1, 2] as const) {
      const feedbackKey = stage === 1 ? "stage1AiFeedback" : "stage2AiFeedback";
      const key = `stage${stage}`;
      const resumed = progress[key];
      const cacheOnly = stopProviderRequests || Object.hasOwn(progress, key);
      if (resumed && typeof resumed === "object" && !Array.isArray(resumed)) {
        // The shared evaluator validates version, age, exact input fingerprint,
        // complete field schema and derived pass/red flags before cache reuse.
        snapshot[feedbackKey] = JSON.stringify(resumed);
      }
      if (!cacheOnly) {
        // Fence paid work before it begins. If the worker disappears after
        // dispatch, a replacement cannot know whether the provider billed it.
        progress[key] = unavailable("This assessment was interrupted. Human review is required.");
        if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
      }
      let result: AiReviewResult;
      try {
        result = blocked
          ? unavailable("No external screening. Human review is required.")
          : await evaluateStageSnapshot(stage, snapshot, job.applicantId, cacheOnly ? "cache-only" : "screening");
      }
      catch { result = unavailable("Automated review could not run within the available service allowance. Human review is required."); }
      if (result.status === "unavailable") stopProviderRequests = true;
      results.push(result); progress[key] = { ...result,
        reviewVersion: STAGE_REVIEW_VERSION, inputFingerprint: stageReviewFingerprint(stage, stageReviewInput(stage, snapshot)),
      };
      if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
    }
    const attention = attentionFlags(snapshot);
    const saved = progress.swarm && typeof progress.swarm === "object" ? progress.swarm : {};
    const resumedSwarm = readSubmissionSwarm(saved);
    const swarm: Partial<SubmissionSwarm> = {};
    for (const pass of swarmPasses) {
      if (!blocked && Object.hasOwn(saved, pass)) {
        // A mail retry or a recovered job never pays for the same pass twice.
        swarm[pass] = resumedSwarm[pass];
        if (swarm[pass] === "unavailable") stopProviderRequests = true;
        continue;
      }
      if (stopProviderRequests) {
        swarm[pass] = "unavailable";
        continue;
      }
      // Persist a conservative receipt *before* charging the allowance.
      // A crash during the request leaves this pass unavailable for human follow-up.
      swarm[pass] = "unavailable";
      progress.swarm = swarm;
      if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
      swarm[pass] = await assessSubmissionPass(snapshot, pass);
      if (swarm[pass] === "unavailable") stopProviderRequests = true;
      if (!await checkpoint(job, progress)) return { processed: 1, outcome: "superseded" };
    }
    const completeSwarm = readSubmissionSwarm(swarm);
    progress.swarm = completeSwarm;
    progress.screeningReason = blocked ?? (stopProviderRequests ? "assessment_unavailable" : "completed");
    const outcome = screeningOutcome(results[0], results[1], completeSwarm, attention);
    progress = { ...progress, outcome, attention, screeningFingerprint: screeningFingerprint(job),
      completedAt: typeof progress.completedAt === "string" && Number.isFinite(Date.parse(progress.completedAt)) ? progress.completedAt : new Date().toISOString() };
    const written = await checkpoint(job, progress, retryMail ? "pending" : outcome === "ready_for_human_decision" ? "completed" : "escalated", notificationError, path);
    if (written && outcome === "human_review_required" && (blocked !== "no_ai_permission" || attention.length)) {
      // Escalate to administrators without exposing findings outside the confidential review workspace.
      await notifyScreeningEscalation(job.applicationId, job.applicationVersion, job.applicantId).catch(() => undefined);
    }
    return { processed: 1, outcome: written ? outcome : "superseded" };
  } catch {
    const db = await getDb(); if (!db) throw new Error("screening_storage_unavailable");
    const { changes, outcome } = recoverInterruptedJob(job);
    await db.update(applicationScreeningJobs).set(changes)
      .where(and(eq(applicationScreeningJobs.id, job.id), eq(applicationScreeningJobs.leaseToken, job.leaseToken!)));
    if (changes.status !== "pending") await assignPathWithoutModel(job.applicationId).catch(() => undefined);
    return { processed: 1, outcome };
  }
}

function sanitizeScreeningStageResult(stage: 1 | 2, raw: unknown): AiReviewResult | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (value.status === "completed") {
    try {
      const { score, feedback, recommendations, hasRedFlags, fieldSuggestions } = value;
      const fieldScores = Array.isArray(value.fieldScores) ? value.fieldScores.map(field => {
        const { field: key, score, feedback, suggestion } = field; return { field: key, score, feedback, suggestion };
      }) : undefined;
      const validated = normalizeReviewJson({ score, feedback, recommendations, hasRedFlags, fieldSuggestions, fieldScores }, stage === 1 ? STAGE1_REVIEW_FIELDS : STAGE2_FIELDS);
      return { ...validated, fieldScores: validated.fieldScores.map(field => ({ ...field, color: getColorFromScore(field.score) })), status: "completed", issues: [], passed: validated.score >= 70 && !validated.hasRedFlags,
        cached: value.cached === true, ...(typeof value.reviewedAt === "string" && Number.isFinite(Date.parse(value.reviewedAt)) ? { reviewedAt: value.reviewedAt } : {}) };
    } catch { return unavailable("A validated automated assessment is unavailable. Human review is required."); }
  }
  if (value.status === "needs_information") {
    const fields: readonly string[] = stage === 1 ? STAGE1_FIELDS : STAGE2_FIELDS;
    const parsed = z.array(z.object({ field: z.string().refine(field => fields.includes(field)), reason: z.enum(["empty", "unresolved_placeholder"]) }).strict()).max(fields.length).safeParse(value.issues);
    return { status: "needs_information", score: null, passed: false, issues: parsed.success ? parsed.data : [], feedback: "Some submitted information needs clarification by the applicant or human reviewer.", recommendations: [], fieldScores: [], hasRedFlags: false };
  }
  return unavailable("Automated review is unavailable. Human review is required.");
}

/** Private server input only. Never return the job or snapshots to a browser. */
export async function currentScreeningJob(applicationId: number) {
  const db = await getDb(); if (!db) return null;
  const [version] = await db.select({ version: applicationVersions.version }).from(applicationVersions).where(eq(applicationVersions.applicationId, applicationId)).orderBy(desc(applicationVersions.version)).limit(1);
  if (!version) return null;
  const [job] = await db.select().from(applicationScreeningJobs).where(and(eq(applicationScreeningJobs.applicationId, applicationId), eq(applicationScreeningJobs.applicationVersion, version.version))).limit(1);
  return job ?? null;
}

/** Caller must authorize application access before calling this read helper. */
export async function getSubmissionScreeningStatus(applicationId: number) {
  const job = await currentScreeningJob(applicationId);
  return job && decodeSubmissionScreening(job);
}

/** A mail failure alone cannot establish that screening finished. A recorded
 * provider interruption or privacy stop can only expedite *human attention*.
 * Missing or damaged results never count as explicit unavailability. */
function validatedReceipt(saved: Record<string, unknown>, snapshot: ScreeningSnapshot,
  stage1: AiReviewResult | undefined, stage2: AiReviewResult | undefined, swarm: SubmissionSwarm,
  retryingMail: boolean) {
  if (!stage1 || !stage2 ||
      typeof saved.completedAt !== "string" || !Number.isFinite(Date.parse(saved.completedAt)) || Date.parse(saved.completedAt) > Date.now() ||
      !saved.swarm || typeof saved.swarm !== "object") return false;

  const rawSwarm = saved.swarm as Record<string, unknown>;
  // readSubmissionSwarm also maps malformed or absent panels to "unavailable".
  for (const pass of swarmPasses)
    if (swarm[pass] === "unavailable" && rawSwarm[pass] !== "unavailable") return false;
  const stageStopped = stage1.status === "unavailable" || stage2.status === "unavailable";
  if (stageStopped || swarmPasses.some(pass => swarm[pass] === "unavailable")) {
    if (saved.outcome !== "human_review_required" || swarm.standards !== "unavailable" ||
        (stageStopped && swarm.integrity !== "unavailable")) return false;
    if (saved.screeningReason !== "assessment_unavailable" &&
        (!z.enum(["provider_unavailable", "protocol_too_large", "identifier_check", "intake_closed"]).safeParse(saved.screeningReason).success ||
          stage1.status !== "unavailable" || stage2.status !== "unavailable" || swarm.integrity !== "unavailable")) return false;
  } else if (saved.screeningReason !== "completed" || (retryingMail && screeningBlock(snapshot))) return false;

  for (const stage of [1, 2] as const) {
    const review = stage === 1 ? stage1 : stage2;
    const raw = saved[stage === 1 ? "stage1" : "stage2"] as Record<string, unknown>;
    const data = stageReviewInput(stage, snapshot);
    if (raw.status !== review.status || raw.passed !== review.passed || !Array.isArray(raw.issues) ||
        raw.reviewVersion !== STAGE_REVIEW_VERSION || raw.inputFingerprint !== stageReviewFingerprint(stage, data) ||
        (review.status !== "completed" && raw.score !== null)) return false;
    if (review.status === "unavailable") {
      if (raw.issues.length || typeof raw.retryable !== "boolean" ||
          !z.enum(["timeout", "provider_unavailable", "invalid_response", "input_too_large"]).safeParse(raw.unavailableReason).success) return false;
      continue;
    }
    const preflight = stageReviewPreflight(stage, data);
    if (review.status === "needs_information") {
      if (preflight?.status !== "needs_information" || JSON.stringify(review.issues) !== JSON.stringify(preflight.issues)) return false;
    } else if (!review.reviewedAt || Date.parse(review.reviewedAt) > Date.parse(saved.completedAt) ||
        raw.issues.length || preflight) return false;
  }
  const flags = attentionFlags(snapshot);
  return Array.isArray(saved.attention) && JSON.stringify(saved.attention) === JSON.stringify(flags) &&
    saved.outcome === screeningOutcome(stage1, stage2, swarm, flags);
}

// Early receipts bound both stages but did not yet bind the entire swarm.
// They can inform a manual assessment only, never a standard screening pass.
// Limit that compatibility path to submissions and results predating the change.
const wholeReceiptIntroduced = Date.parse("2026-12-24T02:31:48Z");

export function hasRecordsEvidence(job: ApplicationScreeningJob, app: Application,
  frozenVersion: string, revision: string) {
  if (job.applicationId !== app.id || job.applicantId !== app.applicantId ||
      !["escalated", "completed"].includes(job.status) || job.lastErrorCode) return false;
  try {
    const raw = JSON.parse(job.snapshotJson);
    const frozen = JSON.parse(frozenVersion);
    const saved = JSON.parse(job.resultJson ?? "null");
    const snapshot = parseScreeningSnapshot(job);
    const keys = [...STAGE1_FIELDS, ...STAGE2_FIELDS, "fundingSource", "estimatedDuration",
      "retrospectiveDataSource", "clinicalTrialDetails", "studyProfileJson"] as const;
    if (!snapshot.allowAiScreening || raw.id !== app.id || raw.applicantId !== app.applicantId ||
        raw.submittedContent !== revision || raw.submissionCount !== app.submissionCount ||
        keys.some(key => (raw[key] ?? null) !== (app[key] ?? null) ||
          (frozen[key] ?? null) !== (app[key] ?? null))) return false;
    const legacy = !Object.hasOwn(saved, "screeningFingerprint") &&
      job.createdAt.getTime() < wholeReceiptIntroduced && Date.parse(saved.completedAt) < wholeReceiptIntroduced;
    if (!legacy && saved.screeningFingerprint !== screeningFingerprint(job)) return false;
    const stage1 = sanitizeScreeningStageResult(1, saved.stage1);
    const stage2 = sanitizeScreeningStageResult(2, saved.stage2);
    const swarm = readSubmissionSwarm(saved.swarm);
    if (stage1?.status !== "completed" || stage2?.status !== "completed" ||
        !Array.isArray(saved.attention) || saved.attention.length ||
        !validatedReceipt(saved, snapshot, stage1, stage2, swarm, false)) return false;
    if (job.status === "escalated" && saved.outcome !== "human_review_required") return false;
    return swarmPasses.every(pass => {
      const panel = swarm[pass];
      return panel !== "unavailable" && swarmDomains.every(domain => panel[domain].signal !== "red_flag");
    });
  } catch {
    return false;
  }
}

function completedMailRetry(job: ApplicationScreeningJob) {
  if (job.lastErrorCode !== "notification_enqueue_unavailable" || (job.status !== "running" && job.status !== "pending")) return;
  const { route, status, outcome } = decodeSubmissionScreening(job);
  if ((route === "standard" || route === "attention") && (status === "completed" || status === "escalated") && outcome)
    return { status, outcome };
}

/** A lost lease and a caught storage error have the same recovery rules.
 * Never replace a validated screening because a later mail attempt failed. */
function recoverInterruptedJob(job: ApplicationScreeningJob) {
  const released = { leaseToken: null, leaseUntil: null };
  if (job.attempts < MAX_ATTEMPTS) {
    return { outcome: "retry_scheduled", changes: {
      ...released, status: "pending" as const,
      nextAttemptAt: new Date(Date.now() + 30_000 * 2 ** (job.attempts - 1)),
      lastErrorCode: job.lastErrorCode === "notification_enqueue_unavailable" ? job.lastErrorCode : "screening_processing_unavailable",
    } };
  }
  const receipt = completedMailRetry(job);
  if (receipt) return { outcome: receipt.outcome, changes: { ...released, status: receipt.status } };
  return { outcome: "human_review_required", changes: {
    ...released, status: "escalated" as const, lastErrorCode: "screening_retry_exhausted",
    resultJson: JSON.stringify({ outcome: "human_review_required", reason: "Automated screening could not be completed. Human review is required." }),
  } };
}

/** Only the current, consented version can reach the decision desk. */
export function decodeSubmissionScreening(job: ApplicationScreeningJob) {
  let saved: Record<string, unknown> = {};
  try { const parsed = JSON.parse(job.resultJson || "{}"); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed; } catch { /* pending or unavailable result */ }
  const stage1 = sanitizeScreeningStageResult(1, saved.stage1), stage2 = sanitizeScreeningStageResult(2, saved.stage2);
  const finished = saved.outcome === "ready_for_human_decision" || saved.outcome === "human_review_required";
  const attention = Array.isArray(saved.attention) ? [...new Set(saved.attention.filter(isAttentionCheck))] : [];
  const swarm = readSubmissionSwarm(saved.swarm);
  const assessed = finished ? stage1 && stage2 && saved.outcome === "ready_for_human_decision"
    ? screeningOutcome(stage1, stage2, swarm, attention) : "human_review_required" : undefined;

  let snapshot: ScreeningSnapshot | undefined;
  try { snapshot = parseScreeningSnapshot(job); } catch { /* malformed snapshot */ }
  const active = job.status === "pending" || job.status === "running";
  const retryingMail = active && job.lastErrorCode === "notification_enqueue_unavailable" &&
    saved.inAppNotificationsQueued === true &&
    z.object({ status: z.literal("retry_pending") }).strict().safeParse(saved.notifications).success;
  // A completed job cannot turn stale evidence into an expedited candidate.
  // Preserve the human path for legacy results without a bound receipt.
  const verified = (retryingMail || job.status === "completed") && snapshot?.allowAiScreening === true &&
    saved.screeningFingerprint === screeningFingerprint(job) &&
    validatedReceipt(saved, snapshot, stage1, stage2, swarm, retryingMail);
  const mailOnly = retryingMail && verified;
  const outcome = !active && !verified && assessed === "ready_for_human_decision"
    ? "human_review_required" as const : assessed;
  const route = !snapshot?.allowAiScreening || job.lastErrorCode === "submission_superseded" ? "blocked" as const
    : active && !mailOnly ? "pending" as const
    : !outcome ? "blocked" as const
    : (job.status === "completed" || mailOnly) && outcome === "ready_for_human_decision" &&
      saved.screeningReason === "completed" && Array.isArray(saved.attention) && saved.attention.length === 0
      ? "standard" as const : "attention" as const;
  return { route, version: job.applicationVersion, status: outcome && (!active || mailOnly) ? (outcome === "ready_for_human_decision" ? "completed" as const : "escalated" as const) : job.status,
    ...(saved.screeningReason === "no_ai_permission" ? { localChecksOnly: true } : {}),
    outcome, stage1, stage2, ...(finished && saved.swarm ? { swarm } : {}),
    ...(attention.length ? { attention: attention.map(id => ({ id, titleEn: ATTENTION_CHECKS[id][0], titleAr: ATTENTION_CHECKS[id][1] })) } : {}),
    ...(typeof saved.completedAt === "string" && Number.isFinite(Date.parse(saved.completedAt)) ? { completedAt: saved.completedAt } : {}),
    ...(job.lastErrorCode ? { lastError: job.lastErrorCode === "notification_enqueue_unavailable" ? "Email notification could not be queued; the assessment remains available here." : "Automated processing could not be completed for this submission. Human review is required." } : {}),
  };
}

/** Owner worklist. Use the latest immutable version, not the last successful
 * assessment. No investigator identity, protocol text or job payload leaves here. */
export async function formalScreeningQueue(ownerId: number, before?: number) {
  const db = await getDb();
  if (!db) throw new Error("Screening queue unavailable");
  const rows = await db.select({ id: applications.id, version: applicationVersions.version,
    job: applicationScreeningJobs }).from(applications)
    .leftJoin(applicationVersions, and(eq(applicationVersions.applicationId, applications.id),
      eq(applicationVersions.version, sql<number>`(SELECT MAX(v.version) FROM application_versions v WHERE v.applicationId = ${applications.id})`)))
    .leftJoin(applicationScreeningJobs, and(eq(applicationScreeningJobs.applicationId, applications.id),
      eq(applicationScreeningJobs.applicantId, applications.applicantId),
      eq(applicationScreeningJobs.applicationVersion, applicationVersions.version)))
    .where(and(availableWork(), inArray(applications.status, ["pending_admin", "under_review"]),
      sql`${applications.submittedAt} IS NOT NULL`, ne(applications.applicantId, ownerId),
      before ? lt(applications.id, before) : undefined)).orderBy(desc(applications.id)).limit(16);
  return {
    entries: rows.slice(0, 15).map(({id, version, job}) => ({id, version,
      route: job ? decodeSubmissionScreening(job).route : "blocked" as const})),
    next: rows.length > 15 ? rows[14].id : null,
  };
}

let screeningPoller: ReturnType<typeof startScreeningQueue> | null = null;

/** Start work on a fresh submission now instead of waiting for the idle poll. */
export function wakeSubmissionScreeningWorker(): void { screeningPoller?.wake(); }

/** Only the owner reviewing another applicant can see detailed findings. Other viewers receive progress only. */
export function applicantScreeningView(status: Awaited<ReturnType<typeof getSubmissionScreeningStatus>>) {
  if (!status) return null;
  const active = status.status === "pending" || status.status === "running";
  return { status: active ? status.status : "completed" as const, audience: "applicant" as const };
}

export function startSubmissionScreeningWorker(): () => Promise<void> {
  if (screeningPoller) return async () => {};
  const poller = startScreeningQueue(async busy => {
    const claim = await claimJob(undefined, busy);
    if (claim && "recovered" in claim) await assignPathWithoutModel().catch(() => undefined);
    return claim;
  }, processClaimedJob);
  screeningPoller = poller;
  // Covers jobs that ended in a crash, and open cases from before this release.
  void assignPathWithoutModel().catch(() => console.warn("[submission-screening] Review paths will be assigned at the next start"));
  return async () => {
    await poller.stop();
    if (screeningPoller === poller) screeningPoller = null;
  };
}
