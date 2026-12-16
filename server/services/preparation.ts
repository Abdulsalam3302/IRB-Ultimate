import { createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import {
  applications,
  auditLog,
  fileUploads,
  researchAuthors,
  users,
  type Application,
} from "../../drizzle/schema";
import { auditActorRole, getDb, type DatabaseTransaction } from "../db";
import { preparationEnabled } from "./intake";
import {
  listPreparationRequirements,
  STAGE1_FIELDS,
  STAGE2_FIELDS,
} from "./irb.validation";

export const PREPARATION_ACTION = "draft_pre_registered";
const FIELDS = [
  "id",
  "applicantId",
  ...STAGE1_FIELDS,
  ...STAGE2_FIELDS,
  "fundingSource",
  "estimatedDuration",
  "questionnaireFileUrl",
  "retrospectiveDataSource",
  "clinicalTrialDetails",
  "supplementaryFilesJson",
  "labHeadApproval",
  "labHeadName",
  "labHeadEmail",
  "labHeadPhone",
  "previousIrbApproval",
  "additionalDocumentsUrl",
  "rejectionFileUrl",
  "nbceCertificateUrl",
] as const;
const drafts = new Set([
  "draft",
  "declaration_pending",
  "stage1_pending",
  "stage1_failed",
  "stage2_pending",
  "stage2_failed",
]);
type Reader = Pick<DatabaseTransaction, "select">;
type Receipt = { reference: string; createdAt: Date; current: boolean };

export function isDraft(app: Application) {
  return (
    // A historical Stage 2 pass used "submitted" before the applicant
    // actually sent anything. Only recognize untouched first-round drafts.
    (drafts.has(app.status) ||
      (app.status === "submitted" &&
        app.submissionCount === 1 &&
        !app.adminNotes &&
        !app.rejectionReason &&
        !app.retractionReason &&
        !app.retractedByUserId)) &&
    !app.submittedAt &&
    !app.irbNumber &&
    !app.humanDecisionAt &&
    !app.humanDecisionByUserId &&
    !app.approvedAt &&
    !app.retractedAt &&
    !app.certificateUrl &&
    !app.retractionCertificateUrl
  );
}

// Bind the acknowledgement to protocol content, co-investigators and immutable
// file records. Re-running advisory AI or re-saving identical text is harmless.
// Never copy protocol, PI data, filenames or storage locations to the audit log.
export async function draftRevision(reader: Reader, app: Application) {
  const authorIds = await reader
    .select({ id: researchAuthors.id })
    .from(researchAuthors)
    .where(eq(researchAuthors.applicationId, app.id))
    .orderBy(researchAuthors.id);
  const files = await reader
    .select({ id: fileUploads.id })
    .from(fileUploads)
    .where(
      and(
        eq(fileUploads.applicationId, app.id),
        eq(fileUploads.userId, app.applicantId)
      )
    )
    .orderBy(fileUploads.id);
  const revision = createHash("sha256")
    .update(
      JSON.stringify(["draft-v1", FIELDS.map(k => app[k]), authorIds, files])
    )
    .digest("hex");
  return revision;
}

async function state(reader: Reader, app: Application) {
  const revision = await draftRevision(reader, app);
  const rows = await reader
    .select({ details: auditLog.details, createdAt: auditLog.createdAt })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.applicationId, app.id),
        eq(auditLog.userId, app.applicantId),
        eq(auditLog.action, PREPARATION_ACTION)
      )
    )
    .orderBy(desc(auditLog.id))
    .limit(1);
  let receipt: Receipt | null = null;
  if (rows.length) {
    const match = /^(PREP\.[A-F0-9]{24}) v1 ([a-f0-9]{64})$/.exec(
      rows[0].details ?? ""
    );
    if (!match)
      throw new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: "Receipt unavailable.",
      });
    receipt = {
      reference: match[1],
      createdAt: rows[0].createdAt,
      current: revision === match[2],
    };
  }
  return {
    eligible: listPreparationRequirements(app).length === 0,
    revision,
    receipt,
  };
}

export async function preparationStatus(app: Application) {
  if (!preparationEnabled() || !isDraft(app)) return null;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return state(db, app);
}

export async function registerPreparation(
  userId: number,
  input: {
    id: number;
    revision: string;
    acknowledge: true;
  }
): Promise<Receipt> {
  if (!preparationEnabled() || input.acknowledge !== true) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Draft pre-registration unavailable.",
    });
  }
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db.transaction(async tx => {
    // Use the same lock order as account erasure, file attachment and final submission.
    const [account] = await tx
      .select({ method: users.loginMethod })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (
      !account ||
      account.method === "deleted" ||
      account.method === "digital_reviewer"
    )
      throw new TRPCError({ code: "UNAUTHORIZED" });
    const [app] = await tx
      .select()
      .from(applications)
      .where(eq(applications.id, input.id))
      .for("update");
    if (!app) throw new TRPCError({ code: "NOT_FOUND" });
    if (app.applicantId !== userId) throw new TRPCError({ code: "FORBIDDEN" });
    if (!isDraft(app))
      throw new TRPCError({
        code: "CONFLICT",
        message: "An unsubmitted draft is required.",
      });
    const { eligible, revision, receipt } = await state(tx, app);
    if (revision !== input.revision)
      throw new TRPCError({
        code: "CONFLICT",
        message: "The draft changed. Refresh and confirm the new version.",
      });
    if (!eligible)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Complete your draft before pre-registration.",
      });
    if (receipt?.current) return receipt;
    // Receipt numbers are deliberately outside the official verification namespace.
    const reference = "PREP." + randomBytes(12).toString("hex").toUpperCase();
    const createdAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    await tx.insert(auditLog).values({
      applicationId: app.id,
      userId,
      actorRole: auditActorRole(userId),
      action: PREPARATION_ACTION,
      createdAt,
      details: reference + " v1 " + revision,
    });
    return { reference, createdAt, current: true };
  });
}
