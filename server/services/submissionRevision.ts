import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  fileUploads,
  researchAuthors,
  type Application,
} from "../../drizzle/schema";
import type { DatabaseTransaction } from "../db";
import { STAGE1_FIELDS, STAGE2_FIELDS } from "./irb.validation";

type Reader = Pick<DatabaseTransaction, "select">;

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
  return contentRevision(app, authorIds, files);
}

/** The same hash from rows already in memory, so a queue page needs no query per row. */
export function contentRevision(
  app: Application,
  authorIds: { id: number }[],
  files: { id: number }[]
) {
  return createHash("sha256")
    .update(
      // Preserve the exact prior hash for submissions created before site capture.
      JSON.stringify(["draft-v1", FIELDS.map(k => app[k]), authorIds, files,
        ...(app.studyProfileJson != null ? [app.studyProfileJson] : [])])
    )
    .digest("hex");
}

// Include the round and declarations so an earlier consent cannot be
// replayed on an appeal, even when protocol wording is unchanged.
export async function formalSubmissionRevision(
  reader: Reader,
  app: Application
) {
  const content = await draftRevision(reader, app);
  return createHash("sha256")
    .update(
      JSON.stringify([
        "formal-v1",
        content,
        app.submissionCount,
        app.submittedAt,
        app.declarationHonesty,
        app.declarationNbceCertification,
        app.declarationConsentTruth,
        app.declarationAcceptPolicy,
        app.declarationCompletedAt,
        // The applicant consents to one committee. Keep the exact earlier hash
        // for the main committee.
        ...(app.institutionId != null ? [{ institutionId: app.institutionId }] : []),
      ])
    )
    .digest("hex");
}
