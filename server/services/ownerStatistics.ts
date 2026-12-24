import { handlingTargetMinutes, reminderMinutes } from "../../shared/decisionTiming";
import { TRPCError } from "@trpc/server";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  lt,
  sql,
  type SQL,
} from "drizzle-orm";
import { advisorySubmissions as requests } from "../../drizzle/advisorySchema";
import { applications } from "../../drizzle/schema";
import { workClaims } from "../../drizzle/workSchema";
import { awaitingDecision, getDb, getDecisionTiming, reportedDecisions } from "../db";

const sumIf = (condition: SQL) =>
  sql<number>`COUNT(CASE WHEN ${condition} THEN 1 END)`.mapWith(Number);

// MySQL sessions use UTC. Cut each calendar month at midnight in Riyadh.
const riyadhOffset = 3 * 3600000;
function monthsThrough(now: Date) {
  const local = new Date(now.getTime() + riyadhOffset);
  const starts = Array.from(
    { length: 12 },
    (_, i) =>
      new Date(
        Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 11 + i, 1)
      )
  );
  return {
    since: new Date(starts[0].getTime() - riyadhOffset),
    keys: starts.map(date => date.toISOString().slice(0, 7)),
  };
}

/** Owner-only aggregates. Never return protocol text, reviewer feedback or identifiers.
 * A second version is another advisory request, not a second formal application. */
export async function ownerStatistics(asOf = new Date()) {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "Statistics are temporarily unavailable.",
    });
  const { since, keys } = monthsThrough(asOf);
  // Group by the selected alias. TiDB in ONLY_FULL_GROUP_BY mode can
  // treat a repeated nested DATE_FORMAT(DATE_ADD(...)) as a different key.
  const monthOf = (
    column: typeof applications.submittedAt | typeof requests.createdAt
  ) =>
    sql<string>`DATE_FORMAT(DATE_ADD(${column}, INTERVAL 3 HOUR), '%Y-%m')`.as(
      "riyadh_month"
    );
  const formalMonth = monthOf(applications.submittedAt);
  const requestMonth = monthOf(requests.createdAt);
  const timed = sql`${reportedDecisions.approved} AND ${applications.approvedAt} >= ${applications.submittedAt}`;

  const warningCutoff = new Date(asOf.getTime() - reminderMinutes * 60_000);
  const hourCutoff = new Date(asOf.getTime() - handlingTargetMinutes * 60_000);
  const [[advisory], byType, formalMonths, advisoryMonths, timing] = await Promise.all([
    db
      .select({
        versions: count(),
        applications: countDistinct(requests.applicationId),
        processing: sumIf(sql`${requests.status} IN ('queued','running')`),
        attention: sumIf(
          sql`${requests.status} = 'attention' AND ${requests.feedback} IS NULL`
        ),
        feedback: sumIf(sql`${requests.feedback} IS NOT NULL`),
      })
      .from(requests)
      .where(lt(requests.createdAt, asOf)),
    db
      .select({
        type: applications.researchType,
        total: count(),
        approved: sumIf(reportedDecisions.approved),
        rejected: sumIf(reportedDecisions.rejected),
        retracted: sumIf(reportedDecisions.retracted),
        rawDecisions: sumIf(
          sql`${applications.status} IN ('approved','rejected','permanently_rejected','retracted')`
        ),
        pending: sumIf(awaitingDecision),
        approachingHour: sumIf(sql`${awaitingDecision} AND ${applications.submittedAt} <= ${warningCutoff} AND ${applications.submittedAt} > ${hourCutoff}`),
        pastHour: sumIf(sql`${awaitingDecision} AND ${applications.submittedAt} <= ${hourCutoff}`),
        revisions: sumIf(
          sql`${applications.status} IN ('resubmission_required','draft','declaration_pending','stage1_pending','stage1_failed','stage2_pending','stage2_failed')`
        ),
        held: sumIf(sql`${workClaims.state} = 'held'`),
        archived: sumIf(
          sql`${applications.status} = 'hidden' OR ${workClaims.state} = 'archived'`
        ),
        timed: sumIf(timed),
        seconds:
          sql<number>`COALESCE(SUM(CASE WHEN ${timed} THEN TIMESTAMPDIFF(SECOND, ${applications.submittedAt}, ${applications.approvedAt}) END),0)`.mapWith(
            Number
          ),
      })
      .from(applications)
      .leftJoin(
        workClaims,
        and(
          eq(workClaims.applicationId, applications.id),
          eq(workClaims.round, applications.submissionCount),
          sql`${applications.status} IN ('submitted','under_review','pending_admin')`
        )
      )
      .where(lt(applications.submittedAt, asOf))
      .groupBy(applications.researchType)
      .orderBy(desc(count()), applications.researchType),
    db
      .select({
        month: formalMonth,
        total: count(),
        approved: sumIf(reportedDecisions.approved),
      })
      .from(applications)
      .where(
        and(
          gte(applications.submittedAt, since),
          lt(applications.submittedAt, asOf)
        )
      )
      .groupBy(sql`riyadh_month`),
    db
      .select({ month: requestMonth, total: count() })
      .from(requests)
      .where(and(gte(requests.createdAt, since), lt(requests.createdAt, asOf)))
      .groupBy(sql`riyadh_month`),
    getDecisionTiming(asOf),
  ]);
  const total = (key: Exclude<keyof (typeof byType)[number], "type">) =>
    byType.reduce((sum, row) => sum + row[key], 0);
  const approved = total("approved");
  const decided = approved + total("rejected");
  const timedCount = total("timed");
  return {
    advisory,
    timing: {
      ...timing,
      approachingHour: total("approachingHour"),
      pastHour: total("pastHour"),
    },
    formal: {
      applications: total("total"),
      approved,
      decided,
      pending: total("pending"),
      held: total("held"),
      revisions: total("revisions"),
      archived: total("archived"),
      retracted: total("retracted"),
      unverifiedDecisions: total("rawDecisions") - decided - total("retracted"),
      averageHours: timedCount ? total("seconds") / timedCount / 3600 : null,
      researchTypes: byType.map(({ type, total }) => ({ type, total })),
    },
    months: keys.map(month => {
      const formal = formalMonths.find(row => row.month === month);
      return {
        month,
        requests: advisoryMonths.find(row => row.month === month)?.total ?? 0,
        applications: formal?.total ?? 0,
        approved: formal?.approved ?? 0,
      };
    }),
  };
}
