import { sql, type SQL } from "drizzle-orm";
import { applications, committeeMembers, type Application, type CommitteeMember } from "../../drizzle/schema";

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
