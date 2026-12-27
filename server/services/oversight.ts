import { operationalScope } from "./intake";
import { institutionPrefix } from "../../shared/institutions";
import { appeals } from "../../drizzle/governanceSchema";
import { institutions } from "../../drizzle/institutionSchema";
import { applicationScreeningJobs } from "../../drizzle/screeningSchema";
import { PREPARATION_ACTION } from "./preparation";
import { TRPCError } from "@trpc/server";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import {
  analyticsEvents,
  applications,
  auditLog,
  committeeMembers,
  emailOutbox,
  supportTickets,
  users,
  type AuditLogEntry,
} from "../../drizzle/schema";
import { ANALYTICS_PATHS } from "../../shared/publicPaths";
import {
  getDb,
  getApplicationStats,
  reportedDecisions,
  awaitingDecision,
  activeAccount,
} from "../db";

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "Reporting data unavailable.",
    });
  return db;
}

/** No protocol text, contact details or research titles in dashboard queries. */
export async function operationsQueue(owner = false) {
  const db = await database();
  const [
    [summary],
    queue,
    [tickets],
    [team],
    [accounts],
    [pendingAppeals],
    supervision,
  ] = await Promise.all([
    db
      .select({
        pendingAdmin: sql<number>`COUNT(CASE WHEN ${applications.status} = 'pending_admin' THEN 1 END)`,
        pendingReview: sql<number>`COUNT(CASE WHEN ${applications.status} <> 'pending_admin' THEN 1 END)`,
        overdue: sql<number>`COUNT(CASE WHEN ${applications.submittedAt} <= DATE_SUB(NOW(), INTERVAL 24 HOUR) THEN 1 END)`,
      })
      .from(applications)
      .where(awaitingDecision),
    db
      .select({
        id: applications.id,
        status: applications.status,
        submittedAt: applications.submittedAt,
        waitingMinutes: sql<number>`GREATEST(0, TIMESTAMPDIFF(MINUTE, ${applications.submittedAt}, NOW()))`.mapWith(Number),
        waitingHours:
          sql<number>`TIMESTAMPDIFF(HOUR, ${applications.submittedAt}, NOW())`.mapWith(
            Number
          ),
      })
      .from(applications)
      .where(awaitingDecision)
      .orderBy(applications.submittedAt, applications.id)
      .limit(8),
    db
      .select({
        total: count(),
        // New registrations plus any older participation tickets still open.
        institutions:
          sql<number>`COUNT(CASE WHEN ${supportTickets.category} = 'other' AND ${supportTickets.subject} LIKE ${institutionPrefix + "%"} THEN 1 END)
            + (SELECT COUNT(*) FROM ${institutions} WHERE ${institutions.status} = 'pending')`.mapWith(
            Number
          ),
      })
      .from(supportTickets)
      .where(inArray(supportTickets.status, ["open", "in_progress"])),
    db
      .select({
        appointed: countDistinct(committeeMembers.userId),
        senior:
          sql<number>`COUNT(DISTINCT CASE WHEN ${committeeMembers.isSenior} = 1 THEN ${committeeMembers.userId} END)`.mapWith(
            Number
          ),
      })
      .from(committeeMembers)
      .innerJoin(users, eq(users.id, committeeMembers.userId))
      .where(
        and(
          activeAccount,
          eq(committeeMembers.isActive, true),
          sql`${committeeMembers.appointedAt} IS NOT NULL AND CHAR_LENGTH(TRIM(${committeeMembers.qualificationReference})) >= 10`
        )
      ),
    db.select({ total: count() }).from(users).where(activeAccount),
    db
      .select({ total: count() })
      .from(appeals)
      .where(eq(appeals.outcome, "pending")),
    owner ? ownerSummary(db) : null,
  ]);
  return {
    pendingAdmin: Number(summary.pendingAdmin),
    pendingReview: Number(summary.pendingReview),
    overdue: Number(summary.overdue),
    tickets: tickets.total,
    institutions: tickets.institutions,
    team,
    accounts: accounts.total,
    appeals: pendingAppeals.total,
    scope: operationalScope(),
    supervision,
    queue,
  };
}

