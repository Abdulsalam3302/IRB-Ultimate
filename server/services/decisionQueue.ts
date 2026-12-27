import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { applications, applicationVersions, committeeMembers, fileUploads, researchAuthors, users } from "../../drizzle/schema";
import { reviewInvitations } from "../../drizzle/institutionSchema";
import { applicationScreeningJobs } from "../../drizzle/screeningSchema";
import { effectiveCategory } from "../../shared/decisionRoutes";
import { getDb } from "../db";
import { committeeNames, liveVotes, onePerPerson, readEvidence, tally, type Authority } from "./quickDecision";
import { contentRevision } from "./submissionRevision";
import { committeeOpen, coveredBy, independent } from "./tenant";
import { availableWork, denied, eligibleSeat, humanAccount } from "./workControl";

const pageSize = 40;

/** Open work this viewer can settle now, oldest first. Ten queries for the
 * whole page, however many rows it has, and no model call. */
export async function decisionQueue(userId: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db.transaction(async tx => {
    const [viewer] = await tx.select({ role: users.role, seat: committeeMembers.id, senior: committeeMembers.isSenior }).from(users)
      .leftJoin(committeeMembers, and(eq(committeeMembers.userId, users.id), eligibleSeat))
      .where(and(eq(users.id, userId), humanAccount))
      .orderBy(sql`${committeeMembers.isSenior} DESC`).limit(1);
    const admin = viewer?.role === "admin";
    if (!viewer || (!admin && !viewer.seat)) throw denied();
    const level: Authority["level"] = admin ? "administrator" : viewer.senior ? "senior" : "member";
    const rows = await tx.select().from(applications).where(and(
      inArray(applications.status, ["under_review", "pending_admin"]), isNotNull(applications.submittedAt),
      availableWork(), independent(userId), admin ? committeeOpen : coveredBy(userId),
      // A member who voted here waits for the next person. A senior can still settle it.
      admin ? undefined : sql`(${coveredBy(userId, true)} OR NOT EXISTS (SELECT 1 FROM review_assignments cast_vote
        JOIN committee_members mine ON mine.id = cast_vote.committeeMemberId AND mine.isActive = 1
        WHERE cast_vote.applicationId = ${applications.id} AND mine.userId = ${userId} AND cast_vote.status IN ('approved','rejected')))`
    )).orderBy(asc(applications.submittedAt), asc(applications.id)).limit(pageSize);
    if (!rows.length) return { level, entries: [] };

    const ids = rows.map(row => row.id);
    const latest = tx.select({ applicationId: applicationVersions.applicationId, number: sql<number>`MAX(${applicationVersions.version})`.mapWith(Number).as("latestVersion") })
      .from(applicationVersions).where(inArray(applicationVersions.applicationId, ids)).groupBy(applicationVersions.applicationId).as("latest");
    const versions = await tx.select({ id: latest.applicationId, number: latest.number, job: applicationScreeningJobs }).from(latest)
      .leftJoin(applicationScreeningJobs, and(eq(applicationScreeningJobs.applicationId, latest.applicationId), eq(applicationScreeningJobs.applicationVersion, latest.number)));
    const authors = await tx.select({ id: researchAuthors.id, app: researchAuthors.applicationId }).from(researchAuthors)
      .where(inArray(researchAuthors.applicationId, ids)).orderBy(researchAuthors.id);
    const files = await tx.select({ id: fileUploads.id, app: fileUploads.applicationId, owner: fileUploads.userId }).from(fileUploads)
      .where(inArray(fileUploads.applicationId, ids)).orderBy(fileUploads.id);
    const votes = await liveVotes(tx, ids);
    const invitations = await tx.select({ app: reviewInvitations.applicationId, round: reviewInvitations.round, people: sql<number>`COUNT(DISTINCT ${reviewInvitations.userId})`.mapWith(Number) })
      .from(reviewInvitations).where(inArray(reviewInvitations.applicationId, ids)).groupBy(reviewInvitations.applicationId, reviewInvitations.round);
    const committeeOf = await committeeNames(tx, rows);

    return { level, entries: rows.map(app => {
      const version = versions.find(row => row.id === app.id);
      const revision = contentRevision(app, authors.filter(row => row.app === app.id).map(({ id }) => ({ id })),
        files.filter(row => row.app === app.id && row.owner === app.applicantId).map(({ id }) => ({ id })));
      const job = version?.job?.applicantId === app.applicantId ? version.job : undefined;
      const evidence = readEvidence(app, revision, version?.number ?? null, job);
      return {
        id: app.id, round: app.submissionCount, title: app.researchTitle, type: app.researchType,
        category: effectiveCategory(app), classified: app.aiCategory !== null,
        committee: committeeOf(app), institutionId: app.institutionId, submittedAt: app.submittedAt!,
        oneTap: evidence.oneTap, route: evidence.route, revision,
        votes: tally(onePerPerson(votes.filter(vote => vote.applicationId === app.id)), userId),
        invited: invitations.find(row => row.app === app.id && row.round === app.submissionCount)?.people ?? 0,
      };
    }) };
  });
}
