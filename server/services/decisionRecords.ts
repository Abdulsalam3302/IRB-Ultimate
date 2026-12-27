import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { applications, applicationVersions, auditLog, notifications, reviewAssignments, users } from "../../drizzle/schema";
import { appeals } from "../../drizzle/governanceSchema";
import { applicationScreeningJobs } from "../../drizzle/screeningSchema";
import { workClaims } from "../../drizzle/workSchema";
import { DECISION_ROUTES, decisionRouteLabel } from "../../shared/decisionRoutes";
import { csvCell } from "../applicationExport";
import { hasDecisionProvenance } from "../certificateV2";
import { getDb, reportedDecisions, type DatabaseTransaction as Tx } from "../db";
import { decisionAuthority, line } from "./quickDecision";
import { retryWriteConflict } from "./retryWriteConflict";
import { draftRevision } from "./submissionRevision";
import { applicationIn } from "./tenant";
import { changed, denied, notifyAdministrators } from "./workControl";

const id = z.number().int().positive();
const reason = z.string().trim().min(10).max(2000);

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db;
}

/** Lock the application, then recheck who is asking, in one transaction. */
async function onRecord<T>(userId: number, applicationId: number,
  work: (tx: Tx, app: typeof applications.$inferSelect, actor: Awaited<ReturnType<typeof decisionAuthority>>) => Promise<T>) {
  const db = await database();
  return retryWriteConflict(() => db.transaction(async tx => {
    const [app] = await tx.select().from(applications).where(eq(applications.id, applicationId)).for("update");
    if (!app) throw new TRPCError({ code: "NOT_FOUND" });
    return work(tx, app, await decisionAuthority(tx, userId, app, true));
  }));
}

export const retractInput = z.object({
  applicationId: id, reason, signerName: line(160).optional(), minutesReference: line(200).optional(),
});
/** Withdraw an approval. The original decision and its signer stay on record. */
export function retractDecision(userId: number, input: z.infer<typeof retractInput>) {
  return onRecord(userId, input.applicationId, async (tx, app, actor) => {
    if (actor.level === "member") throw denied();
    if (app.status !== "approved" || !hasDecisionProvenance(app)) throw changed();
    await tx.update(applications).set({ status: "retracted", retractedByUserId: userId, retractedAt: new Date(),
      retractionReason: input.reason, retractionCertificateUrl: null }).where(eq(applications.id, app.id));
    await tx.insert(auditLog).values({ applicationId: app.id, userId, actorRole: actor.level === "administrator" ? "admin" : "senior",
      action: "admin_retracted", details: JSON.stringify({ decisionBasis: actor.level, signer: input.signerName || actor.name,
        committee: app.decisionCommittee, irbNumber: app.irbNumber, reason: input.reason, minutesReference: input.minutesReference || undefined }) });
    await notifyAdministrators(tx, userId, "admin_retracted", app.id);
    const [updated] = await tx.select().from(applications).where(eq(applications.id, app.id));
    return updated;
  });
}

