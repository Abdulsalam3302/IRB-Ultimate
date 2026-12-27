import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  applicationVersions,
  auditLog,
  committeeMembers,
  reviewAssignments,
  users,
  type Application,
} from "../../drizzle/schema";
import { chairAuthority, chairProfiles } from "../../drizzle/governanceSchema";
import { institutions } from "../../drizzle/institutionSchema";
import { applicationScreeningJobs, type ApplicationScreeningJob } from "../../drizzle/screeningSchema";
import { workClaims } from "../../drizzle/workSchema";
import { effectiveCategory, votesToDecide, type DecisionRoute } from "../../shared/decisionRoutes";
import { PLATFORM } from "../../shared/branding";
import { getDb, type DatabaseTransaction as Tx } from "../db";
import { issuanceEnabled } from "./intake";
import { listMissingRequirements } from "./irb.validation";
import { retryWriteConflict } from "./retryWriteConflict";
import { draftRevision } from "./submissionRevision";
import { decodeSubmissionScreening } from "./submissionScreening";
import { committeeActive, independent, isConflicted, sameCommittee, staffSeat } from "./tenant";
import { changed, currentWork, denied, eligibleSeat, humanAccount, notifyAdministrators } from "./workControl";

export const line = (max: number) =>
  z.string().trim().max(max).refine(s => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s), "Use one line of text.");

export const quickDecisionInput = z
  .object({
    applicationId: z.number().int().positive(),
    round: z.number().int().positive(),
    decision: z.enum(["approved", "rejected"]),
    // The exact submission shown on screen. A stale screen can never decide.
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    reason: z.string().trim().max(4000).optional(),
    // Several people can share one office account. Record who pressed the button.
    signerName: line(160).optional(),
    // True when the screen listed open AI concerns or an unfinished AI check.
    acknowledged: z.boolean().optional(),
  })
  .strict()
  .refine(input => input.decision === "approved" || (input.reason?.length ?? 0) >= 10, {
    message: "Give the applicant a short reason.",
    path: ["reason"],
  });
export type QuickDecision = z.infer<typeof quickDecisionInput>;
export type Authority = { level: "administrator" | "senior" | "member"; seatId: number | null };

/** The one place that says who may decide which application. */
export async function decisionAuthority(tx: Tx, userId: number, app: Application, lock = false): Promise<Authority & { name: string | null }> {
  const query = tx.select({ role: users.role, name: users.name }).from(users)
    .where(and(eq(users.id, userId), humanAccount));
  const [actor] = await (lock ? query.for("update") : query);
  if (!actor) throw denied();
  if (await isConflicted(tx, userId, app.id))
    throw new TRPCError({ code: "FORBIDDEN", message: "You are listed on this study. Another person must decide." });
  const seat = await staffSeat(tx, userId, app, lock);
  if (actor.role === "admin") return { level: "administrator", seatId: seat?.id ?? null, name: actor.name };
  if (!seat) throw denied();
  return { level: seat.isSenior ? "senior" : "member", seatId: seat.id, name: actor.name };
}

/** Which committee's name goes on the record. One lookup for a whole page. */
export async function committeeNames(tx: Tx, apps: Pick<Application, "institutionId">[]) {
  const ids = [...new Set(apps.flatMap(app => app.institutionId ?? []))];
  const homes = ids.length ? await tx.select({ id: institutions.id, name: institutions.name, committee: institutions.committeeName })
    .from(institutions).where(inArray(institutions.id, ids)) : [];
  const [chair] = await tx.select({ name: chairAuthority.committeeName, removedAt: chairProfiles.removedAt }).from(chairAuthority)
    .leftJoin(chairProfiles, and(eq(chairProfiles.userId, chairAuthority.userId), eq(chairProfiles.revision, chairAuthority.revision)))
    .orderBy(desc(chairAuthority.recordedAt), desc(chairAuthority.revision)).limit(1);
  const main = (chair && !chair.removedAt && chair.name) || PLATFORM.nameEn;
  return (app: Pick<Application, "institutionId">) => {
    if (!app.institutionId) return main.slice(0, 200);
    const home = homes.find(row => row.id === app.institutionId);
    return (home?.committee || home?.name || "Institution committee").slice(0, 200);
  };
}

/** What the AI said about the current submission, and whether the text on
 * screen is still the text that was submitted. */
