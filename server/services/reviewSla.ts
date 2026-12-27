import { and, desc, eq, gt, gte, inArray, lte } from "drizzle-orm";
import { applications, auditLog, committeeMembers, notifications, reviewAssignments, users } from "../../drizzle/schema";
import { promisedHours } from "../../shared/decisionTiming";
import { startAdaptivePoller } from "../_core/adaptivePoller";
import { safeLogError } from "../_core/safeLog";
import { auditActorRole, awaitingDecision, getDb } from "../db";
import { queueReviewEmail } from "../emailService";
import type { ReviewCall } from "../email/templates";
import { sameCommittee } from "./tenant";
import { committeeOpen, eligibleSeat, humanAccount, platformAdmins, studyPeople } from "./workControl";

/**
 * Slow follow-up, every 30 minutes. It retires assignments that ran out,
 * reminds people an administrator assigned by hand, and tells administrators
 * about applications past the promised 24 hours. Invitations, their reminders
 * and the one-hour alert live in invitations.ts. Nobody needs an assignment to
 * vote, so nothing is assigned automatically. It never records a decision.
 */
const DUE_SOON_MS = 6 * 3600_000;
const SWEEP_LIMIT = 200;

type Notice = { userId: number; applicationId: number; type: "review_reminder" | "review_assignment"; title: string; message: string; since: Date };

/** In-app notices are idempotent per recipient, application, type and title since `since`. */
async function notifyOnce(notice: Notice): Promise<boolean> {
  const db = await getDb(); if (!db) return false;
  const [existing] = await db.select({ id: notifications.id }).from(notifications)
    .where(and(eq(notifications.userId, notice.userId), eq(notifications.applicationId, notice.applicationId), eq(notifications.type, notice.type), eq(notifications.title, notice.title), gte(notifications.createdAt, notice.since))).limit(1);
  if (existing) return false;
  await db.insert(notifications).values({ userId: notice.userId, applicationId: notice.applicationId, type: notice.type, title: notice.title, message: notice.message });
  return true;
}

const scoped = (ids?: number[]) => (ids ? inArray(applications.id, ids.length ? ids : [-1]) : undefined);

/** Retire assignments whose time ran out, so another member can take the place. */
export async function expireLapsedReviews(actorUserId: number | null = null, ids?: number[], now = new Date()): Promise<number> {
  const db = await getDb(); if (!db) return 0;
  const [result] = await db.update(reviewAssignments).set({ status: "expired" })
    .where(and(eq(reviewAssignments.status, "pending"), lte(reviewAssignments.expiresAt, now), ids ? inArray(reviewAssignments.applicationId, ids.length ? ids : [-1]) : undefined));
  const expired = result.affectedRows;
  if (expired) await db.insert(auditLog).values({ userId: actorUserId, actorRole: auditActorRole(actorUserId), action: "review_sla_reassign", details: `Retired ${expired} lapsed assignments.` });
  return expired;
}

/** Remind an assigned reviewer whose time ends within six hours. */
async function remindDueSoon(now: Date, ids?: number[]): Promise<number> {
  const db = await getDb(); if (!db) return 0;
  const due = await db.select({ applicationId: reviewAssignments.applicationId, round: applications.submissionCount, assignedAt: reviewAssignments.assignedAt, userId: users.id })
    .from(reviewAssignments)
    .innerJoin(applications, eq(applications.id, reviewAssignments.applicationId))
    .innerJoin(committeeMembers, and(eq(committeeMembers.id, reviewAssignments.committeeMemberId), eligibleSeat, sameCommittee))
    .innerJoin(users, and(eq(users.id, committeeMembers.userId), humanAccount))
    .where(and(eq(reviewAssignments.status, "pending"), gt(reviewAssignments.expiresAt, now), lte(reviewAssignments.expiresAt, new Date(now.getTime() + DUE_SOON_MS)),
      committeeOpen, awaitingDecision, scoped(ids)))
    .orderBy(reviewAssignments.expiresAt).limit(SWEEP_LIMIT);
  let sent = 0;
  for (const row of due) {
    if (!await notifyOnce({ userId: row.userId, applicationId: row.applicationId, type: "review_reminder", since: row.assignedAt,
      title: "Review due soon | موعد المراجعة يقترب",
      message: "Your assigned review is due within six hours. موعد المراجعة المكلّف بها خلال ست ساعات." })) continue;
    sent++;
    await queueReviewEmail(row.userId, { applications: [{ id: row.applicationId, round: row.round }], tone: "reminder", urgent: false }).catch(() => null);
  }
  return sent;
}

