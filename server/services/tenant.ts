import { and, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { applications, committeeMembers, type Application, type CommitteeMember } from "../../drizzle/schema";
import { institutions } from "../../drizzle/institutionSchema";
import type { DatabaseTransaction as Tx } from "../db";
import { eligibleSeat } from "./workControl";

type Reader = Pick<Tx, "select">;
type Home = Pick<Application, "institutionId">;

/** Tenant boundary. A seat reaches only the applications sent to its own
 * committee. NULL is the main committee, and it is not a wildcard. Platform
 * administrators oversee every committee and are checked separately. */
export function seatCovers(
  seat: Pick<CommitteeMember, "institutionId"> | null | undefined,
  app: Pick<Application, "institutionId">
) {
  return !!seat && (seat.institutionId ?? null) === (app.institutionId ?? null);
}

/** The same rule for joins between committee_members and applications. */
export const sameCommittee: SQL = sql`COALESCE(${committeeMembers.institutionId}, 0) = COALESCE(${applications.institutionId}, 0)`;

/** The same rule against one known committee. */
export const seatIn = (institutionId: number | null | undefined): SQL =>
  sql`COALESCE(${committeeMembers.institutionId}, 0) = ${institutionId ?? 0}`;
export const applicationIn = (institutionId: number | null | undefined): SQL =>
  sql`COALESCE(${applications.institutionId}, 0) = ${institutionId ?? 0}`;

/** A suspended, rejected or pending institution gives its staff no access. */
export const committeeOpen: SQL = sql`(${applications.institutionId} IS NULL OR EXISTS (
  SELECT 1 FROM institutions home WHERE home.id = ${applications.institutionId} AND home.institutionStatus = 'active'))`;

/** Applications this person's live seats reach. One person can hold a seat in
 * more than one committee, so never pick an arbitrary seat first. */
export const coveredBy = (userId: number, senior = false): SQL => sql`(${committeeOpen} AND EXISTS (
  SELECT 1 FROM committee_members cover WHERE cover.userId = ${userId} AND cover.isActive = 1
  AND cover.appointedAt IS NOT NULL AND CHAR_LENGTH(TRIM(COALESCE(cover.qualificationReference, ''))) >= 10
  ${senior ? sql`AND cover.isSenior = 1` : sql``}
  AND COALESCE(cover.institutionId, 0) = COALESCE(${applications.institutionId}, 0)))`;

/** Nobody claims, votes on, signs, withdraws or hears an appeal about a study
 * they submitted or are listed on, whichever account submitted it. */
export const independent = (userId: number | AnyColumn): SQL => sql`(${applications.applicantId} <> ${userId} AND NOT EXISTS (
  SELECT 1 FROM users self WHERE self.id = ${userId} AND TRIM(COALESCE(self.email, '')) <> ''
  AND (LOWER(TRIM(self.email)) = LOWER(TRIM(${applications.piEmail})) OR EXISTS (
    SELECT 1 FROM research_authors listed WHERE listed.applicationId = ${applications.id}
    AND LOWER(TRIM(listed.email)) = LOWER(TRIM(self.email))))))`;

export async function isConflicted(reader: Reader, userId: number, applicationId: number) {
  const [row] = await reader.select({ id: applications.id }).from(applications)
    .where(and(eq(applications.id, applicationId), independent(userId)));
  return !row;
}

export async function committeeActive(reader: Reader, app: Home, lock = false) {
  if (!app.institutionId) return true;
  const query = reader.select({ status: institutions.status }).from(institutions).where(eq(institutions.id, app.institutionId));
  const [home] = await (lock ? query.for("update") : query);
  return home?.status === "active";
}

/** This person's live seat in the application's own committee, if any. */
export async function staffSeat(reader: Reader, userId: number, app: Home, lock = false) {
  if (!(await committeeActive(reader, app, lock))) return undefined;
  const query = reader.select().from(committeeMembers)
    .where(and(eq(committeeMembers.userId, userId), eligibleSeat, seatIn(app.institutionId)))
    .orderBy(desc(committeeMembers.isSenior), desc(committeeMembers.id)).limit(1);
  const [seat] = await (lock ? query.for("update") : query);
  return seat;
}