export function readEvidence(app: Application, revision: string, version: number | null, job: ApplicationScreeningJob | undefined) {
  // Submissions older than the screening worker have no job to compare with.
  let intact = !job && version !== null;
  if (job) try {
    const saved = JSON.parse(job.snapshotJson);
    intact = !!saved && saved.submissionCount === app.submissionCount && saved.submittedContent === revision;
  } catch { /* An unreadable snapshot is never an intact submission. */ }
  const screening = job ? decodeSubmissionScreening(job) : null;
  const route = screening?.route ?? ("blocked" as const);
  return { version, revision, intact, screening, route,
    // One tap needs a finished, clean AI check on an exempt or expedited study.
    oneTap: intact && route === "standard" && !!app.aiCategory && app.aiCategory !== "full_board" };
}

export async function submissionEvidence(tx: Tx, app: Application, lock = false) {
  const versions = tx.select({ number: applicationVersions.version }).from(applicationVersions)
    .where(eq(applicationVersions.applicationId, app.id)).orderBy(desc(applicationVersions.version)).limit(1);
  const [version] = await (lock ? versions.for("update") : versions);
  const jobs = version && tx.select().from(applicationScreeningJobs).where(and(
    eq(applicationScreeningJobs.applicationId, app.id), eq(applicationScreeningJobs.applicantId, app.applicantId),
    eq(applicationScreeningJobs.applicationVersion, version.number))).limit(1);
  const [job] = jobs ? await (lock ? jobs.for("update") : jobs) : [];
  return readEvidence(app, await draftRevision(tx, app), version?.number ?? null, job);
}

/** Independent votes that count now, oldest first, for one or many applications.
 * `lock` reads the newest committed votes. TiDB fixes a plain read at the start of
 * the transaction, so two members voting together would each miss the other. */
export function liveVotes(tx: Tx, ids: number[], lock = false) {
  const query = tx.select({ applicationId: applications.id, userId: users.id, name: users.name, status: reviewAssignments.status, comments: reviewAssignments.comments })
    .from(reviewAssignments)
    .innerJoin(applications, eq(applications.id, reviewAssignments.applicationId))
    .innerJoin(committeeMembers, and(eq(committeeMembers.id, reviewAssignments.committeeMemberId), eligibleSeat, sameCommittee))
    .innerJoin(users, and(eq(users.id, committeeMembers.userId), humanAccount))
    // TiDB refuses a subquery inside ON, so independence belongs in WHERE.
    .where(and(independent(users.id), inArray(reviewAssignments.applicationId, ids), inArray(reviewAssignments.status, ["approved", "rejected"])))
    .orderBy(reviewAssignments.respondedAt, reviewAssignments.id);
  return lock ? query.for("update") : query;
}
/** One person has one vote, whatever seats they have held. */
export const onePerPerson = <T extends { userId: number }>(rows: T[]) => [...new Map(rows.map(row => [row.userId, row])).values()];
export const tally = (votes: { userId: number; status: string }[], userId: number) => ({
  approved: votes.filter(vote => vote.status === "approved").length,
  rejected: votes.filter(vote => vote.status === "rejected").length,
  needed: votesToDecide, mine: votes.find(vote => vote.userId === userId)?.status ?? null,
});

async function castVote(tx: Tx, app: Application, seatId: number, input: QuickDecision, now: Date) {
  const [open] = await tx.select().from(reviewAssignments).where(and(eq(reviewAssignments.applicationId, app.id),
    eq(reviewAssignments.committeeMemberId, seatId), eq(reviewAssignments.status, "pending")))
    .orderBy(desc(reviewAssignments.id)).limit(1).for("update");
  const vote = { status: input.decision, comments: input.reason || null, respondedAt: now };
  if (open) await tx.update(reviewAssignments).set(vote).where(eq(reviewAssignments.id, open.id));
  else await tx.insert(reviewAssignments).values({ ...vote, applicationId: app.id, committeeMemberId: seatId,
    assignedBy: "system", assignedAt: now, expiresAt: new Date(now.getTime() + 86_400_000) });
  const waited = Math.max(0, Math.min(2_147_483_647, now.getTime() - (open?.assignedAt ?? app.submittedAt ?? now).getTime()));
  await tx.update(committeeMembers).set({
    // MySQL applies assignments in order, so the average must come first.
    averageResponseTimeMs: sql`ROUND((COALESCE(${committeeMembers.averageResponseTimeMs}, 0) * ${committeeMembers.totalResponses} + ${waited}) / (${committeeMembers.totalResponses} + 1))`,
    ...(open ? {} : { totalAssignments: sql`${committeeMembers.totalAssignments} + 1` }),
    totalResponses: sql`${committeeMembers.totalResponses} + 1`,
    ...(input.decision === "approved" ? { totalApprovals: sql`${committeeMembers.totalApprovals} + 1` }
      : { totalRejections: sql`${committeeMembers.totalRejections} + 1` }),
  }).where(eq(committeeMembers.id, seatId));
}