export const reopenInput = z.object({ applicationId: id, reason }).strict();
/** Send a rejection back to review. Earlier votes stop counting. */
export function reopenDecision(userId: number, input: z.infer<typeof reopenInput>) {
  return onRecord(userId, input.applicationId, async (tx, app, actor) => {
    if (actor.level !== "administrator") throw denied();
    if (!["rejected", "permanently_rejected"].includes(app.status) || !app.submittedAt || !app.humanDecisionAt) throw changed();
    const [pending] = await tx.select({ id: appeals.id }).from(appeals)
      .where(and(eq(appeals.applicationId, app.id), eq(appeals.outcome, "pending"))).limit(1).for("update");
    if (pending) throw new TRPCError({ code: "CONFLICT", message: "An appeal is waiting. Decide the appeal first." });
    // The decision recorded the final path over the category that was submitted.
    // Put the submitted one back, or the next reviewer would see an altered file.
    const [job] = await tx.select({ snapshot: applicationScreeningJobs.snapshotJson }).from(applicationScreeningJobs)
      .where(eq(applicationScreeningJobs.applicationId, app.id)).orderBy(desc(applicationScreeningJobs.applicationVersion)).limit(1);
    let irbCategory = app.irbCategory;
    if (job) {
      const saved = JSON.parse(job.snapshot);
      irbCategory = saved.irbCategory ?? null;
      if (saved.submittedContent !== await draftRevision(tx, { ...app, irbCategory }))
        throw new TRPCError({ code: "CONFLICT", message: "The file changed after the decision. Ask the applicant to submit again." });
    } else {
      const [version] = await tx.select({ id: applicationVersions.id }).from(applicationVersions)
        .where(eq(applicationVersions.applicationId, app.id)).limit(1);
      if (!version) throw changed();
    }
    await tx.update(applications).set({ status: "pending_admin", irbCategory, humanDecisionAt: null, humanDecisionByUserId: null,
      rejectionReason: null, adminNotes: null, certificateUrl: null, decisionMethod: null, decisionSignerName: null, decisionCommittee: null })
      .where(eq(applications.id, app.id));
    await tx.update(reviewAssignments).set({ status: "expired" })
      .where(and(eq(reviewAssignments.applicationId, app.id), ne(reviewAssignments.status, "expired")));
    await tx.delete(workClaims).where(eq(workClaims.applicationId, app.id));
    await tx.insert(auditLog).values({ applicationId: app.id, userId, actorRole: "admin", action: "decision_reopened",
      details: JSON.stringify({ signer: actor.name, reason: input.reason, round: app.submissionCount, committee: app.decisionCommittee,
        previous: { status: app.status, method: app.decisionMethod, signer: app.decisionSignerName, signerUserId: app.humanDecisionByUserId,
          decidedAt: app.humanDecisionAt, category: app.irbCategory, reason: app.rejectionReason } }) });
    await notifyAdministrators(tx, userId, "decision_reopened", app.id);
    await tx.insert(notifications).values({ userId: app.applicantId, applicationId: app.id, type: "general",
      title: "Back in review | أعيد إلى المراجعة",
      message: "The committee is looking at your application again. You do not need to do anything. اللجنة تراجع طلبك من جديد. لا يلزمك أي إجراء." });
    return { success: true as const };
  });
}

const correctable = { researchTitle: line(2000), principalInvestigator: line(255), piInstitution: line(255), piDepartment: line(255) };
const filled = z.string().trim().min(1, "This cannot be empty.");
export const correctInput = z.object({
  applicationId: id, reason,
  changes: z.object({
    researchTitle: filled.pipe(correctable.researchTitle).optional(),
    principalInvestigator: filled.pipe(correctable.principalInvestigator).optional(),
    piInstitution: filled.pipe(correctable.piInstitution).optional(),
    piDepartment: filled.pipe(correctable.piDepartment).optional(),
  }).strict(),
}).strict();
/** Fix a typing error on an issued record. The number, the decision and the
 * submitted version never change, and both values stay in the log. */
