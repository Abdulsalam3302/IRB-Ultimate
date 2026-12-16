import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { aiSwarmReviews, applications, applicationVersions, auditLog, users } from "../../drizzle/schema";
import { applicationScreeningJobs } from "../../drizzle/screeningSchema";
import { getDb, type DatabaseTransaction } from "../db";
import { draftOnly } from "./intake";
import { parseScreeningSnapshot } from "./submissionScreening";
import { assessSubmissionPass, screeningBlock, swarmClear } from "./submissionSwarm";
import type { SubmissionSwarm } from "../../shared/submissionSwarm";

/** Only called by ownerProcedure. Serialize competing requests on the application
 * row. Model requests are outside the transaction and never alter the decision. */
export async function startOwnerSwarmAudit(applicationId: number, ownerId: number) {
  if (draftOnly()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Formal review is closed." });
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  const runGroup = randomBytes(8).toString("hex");
  const { id, job, snapshot } = await db.transaction(async tx => {
    const [app] = await tx.select().from(applications).where(eq(applications.id, applicationId)).for("update");
    if (!app || app.applicantId === ownerId) throw new TRPCError({ code: "NOT_FOUND" });
    if (!app.submittedAt || !["under_review", "pending_admin"].includes(app.status))
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Select a submitted application awaiting review." });
    const [version] = await tx.select({ version: applicationVersions.version }).from(applicationVersions)
      .where(eq(applicationVersions.applicationId, applicationId)).orderBy(desc(applicationVersions.version)).limit(1);
    const [job] = version ? await tx.select().from(applicationScreeningJobs).where(and(
      eq(applicationScreeningJobs.applicationId, applicationId), eq(applicationScreeningJobs.applicantId, app.applicantId),
      eq(applicationScreeningJobs.applicationVersion, version.version),
    )).limit(1) : [];
    if (!job || !["completed", "escalated"].includes(job.status))
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Wait for the current submission's screening to finish." });
    const snapshot = parseScreeningSnapshot(job);
    if (screeningBlock(snapshot))
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This version is ineligible for external AI. Review manually." });
    const [active] = await tx.select({ id: aiSwarmReviews.id }).from(aiSwarmReviews).where(and(
      eq(aiSwarmReviews.applicationId, applicationId), eq(aiSwarmReviews.status, "running"),
      gt(aiSwarmReviews.createdAt, new Date(Date.now() - 900_000))
    )).limit(1).for("update");
    if (active) throw new TRPCError({ code: "CONFLICT", message: "An additional audit is already in progress." });
    const [row] = await tx.insert(aiSwarmReviews).values({
      applicationId, requestedByUserId: ownerId, runGroup, panel: 1, status: "running",
    });
    await tx.insert(auditLog).values({ applicationId, userId: ownerId, actorRole: "admin",
      action: "ai_swarm_review_requested", details: `Version ${version.version}. Audit ${runGroup}. Maximum two calls.` });
    return { id: row.insertId, job, snapshot };
  });

  const current = async (connection: DatabaseTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>> = db) => {
    const [state] = await connection.select({ version: applicationVersions.version, login: users.loginMethod })
      .from(applications).innerJoin(users, eq(users.id, applications.applicantId))
      .innerJoin(applicationVersions, eq(applicationVersions.applicationId, applications.id))
      .innerJoin(applicationScreeningJobs, eq(applicationScreeningJobs.applicationId, applications.id))
      .where(and(eq(applications.id, applicationId), eq(applications.applicantId, job.applicantId),
        eq(applicationScreeningJobs.id, job.id), inArray(applications.status, ["under_review", "pending_admin"])))
      .orderBy(desc(applicationVersions.version)).limit(1);
    return state?.version === job.applicationVersion && state.login !== "deleted";
  };

  async function finish(swarm?: SubmissionSwarm) {
    await db!.transaction(async tx => {
      const [app] = await tx.select({ status: applications.status }).from(applications)
        .where(eq(applications.id, applicationId)).for("update");
      if (!app) return;
      const complete = swarm && await current(tx) && !Object.values(swarm).includes("unavailable");
      const [updated] = await tx.update(aiSwarmReviews).set(complete && swarm ? {
        status: "completed", report: JSON.stringify({ version: job.applicationVersion, swarm }),
        verdict: swarmClear(swarm) ? "pass" : "fail", completedAt: new Date(),
      } : {
        status: "failed", completedAt: new Date(), errorMessage: "Assessment unavailable or submission changed. Review manually.",
      }).where(and(eq(aiSwarmReviews.id, id), eq(aiSwarmReviews.status, "running")));
      if (updated.affectedRows) await tx.insert(auditLog).values({ applicationId, userId: ownerId,
        actorRole: "admin", action: "ai_swarm_review_run",
        details: `Version ${job.applicationVersion}. Audit ${runGroup} ${complete ? "completed" : "unavailable"}. Advisory only.` });
    });
  }
  // Poll the existing owner console for completion, never hold a gateway
  // request open through two provider calls. No paid retries on interruption.
  void (async () => {
    if (!await current()) return finish();
    const integrity = await assessSubmissionPass(snapshot, "integrity", ownerId);
    if (integrity === "unavailable" || !await current()) return finish();
    const standards = await assessSubmissionPass(snapshot, "standards", ownerId);
    await finish({ integrity, standards });
  })().catch(() => finish().catch(() => console.warn("[AI Swarm] Could not settle additional audit")));
  return { runGroup, accepted: true as const };
}