// A seven-day summary for the owner only. Never expose a protocol, user,
// error body, visitor ID, secret or recipient through this endpoint.
async function ownerSummary(db: Awaited<ReturnType<typeof database>>) {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [[traffic], [mail], [screening], [receipts]] = await Promise.all([
    db
      .select({
        visits: countDistinct(analyticsEvents.sessionId),
        views: count(),
      })
      .from(analyticsEvents)
      .where(
        and(
          gte(analyticsEvents.createdAt, since),
          eq(analyticsEvents.eventType, "pageview"),
          inArray(analyticsEvents.path, ANALYTICS_PATHS)
        )
      ),
    db
      .select({ issues: count() })
      .from(emailOutbox)
      .where(
        and(
          gte(emailOutbox.createdAt, since),
          inArray(emailOutbox.status, [
            "failed",
            "unknown",
            "bounced",
            "complained",
          ])
        )
      ),
    db
      .select({ escalated: count() })
      .from(applicationScreeningJobs)
      .where(
        and(
          gte(applicationScreeningJobs.createdAt, since),
          eq(applicationScreeningJobs.status, "escalated")
        )
      ),
    db
      .select({ drafts: countDistinct(auditLog.applicationId) })
      .from(auditLog)
      .where(
        and(
          gte(auditLog.createdAt, since),
          eq(auditLog.action, PREPARATION_ACTION)
        )
      ),
  ]);
  return {
    ...traffic,
    mailIssues: mail.issues,
    escalated: screening.escalated,
    receipts: receipts.drafts,
  };
}

/** Conversion counts one application once, even after resubmission. No identity
 * join is made between public pageviews and private application records. */
export async function intakeMetrics(days: 7 | 30 | 90, asOf = new Date()) {
  const db = await database();
  const since = new Date(asOf.getTime() - days * 86_400_000);
  const [channels, [traffic], [receipts]] = await Promise.all([
    db
      .select({
        channel: applications.intakeChannel,
        starts: count(),
        submitted:
          sql<number>`COUNT(CASE WHEN ${applications.submittedAt} >= ${applications.createdAt}
        AND ${applications.submittedAt} < ${asOf} THEN 1 END)`.mapWith(Number),
      })
      .from(applications)
      .where(
        and(
          gte(applications.createdAt, since),
          lt(applications.createdAt, asOf)
        )
      )
      .groupBy(applications.intakeChannel),
    db
      .select({
        visits: countDistinct(analyticsEvents.sessionId),
        views: count(),
      })
      .from(analyticsEvents)
      .where(
        and(
          eq(analyticsEvents.eventType, "pageview"),
          inArray(analyticsEvents.path, ANALYTICS_PATHS),
          gte(analyticsEvents.createdAt, since),
          lt(analyticsEvents.createdAt, asOf)
        )
      ),
    db
      .select({ total: countDistinct(auditLog.applicationId) })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, PREPARATION_ACTION),
          gte(auditLog.createdAt, since),
          lt(auditLog.createdAt, asOf)
        )
      ),
  ]);
  const starts = channels.reduce((total, row) => total + row.starts, 0);
  const submitted = channels.reduce((total, row) => total + row.submitted, 0);
  return {
    since,
    asOf,
    ...traffic,
    preRegistered: receipts.total,
    channels,
    starts,
    submitted,
    conversion: starts ? submitted / starts : null,
  };
}

/** Keyset pagination keeps the next page stable while other actors add events. */
export async function auditPage(input: {
  role?: NonNullable<AuditLogEntry["actorRole"]> | "unattributed";
  applicationId?: number;
  userId?: number;
  before?: number;
}) {
  const db = await database();
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        input.role === "unattributed"
          ? isNull(auditLog.actorRole)
          : input.role
            ? eq(auditLog.actorRole, input.role)
            : undefined,
        input.applicationId
          ? eq(auditLog.applicationId, input.applicationId)
          : undefined,
        input.userId ? eq(auditLog.userId, input.userId) : undefined,
        input.before ? lt(auditLog.id, input.before) : undefined
      )
    )
    .orderBy(desc(auditLog.id))
    .limit(51);
  const entries = rows.slice(0, 50);
  return {
    entries,
    next: rows.length > entries.length ? entries.at(-1)!.id : null,
  };
}

/** UTC creation cohort for the existing reports API. Group in SQL instead
 * of materialising full protocols and resolving each reviewer separately. */