/** The names people typed when they voted. An account can have several users. */
async function typedNames(tx: Tx, app: Application, decision: QuickDecision["decision"]) {
  const rows = await tx.select({ userId: auditLog.userId, details: auditLog.details }).from(auditLog)
    .where(and(eq(auditLog.applicationId, app.id), eq(auditLog.action, `review_${decision}`))).orderBy(auditLog.id).for("update");
  const names = new Map<number, string>();
  for (const row of rows) try {
    const saved = JSON.parse(row.details ?? "");
    if (row.userId && saved?.round === app.submissionCount && typeof saved.signer === "string") names.set(row.userId, saved.signer);
  } catch { /* Older votes carry plain text and no typed name. */ }
  return names;
}

/** One tap for an administrator or senior member. Two matching votes for members.
 * Everything commits together, so a double tap or a race settles exactly once. */
export async function decideQuickly(userId: number, input: QuickDecision) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return retryWriteConflict(() => db.transaction(async tx => {
    const [app] = await tx.select().from(applications).where(eq(applications.id, input.applicationId)).for("update");
    if (!app) throw denied();
    const actor = await decisionAuthority(tx, userId, app, true);
    // Nobody issues in the name of a committee that is not running.
    if (!(await committeeActive(tx, app, true)))
      throw new TRPCError({ code: "CONFLICT", message: "This institution is not active. Activate it before deciding its studies." });
    if (!["under_review", "pending_admin"].includes(app.status) || !app.submittedAt || app.submissionCount !== input.round)
      throw changed();
    const pause = await currentWork(tx, app);
    if (pause && pause.state !== "claimed")
      throw new TRPCError({ code: "CONFLICT", message: "This application is on hold. Resume it first." });
    const evidence = await submissionEvidence(tx, app, true);
    if (!evidence.intact || evidence.revision !== input.revision) throw changed();
    const now = new Date();
    if (input.decision === "approved") {
      if (!issuanceEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Certificate issuance is switched off." });
      const missing = listMissingRequirements(app);
      if (missing.length) throw new TRPCError({ code: "BAD_REQUEST", message: `The application is incomplete: ${missing.join(", ")}` });
      if (evidence.route !== "standard" && !input.acknowledged)
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Open the application and check the AI notes before approving." });
    }
    const signer = input.signerName || actor.name || null;
    const actorRole = actor.level === "administrator" ? "admin" as const : actor.level === "senior" ? "senior" as const : "committee" as const;
    let route: DecisionRoute = actor.level === "administrator" ? "administrator" : "senior";
    let votes = onePerPerson(await liveVotes(tx, [app.id], true));
    if (actor.level === "member") {
      if (votes.some(vote => vote.userId === userId))
        throw new TRPCError({ code: "CONFLICT", message: "Your vote is already recorded." });
      await castVote(tx, app, actor.seatId!, input, now);
      votes = onePerPerson(await liveVotes(tx, [app.id], true));
      const agreed = votes.filter(vote => vote.status === input.decision).length;
      await tx.insert(auditLog).values({ applicationId: app.id, userId, actorRole, action: `review_${input.decision}`,
        details: JSON.stringify({ round: app.submissionCount, signer, reason: input.reason, screeningRoute: evidence.route }) });
      if (agreed < votesToDecide)
        return { final: false as const, votes: agreed, needed: votesToDecide, app, applicantId: app.applicantId };
      route = "two_members";
    }
    const approved = input.decision === "approved";
    const typed = route === "two_members" ? await typedNames(tx, app, input.decision) : null;
    const names = typed
      ? votes.filter(vote => vote.status === input.decision).map(vote => typed.get(vote.userId) || vote.name).filter(Boolean).join(" · ")
      : signer;
    const finalCategory = effectiveCategory(app);
    const reasons = route === "two_members"
      ? votes.filter(vote => vote.status === "rejected" && vote.comments).map(vote => vote.comments).join("\n\n")
      : input.reason;
    const irbNumber = approved ? `IRB-SA-${now.getUTCFullYear()}-${randomBytes(10).toString("hex").toUpperCase()}` : null;
    const committee = (await committeeNames(tx, [app]))(app);
    await tx.update(applications).set({
      status: approved ? "approved" : app.submissionCount >= 2 ? "permanently_rejected" : "rejected",
      irbNumber, irbCategory: finalCategory, approvedAt: approved ? now : null,
      humanDecisionAt: now, humanDecisionByUserId: userId, certificateUrl: null,
      decisionMethod: route, decisionSignerName: names?.slice(0, 160) || null, decisionCommittee: committee,
      adminNotes: approved ? input.reason || null : null,
      rejectionReason: approved ? null : reasons || "Rejected by the committee",
    }).where(eq(applications.id, app.id));
    await tx.update(reviewAssignments).set({ status: "expired" })
      .where(and(eq(reviewAssignments.applicationId, app.id), eq(reviewAssignments.status, "pending")));
    await tx.delete(workClaims).where(eq(workClaims.applicationId, app.id));
    await tx.insert(auditLog).values({ applicationId: app.id, userId, actorRole, action: approved ? "admin_approved" : "admin_rejected",
      details: JSON.stringify({
        decisionBasis: route, round: app.submissionCount, signer: names, committee, institutionId: app.institutionId,
        requestedCategory: app.irbCategory, aiCategory: app.aiCategory, finalCategory,
        screeningVersion: evidence.version, screeningRoute: evidence.route, acknowledged: !!input.acknowledged,
        attention: evidence.screening?.attention?.map(flag => flag.id),
        votes: votes.map(vote => ({ userId: vote.userId, vote: vote.status })), reason: input.reason, irbNumber,
      }) });
    // Every administrator sees each decision and can withdraw it.
    await notifyAdministrators(tx, userId, approved ? "admin_approved" : "admin_rejected", app.id);
    const [updated] = await tx.select().from(applications).where(eq(applications.id, app.id));
    return { final: true as const, votes: votes.length, needed: votesToDecide, app: updated, applicantId: app.applicantId };
  }));
}