export function correctRecord(userId: number, input: z.infer<typeof correctInput>) {
  return onRecord(userId, input.applicationId, async (tx, app, actor) => {
    if (actor.level !== "administrator") throw denied();
    if (!["approved", "retracted"].includes(app.status) || !hasDecisionProvenance(app)) throw changed();
    const keys = (Object.keys(correctable) as (keyof typeof correctable)[])
      .filter(key => input.changes[key] !== undefined && input.changes[key] !== app[key]);
    if (!keys.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Nothing to correct." });
    // Both saved copies are made again from the corrected record.
    await tx.update(applications).set({ ...Object.fromEntries(keys.map(key => [key, input.changes[key]])),
      certificateUrl: null, retractionCertificateUrl: null }).where(eq(applications.id, app.id));
    await tx.insert(auditLog).values({ applicationId: app.id, userId, actorRole: "admin", action: "record_corrected",
      details: JSON.stringify({ signer: actor.name, reason: input.reason, irbNumber: app.irbNumber, committee: app.decisionCommittee,
        changes: Object.fromEntries(keys.map(key => [key, { before: app[key], after: input.changes[key] }])) }) });
    await notifyAdministrators(tx, userId, "record_corrected", app.id);
    await tx.insert(notifications).values({ userId: app.applicantId, applicationId: app.id, type: "general",
      title: "Certificate corrected | تصحيح الشهادة",
      message: `The details on your certificate were corrected. The number ${app.irbNumber} is the same. Download the new copy. صُححت بيانات شهادتك والرقم لم يتغير. نزّل النسخة الجديدة.` });
    const [updated] = await tx.select().from(applications).where(eq(applications.id, app.id));
    return updated;
  });
}

export const decisionActions = ["admin_approved", "admin_rejected", "admin_retracted", "decision_reopened",
  "record_corrected", "appeal_upheld", "appeal_reopened"] as const;
const levels = { admin: "administrator", senior: "senior", committee: "member", user: null } as const;
/** How older entries, written before one-tap decisions, named their method. */
const olderMethods: Record<string, string> = { minutes: "committee_minutes", signed_minutes: "committee_minutes" };
const text = (value: unknown) => typeof value === "string" && value.trim() ? value : null;

export const logInput = z.object({ before: id.optional(), institutionId: id.nullable().optional() }).strict();
/** Who decided what, how, and why. Newest first. */
export async function decisionLog(input: z.infer<typeof logInput>) {
  const db = await database();
  const rows = await db.select({ id: auditLog.id, applicationId: applications.id, at: auditLog.createdAt, action: auditLog.action,
    details: auditLog.details, role: auditLog.actorRole, actorName: users.name, title: applications.researchTitle,
    category: applications.irbCategory, irbNumber: applications.irbNumber, retractionReason: applications.retractionReason })
    .from(auditLog).innerJoin(applications, eq(applications.id, auditLog.applicationId)).leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(inArray(auditLog.action, [...decisionActions]), input.before ? lt(auditLog.id, input.before) : undefined,
      // null asks for the main committee. Leave it out for every committee.
      input.institutionId === undefined ? undefined : applicationIn(input.institutionId)))
    .orderBy(desc(auditLog.id)).limit(51);
  const entries = rows.slice(0, 50).map(({ details, role, retractionReason, ...row }) => {
    let saved: Record<string, unknown> = {};
    try { const value = JSON.parse(details ?? ""); if (value && typeof value === "object") saved = value; } catch { /* Older entries are plain text. */ }
    const basis = String(saved.decisionBasis ?? "");
    return { ...row, actorLevel: role && levels[role], signer: text(saved.signer) ?? row.actorName,
      method: Object.hasOwn(DECISION_ROUTES, basis) ? basis : olderMethods[basis] ?? null,
      committee: text(saved.committee) ?? text(saved.issuingInstitution),
      category: (text(saved.finalCategory) as typeof row.category) ?? row.category,
      irbNumber: text(saved.irbNumber) ?? row.irbNumber,
      reason: text(saved.reason) ?? text(saved.notes) ?? (row.action === "admin_retracted" ? retractionReason : null) };
  });
  return { entries, next: rows.length > 50 ? entries[49].id : null };
}

const riyadhDay = (date: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Riyadh" }).format(date);
const riyadhTime = (date: Date | null) => date ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "medium" }).format(date) : "";
const day = z.union([z.iso.date(), z.date().transform(riyadhDay)]);
export const registerInput = z.object({ from: day, to: day }).strict().refine(range => range.from <= range.to, "Check the dates.");
const registerLimit = 5000;

/** Every approval in a period, including withdrawn ones, for audit by an institution or NCBE. */
export async function approvalRegisterCsv(userId: number, { from, to }: z.infer<typeof registerInput>) {
  const db = await database();
  const start = new Date(`${from}T00:00:00+03:00`);
  const end = new Date(new Date(`${to}T00:00:00+03:00`).getTime() + 86_400_000);
  const rows = await db.select().from(applications).where(and(or(reportedDecisions.approved, reportedDecisions.retracted),
    gte(applications.approvedAt, start), lt(applications.approvedAt, end)))
    .orderBy(asc(applications.approvedAt), asc(applications.id)).limit(registerLimit + 1);
  if (rows.length > registerLimit) throw new TRPCError({ code: "BAD_REQUEST", message: "Too many approvals. Choose a shorter period." });
  const header = ["IRB number", "Status", "Approved (Riyadh time)", "Withdrawn (Riyadh time)", "Study title", "Principal investigator",
    "Institution", "Department", "Study type", "Review path", "Issuing committee", "How it was decided", "Decided by", "Application"];
  const csv = "\uFEFF" + [header, ...rows.map(app => [app.irbNumber, app.status === "retracted" ? "withdrawn" : "approved",
    riyadhTime(app.approvedAt), riyadhTime(app.retractedAt), app.researchTitle, app.principalInvestigator, app.piInstitution, app.piDepartment,
    app.researchType, app.irbCategory, app.decisionCommittee, decisionRouteLabel(app.decisionMethod), app.decisionSignerName, String(app.id)])]
    .map(cells => cells.map(cell => csvCell(cell ?? "")).join(",")).join("\r\n") + "\r\n";
  await db.insert(auditLog).values({ userId, actorRole: "admin", action: "approval_register_exported", details: `${from} to ${to}, ${rows.length} rows` });
  return { filename: `approval-register-${from}-to-${to}.csv`, csv };
}