export async function performanceReport(input: {
  period: "monthly" | "annual";
  year?: number;
  month?: number;
}) {
  const db = await database();
  const now = new Date();
  const year = input.year ?? now.getUTCFullYear();
  const monthly = input.period === "monthly";
  const month = monthly ? (input.month ?? now.getUTCMonth() + 1) : 1;
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month - 1 + (monthly ? 1 : 12), 1));
  const verified = reportedDecisions.approved;
  const [overallStats, groups, members] = await Promise.all([
    getApplicationStats(),
    db
      .select({
        type: applications.researchType,
        total: count(),
        approved: sql<number>`COUNT(CASE WHEN ${verified} THEN 1 END)`.mapWith(
          Number
        ),
        rejected:
          sql<number>`COUNT(CASE WHEN ${reportedDecisions.rejected} THEN 1 END)`.mapWith(
            Number
          ),
        pending:
          sql<number>`COUNT(CASE WHEN ${awaitingDecision} THEN 1 END)`.mapWith(
            Number
          ),
        timed:
          sql<number>`COUNT(CASE WHEN ${verified} AND ${applications.approvedAt} >= ${applications.submittedAt} THEN 1 END)`.mapWith(
            Number
          ),
        seconds:
          sql<number>`SUM(CASE WHEN ${verified} AND ${applications.approvedAt} >= ${applications.submittedAt}
        THEN TIMESTAMPDIFF(SECOND, ${applications.submittedAt}, ${applications.approvedAt}) ELSE 0 END)`.mapWith(
            Number
          ),
      })
      .from(applications)
      .where(
        and(gte(applications.createdAt, start), lt(applications.createdAt, end))
      )
      .groupBy(applications.researchType),
    db
      .select({
        name: users.name,
        totalAssignments: committeeMembers.totalAssignments,
        totalResponses: committeeMembers.totalResponses,
        totalApprovals: committeeMembers.totalApprovals,
        totalRejections: committeeMembers.totalRejections,
        averageResponseTimeMs: committeeMembers.averageResponseTimeMs,
      })
      .from(committeeMembers)
      .leftJoin(users, eq(users.id, committeeMembers.userId)),
  ]);
  const sum = (
    key: "total" | "approved" | "rejected" | "pending" | "timed" | "seconds"
  ) => groups.reduce((total, row) => total + row[key], 0);
  const approved = sum("approved"),
    rejected = sum("rejected"),
    decisions = approved + rejected;
  return {
    period: input.period,
    year,
    month: monthly ? month : undefined,
    overallStats,
    totalApplications: sum("total"),
    approved,
    rejected,
    pending: sum("pending"),
    approvalRate: decisions ? Math.round((approved / decisions) * 100) : null,
    avgProcessingDays: sum("timed")
      ? Math.round(sum("seconds") / sum("timed") / 8640) / 10
      : null,
    typeDistribution: Object.fromEntries(
      groups.map(row => [row.type ?? "unknown", row.total])
    ),
    memberStats: members.map(({ averageResponseTimeMs, ...row }) => ({
      ...row,
      name: row.name ?? "Unknown",
      responseRate: row.totalAssignments
        ? Math.round((row.totalResponses / row.totalAssignments) * 100)
        : null,
      avgResponseHours:
        row.totalResponses && averageResponseTimeMs != null
          ? Math.round(averageResponseTimeMs / 360000) / 10
          : null,
    })),
  };
}

/** Fetch only report columns and only on explicit export. */
export async function exportReport(
  type: "summary" | "committee" | "applications",
  before?: number
) {
  const db = await database();
  if (type === "summary") {
    const stats = await getApplicationStats();
    return {
      headings: ["Metric", "Value"],
      rows: Object.entries(stats),
      next: null,
    };
  }
  const report =
    type === "committee"
      ? await db
          .select({
            id: committeeMembers.id,
            name: users.name,
            specialization: committeeMembers.specialization,
            institution: committeeMembers.institution,
            active: committeeMembers.isActive,
            senior: committeeMembers.isSenior,
            assignments: committeeMembers.totalAssignments,
            responses: committeeMembers.totalResponses,
            recommendationsApprove: committeeMembers.totalApprovals,
            recommendationsReject: committeeMembers.totalRejections,
            averageResponseMs: committeeMembers.averageResponseTimeMs,
          })
          .from(committeeMembers)
          .leftJoin(users, eq(users.id, committeeMembers.userId))
          .where(before ? lt(committeeMembers.id, before) : undefined)
          .orderBy(desc(committeeMembers.id))
          .limit(501)
      : await db
          .select({
            id: applications.id,
            status: applications.status,
            applicantId: applications.applicantId,
            researchType: applications.researchType,
            channel: applications.intakeChannel,
            irbNumber: applications.irbNumber,
            createdAt: applications.createdAt,
            submittedAt: applications.submittedAt,
            decisionAt: applications.humanDecisionAt,
            approvedAt: applications.approvedAt,
          })
          .from(applications)
          .where(before ? lt(applications.id, before) : undefined)
          .orderBy(desc(applications.id))
          .limit(501);
  return {
    headings: Object.keys(report[0] ?? {}),
    rows: report
      .slice(0, 500)
      .map(record =>
        Object.values(record).map(value =>
          value instanceof Date ? value.toISOString() : value
        )
      ),
    next: report.length > 500 ? report[499].id : null,
  };
}