/** Everything the fast review screen needs, for this viewer only. */
export async function decisionCard(userId: number, applicationId: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db.transaction(async tx => {
    const [app] = await tx.select().from(applications).where(eq(applications.id, applicationId));
    if (!app || !app.submittedAt) throw denied();
    const actor = await decisionAuthority(tx, userId, app);
    if (!["under_review", "pending_admin"].includes(app.status)) return { open: false as const, id: app.id };
    const evidence = await submissionEvidence(tx, app);
    const votes = onePerPerson(await liveVotes(tx, [app.id]));
    const swarm = evidence.screening?.swarm;
    const concerns = swarm ? Object.entries(swarm).flatMap(([pass, panel]) => panel === "unavailable" ? []
      : Object.entries(panel).filter(([, finding]) => finding.signal !== "clear")
        .map(([domain, finding]) => ({ pass, domain, signal: finding.signal, finding: finding.finding, action: finding.action }))) : [];
    return {
      open: true as const, id: app.id, round: app.submissionCount, revision: evidence.revision, intact: evidence.intact,
      level: actor.level, accountName: actor.name, submittedAt: app.submittedAt, institutionId: app.institutionId,
      committee: (await committeeNames(tx, [app]))(app), category: effectiveCategory(app), classified: app.aiCategory !== null,
      categoryReason: app.aiCategoryReason, route: evidence.route,
      oneTap: evidence.oneTap,
      attention: evidence.screening?.attention ?? [], concerns,
      votes: tally(votes, userId),
      study: { title: app.researchTitle, type: app.researchType, investigator: app.principalInvestigator, institution: app.piInstitution,
        objectives: app.researchObjectives, methodology: app.methodology, population: app.targetPopulation, sample: app.sampleSize,
        consent: app.informedConsentProcess, risk: app.riskAssessment, privacy: app.confidentialityMeasures },
    };
  });
}
