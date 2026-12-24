import {
  and,
  asc,
  eq,
  gt,
  inArray,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import {
  applications as app,
  auditLog,
  committeeMembers as member,
  notifications,
  users,
} from "../../drizzle/schema";
import {
  handlingTargetMinutes,
  reminderMinutes,
} from "../../shared/decisionTiming";
import { awaitingDecision, getDb } from "../db";
import { currentWork, eligibleSeat, humanAccount } from "./workControl";
import { retryWriteConflict } from "./retryWriteConflict";

// One internal notification batch per round. The audit marker outlives inbox
// cleanup. Both it and the notices commit under the same lock as the decision.
const event = "first_hour_reminder";

export async function runFirstHourReminders(now = new Date(), ids?: number[]) {
  if (ids?.length === 0) return 0;
  const db = await getDb();
  if (!db) return 0;
  const due = and(
    awaitingDecision,
    inArray(app.status, ["under_review", "pending_admin"]),
    gt(
      app.submittedAt,
      new Date(now.getTime() - handlingTargetMinutes * 60_000)
    ),
    lte(app.submittedAt, new Date(now.getTime() - reminderMinutes * 60_000))
  );
  const projection = {
    id: app.id,
    applicantId: app.applicantId,
    submissionCount: app.submissionCount,
  };
  // Filter prior batches before LIMIT so they cannot crowd out new arrivals.
  const candidates = await db
    .select(projection)
    .from(app)
    .where(
      and(
        due,
        ids ? inArray(app.id, ids) : undefined,
        notExists(
          db
            .select({ id: auditLog.id })
            .from(auditLog)
            .where(
              and(
                eq(auditLog.applicationId, app.id),
                eq(auditLog.action, event),
                sql`${auditLog.details} = CONCAT('round=', ${app.submissionCount})`
              )
            )
        )
      )
    )
    .orderBy(asc(app.submittedAt), asc(app.id))
    .limit(100);

  let batches = 0;
  for (const candidate of candidates) {
    const sent = await retryWriteConflict(() =>
      db.transaction(async tx => {
        const [row] = await tx
          .select(projection)
          .from(app)
          .where(
            and(
              eq(app.id, candidate.id),
              eq(app.submissionCount, candidate.submissionCount),
              due
            )
          )
          .for("update");
        if (!row) return false;
        const details = "round=" + row.submissionCount;
        const [alreadySent] = await tx
          .select({ id: auditLog.id })
          .from(auditLog)
          .where(
            and(
              eq(auditLog.applicationId, row.id),
              eq(auditLog.action, event),
              eq(auditLog.details, details)
            )
          )
          .limit(1);
        if (alreadySent) return false;
        const claim = await currentWork(tx, row);
        if (claim && claim.state !== "claimed") return false;
        const recipients = await tx
          .selectDistinct({ id: users.id })
          .from(users)
          .leftJoin(member, and(eq(member.userId, users.id), eligibleSeat))
          .where(
            and(
              humanAccount,
              ne(users.id, row.applicantId),
              or(
                eq(users.role, "admin"),
                and(
                  eq(member.isSenior, true),
                  claim ? eq(users.id, claim.userId) : undefined
                )
              )
            )
          );
        if (recipients.length === 0) return false;
        for (let i = 0; i < recipients.length; i += 250)
          await tx.insert(notifications).values(
            recipients.slice(i, i + 250).map(({ id }) => ({
              userId: id,
              applicationId: row.id,
              type: "review_reminder" as const,
              title: "Review follow-up | متابعة المراجعة",
              message: `#${row.id} · Waiting at least 45 minutes. Check the next step in the committee queue. مضت ٤٥ دقيقة على الأقل. راجع الخطوة التالية في قائمة اللجنة.`,
            }))
          );
        await tx
          .insert(auditLog)
          .values({ applicationId: row.id, action: event, details });
        return true;
      })
    );
    if (sent) batches++;
  }
  return batches;
}
