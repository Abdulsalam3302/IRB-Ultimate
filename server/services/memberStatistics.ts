import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { directory } from "../../drizzle/governanceSchema";
import { auditLog, committeeMembers, users } from "../../drizzle/schema";
import { adminProcedure, isPlatformOwner, router } from "../_core/trpc";
import { getDb } from "../db";
import { eligibleSeat, humanAccount } from "./workControl";

const roles = ["admin", "senior", "committee"] as const;
type Role = (typeof roles)[number];
const pageSize = 20;
const id = z.number().int().positive().max(2147483647);
const staffEvent = inArray(auditLog.actorRole, [...roles]);
// Only the review and decision transactions write these events. Claims,
// assignments and reminders do not earn credit. A retraction is tracked
// separately and does not rewrite who recorded the original decision.
const reviews = ["review_approved", "review_rejected"];
const decisions = ["admin_approved", "admin_rejected"];
const operations = [
  ...reviews,
  ...decisions,
  "admin_retracted",
  "decision_reopened",
  "record_corrected",
  "work_claimed",
  "work_released",
  "work_held",
  "work_resumed",
  "work_archived",
  "work_restored",
  "revision_requested",
  "reviewer_claimed",
  "manual_assignment",
  "resubmission_allowed",
  "appeal_upheld",
  "appeal_reopened",
  "amendment_decided",
  "committee_member_added",
  "committee_member_removed",
  "senior_appointed",
  "chair_authority_recorded",
  "chair_authority_removed",
  "senior_changed_to_committee",
  "administrator_revoked",
  "committee_directory_search",
  "admin_hidden",
  "admin_deleted",
  "review_sla_reassign",
];

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "Member statistics are unavailable.",
    });
  return db;
}

// Use the same criteria as auditActorRole. Collapse overlapping appointments
// into a single current role, without changing the role on historical events.
function roster(db: Awaited<ReturnType<typeof database>>) {
  const seats = db
    .select({
      userId: committeeMembers.userId,
      senior: sql<number>`MAX(${committeeMembers.isSenior})`.as("senior"),
    })
    .from(committeeMembers)
    .where(eligibleSeat)
    .groupBy(committeeMembers.userId)
    .as("seats");
  return db
    .select({
      userId: users.id,
      name: users.name,
      memberNumber: directory.memberNumber,
      role: sql<Role>`CASE WHEN ${users.role} = 'admin' THEN 'admin'
           WHEN ${seats.senior} = 1 THEN 'senior' ELSE 'committee' END`.as(
        "staff_role"
      ),
    })
    .from(users)
    .leftJoin(seats, eq(seats.userId, users.id))
    .leftJoin(directory, eq(directory.userId, users.id))
    .where(
      and(or(eq(users.role, "admin"), isNotNull(seats.userId)), humanAccount)
    )
    .as("roster");
}

function page<T extends { id: number }>(rows: T[]) {
  return {
    entries: rows.slice(0, pageSize),
    next: rows.length > pageSize ? rows[pageSize - 1].id : null,
  };
}

export const memberStatisticsRouter = router({
  directory: adminProcedure
    .input(
      z
        .object({
          before: id.optional(),
          role: z.enum(roles).optional(),
          search: z.string().trim().max(100).optional(),
        })
        .strict()
    )
    .query(async ({ input }) => {
      const db = await database();
      const members = roster(db);
      const number = input.search
        ?.replace(/^#/, "")
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776));
      const result = page(
        await db
          .select({
            id: members.userId,
            name: members.name,
            memberNumber: members.memberNumber,
            role: members.role,
          })
          .from(members)
          .where(
            and(
              input.before ? lt(members.userId, input.before) : undefined,
              input.role ? eq(members.role, input.role) : undefined,
              input.search
                ? or(
                    sql`LOCATE(LOWER(${input.search}), LOWER(${members.name})) > 0`,
                    number && /^\d{1,10}$/.test(number)
                      ? eq(members.memberNumber, Number(number))
                      : undefined
                  )
                : undefined
            )
          )
          .orderBy(desc(members.userId))
          .limit(pageSize + 1)
      );
      const ids = result.entries.map(row => row.id);
      const creditFor = (actions: string[], authority: Role[]) =>
        sql<number>`COUNT(CASE WHEN ${and(
          inArray(auditLog.action, actions),
          inArray(auditLog.actorRole, authority)
        )} THEN 1 END)`.mapWith(Number);
      const totals = ids.length
        ? await db
            .select({
              userId: auditLog.userId,
              reviews: creditFor(reviews, [...roles]),
              decisions: creditFor(decisions, ["admin", "senior"]),
              retractions: creditFor(["admin_retracted"], ["admin", "senior"]),
            })
            .from(auditLog)
            .where(
              and(
                inArray(auditLog.userId, ids),
                isNotNull(auditLog.applicationId),
                inArray(auditLog.action, [
                  ...reviews,
                  ...decisions,
                  "admin_retracted",
                ])
              )
            )
            .groupBy(auditLog.userId)
        : [];
      const byUser = new Map(totals.map(row => [row.userId, row]));
      return {
        next: result.next,
        entries: result.entries.map(member => {
          const work = byUser.get(member.id);
          return {
            ...member,
            reviews: work?.reviews ?? 0,
            decisions: work?.decisions ?? 0,
            retractions: work?.retractions ?? 0,
          };
        }),
      };
    }),
  activity: adminProcedure
    .input(z.object({ userId: id, before: id.optional() }).strict())
    .query(async ({ ctx, input }) => {
      const db = await database();
      const members = roster(db);
      const [member] = await db
        .select()
        .from(members)
        .where(eq(members.userId, input.userId))
        .limit(1);
      if (!member)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Member is not in the current directory.",
        });
      // Never return study content or audit notes. Only the owner can see
      // non-operational activity such as exports, safety and personal actions.
      const events = await db
        .select({
          id: auditLog.id,
          action: auditLog.action,
          actorRole: auditLog.actorRole,
          applicationId: auditLog.applicationId,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.userId, member.userId),
            isPlatformOwner(ctx.user)
              ? undefined
              : and(staffEvent, inArray(auditLog.action, operations)),
            input.before ? lt(auditLog.id, input.before) : undefined
          )
        )
        .orderBy(desc(auditLog.id))
        .limit(pageSize + 1);
      return { member, ...page(events) };
    }),
});
