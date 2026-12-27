import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { applications, auditLog, notifications, reviewAssignments } from "../../drizzle/schema";
import { workClaims } from "../../drizzle/workSchema";
import { safeLogError } from "../_core/safeLog";
import { getDb } from "../db";
import { enqueueAdministrativeEmail } from "../email/events";
import { revisionFields } from "./governance";
import { decisionAuthority } from "./quickDecision";
import { retryWriteConflict } from "./retryWriteConflict";
import { draftRevision } from "./submissionRevision";
import { changed, currentWork, denied, notifyAdministrators } from "./workControl";

export const requestChangesInput = z
  .object({
    applicationId: z.number().int().positive(),
    round: z.number().int().positive(),
    // The exact submission shown on screen, as for a decision.
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    reason: z.string().trim().min(10).max(2000),
    signerName: z.string().trim().max(160)
      .refine(s => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s), "Use one line of text.").optional(),
  })
  .strict();

/** Send the application back with one clear note. Not a decision: no vote, no
 * certificate, and the applicant can resubmit at once. */
export async function requestChanges(userId: number, input: z.infer<typeof requestChangesInput>) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  const applicantId = await retryWriteConflict(() => db.transaction(async tx => {
    const [app] = await tx.select().from(applications).where(eq(applications.id, input.applicationId)).for("update");
    if (!app) throw denied();
    const actor = await decisionAuthority(tx, userId, app, true);
    if (actor.level === "member") throw denied();
    if (!["under_review", "pending_admin"].includes(app.status) || !app.submittedAt || app.submissionCount !== input.round)
      throw changed();
    const pause = await currentWork(tx, app);
    if (pause && pause.state !== "claimed")
      throw new TRPCError({ code: "CONFLICT", message: "This application is on hold. Resume it first." });
    if (await draftRevision(tx, app) !== input.revision) throw changed();
    await tx.update(applications).set({ ...revisionFields, adminNotes: null, rejectionReason: input.reason })
      .where(eq(applications.id, app.id));
    await tx.update(reviewAssignments).set({ status: "expired" })
      .where(and(eq(reviewAssignments.applicationId, app.id), eq(reviewAssignments.status, "pending")));
    await tx.delete(workClaims).where(eq(workClaims.applicationId, app.id));
    await tx.insert(notifications).values({
      userId: app.applicantId, applicationId: app.id, type: "resubmission_required",
      title: "Changes requested | طلب تعديلات",
      message: "Open your application to see what to change. افتح طلبك للاطلاع على التعديلات المطلوبة.",
    });
    await tx.insert(auditLog).values({
      applicationId: app.id, userId, action: "revision_requested",
      actorRole: actor.level === "administrator" ? "admin" : "senior",
      details: JSON.stringify({ round: app.submissionCount, signer: input.signerName || actor.name || null, reason: input.reason }),
    });
    await notifyAdministrators(tx, userId, "revision_requested", app.id);
    return app.applicantId;
  }));
  // The note itself stays in the application and never travels by email.
  await enqueueAdministrativeEmail({
    userId: applicantId,
    eventId: `revision:${input.applicationId}:round:${input.round}`,
    category: "transactional",
    subjectEn: "Application changes requested",
    subjectAr: "تعديلات مطلوبة على طلبك",
    bodyEn: "Open your application to see the changes the committee asked for, then submit it again.",
    bodyAr: "افتح طلبك للاطلاع على التعديلات التي طلبتها اللجنة ثم أعد تقديمه.",
  }).catch(error => console.warn("[Decision] Revision email unavailable; notice saved in the app", safeLogError(error)));
  return { success: true as const };
}