/** Tell administrators once per round when the promised 24 hours have passed. One email each, however many. */
async function escalateOverdue(now: Date, ids?: number[]): Promise<number> {
  const db = await getDb(); if (!db) return 0;
  const cutoff = new Date(now.getTime() - promisedHours * 3600_000);
  // Newest overdue first: older ones were already alerted; the per-recipient notice is idempotent.
  const overdue = await db.select({ id: applications.id, round: applications.submissionCount, submittedAt: applications.submittedAt }).from(applications)
    .where(and(awaitingDecision, lte(applications.submittedAt, cutoff), scoped(ids)))
    .orderBy(desc(applications.submittedAt)).limit(SWEEP_LIMIT);
  if (!overdue.length) return 0;
  const admins = await platformAdmins(db);
  const onStudy = await studyPeople(db, overdue.map(app => app.id));
  const letters = new Map<number, ReviewCall["applications"]>(), escalated = new Set<number>();
  for (const app of overdue) for (const admin of admins) {
    if (onStudy(app.id, admin) || !await notifyOnce({ userId: admin.id, applicationId: app.id, type: "review_reminder", since: app.submittedAt ?? cutoff,
      title: "24-hour review target missed | تجاوز هدف المراجعة خلال 24 ساعة",
      message: `#${app.id} · No decision after 24 hours. Please decide now. مضت ٢٤ ساعة بلا قرار. يرجى اتخاذ القرار الآن.` })) continue;
    escalated.add(app.id);
    letters.set(admin.id, [...letters.get(admin.id) ?? [], { id: app.id, round: app.round }]);
  }
  for (const [userId, waiting] of letters)
    await queueReviewEmail(userId, { applications: waiting, tone: "overdue", urgent: false }).catch(() => null);
  return escalated.size;
}

/** `ids` limits a sweep to given applications (tests share one database). */
export async function runReviewSlaSweep(now = new Date(), ids?: number[]) {
  const expired = await expireLapsedReviews(null, ids, now);
  const reminders = await remindDueSoon(now, ids);
  const escalations = await escalateOverdue(now, ids);
  return { expired, reminders, escalations };
}

/** Screening found items needing human judgement: tell administrators once per
 * submission version, inside the platform. The first wave already emailed them. */
export async function notifyScreeningEscalation(applicationId: number, applicationVersion: number): Promise<void> {
  const db = await getDb(); if (!db) return;
  const onStudy = await studyPeople(db, [applicationId]);
  for (const admin of await platformAdmins(db)) if (!onStudy(applicationId, admin))
    await notifyOnce({ userId: admin.id, applicationId, type: "review_assignment", since: new Date(0),
      title: `Screening flagged items for human attention (v${applicationVersion}) | عناصر تتطلب انتباهاً بشرياً`,
      message: `#${applicationId} · The automated check found points to look at before deciding. وجد الفحص الآلي نقاطاً تحتاج إلى نظر قبل القرار.` });
}

/** Sweep every 30 minutes (first run two minutes after boot); a handful of indexed queries per run. */
export function startReviewSlaWorker(): () => Promise<void> {
  const poller = startAdaptivePoller({ minMs: 30 * 60_000, maxMs: 30 * 60_000, initialDelayMs: 2 * 60_000,
    run: async () => { await runReviewSlaSweep(); return false; },
    onError: error => console.warn("[review-sla] Sweep unavailable; will retry", safeLogError(error)),
  });
  return () => poller.stop();
}
