import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  applications as app,
  auditLog,
  committeeMembers as member,
  notifications,
  reviewAssignments,
  users,
} from "../../drizzle/schema";
import {
  institutions,
  reviewInvitations as ledger,
} from "../../drizzle/institutionSchema";
import {
  handlingTargetMinutes,
  invitationGapMinutes,
  maxInvitationEmails,
  quietUntil,
  rotationDays,
  waveMembers,
  waveMinutes,
  waveSeniors,
} from "../../shared/decisionTiming";
import { startAdaptivePoller } from "../_core/adaptivePoller";
import { safeLogError } from "../_core/safeLog";
import { awaitingDecision, getDb, type DatabaseTransaction as Tx } from "../db";
import { mailConfig, mailDay, normalizedEmail } from "../email/config";
import { queueReviewEmail } from "../email/events";
import { cancelClosedReviewMail, wakeEmailOutboxWorker } from "../email/outbox";
import type { ReviewCall } from "../email/templates";
import { retryWriteConflict } from "./retryWriteConflict";
import {
  currentWork,
  eligibleSeat,
  humanAccount,
  platformAdmins,
  studyPeople,
} from "./workControl";

// Invites the application's own committee in fair turns until it is decided.
// review_invitations is the only memory: waves are computed from submittedAt,
// so a restart or a second server process continues where the last one stopped.
// `attempt` counts emails to one person for one round. Attempt 0 is a person
// who was told inside the platform only, at night or past the daily limit.

const minute = 60_000;
const batch = 50;
const hourEvent = "first_hour_reminder";
const capTitle =
  "Invitation emails reached today's limit | بلغت دعوات البريد حدها اليومي";
const waveOf = (submittedAt: Date, now: Date) =>
  Math.max(
    0,
    Math.floor((now.getTime() - submittedAt.getTime()) / (waveMinutes * minute))
  );

/** Applications whose wave or one-hour alert is due. No locks. */
async function dueApplications(now: Date, ids?: number[]) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ id: app.id })
    .from(app)
    .where(
      and(
        awaitingDecision,
        ids ? inArray(app.id, ids) : undefined,
        sql`(COALESCE((SELECT MAX(sent.wave) FROM review_invitations sent
            WHERE sent.applicationId = ${app.id} AND sent.round = ${app.submissionCount}), -1)
          < GREATEST(0, FLOOR(TIMESTAMPDIFF(SECOND, ${app.submittedAt}, ${now}) / ${waveMinutes * 60}))
          OR (${lte(app.submittedAt, new Date(now.getTime() - handlingTargetMinutes * minute))}
            AND NOT EXISTS (SELECT 1 FROM audit_log alerted WHERE alerted.applicationId = ${app.id}
              AND alerted.action = ${hourEvent} AND alerted.details = CONCAT('round=', ${app.submissionCount}))))`
      )
    )
    .orderBy(desc(app.submittedAt), desc(app.id))
    .limit(batch);
  return rows.map(row => row.id);
}

/** One wave at a time across server processes, so the daily limit and the
 * rotation always see the previous wave. Released with the transaction. */
async function takeTurn(tx: Tx) {
  await tx.execute(sql`INSERT INTO request_limits (bucketKey, count, expiresAt)
    VALUES ('review-invitations', 0, 9007199254740991) ON DUPLICATE KEY UPDATE bucketKey = bucketKey`);
}

type Person = { id: number; email: string | null; mailable: boolean };
type Seat = Person & { institutionId: number | null; senior: boolean };

async function loadPeople(tx: Tx, mailOn: boolean) {
  const reachable = (email: string | null) => {
    try {
      return mailOn && !!email && !!normalizedEmail(email);
    } catch {
      return false; // One unusable address never stops a wave.
    }
  };
  const admins: Person[] = (await platformAdmins(tx)).map(row => ({
    ...row,
    mailable: reachable(row.email),
  }));
  const seats = await tx
    .select({
      id: users.id,
      email: users.email,
      institutionId: member.institutionId,
      senior: sql<number>`MAX(${member.isSenior})`.mapWith(Number),
    })
    .from(member)
    .innerJoin(users, and(eq(users.id, member.userId), humanAccount))
    .leftJoin(institutions, eq(institutions.id, member.institutionId))
    .where(
      and(
        eligibleSeat,
        // Administrators are invited in the first wave and alerted after that.
        sql`${users.role} <> 'admin'`,
        sql`(${member.institutionId} IS NULL OR ${institutions.status} = 'active')`
      )
    )
    .groupBy(users.id, users.email, member.institutionId);
  return {
    admins,
    seats: seats.map((row): Seat => ({
      ...row,
      senior: row.senior > 0,
      mailable: reachable(row.email),
    })),
  };
}

const none = { applications: 0, invited: 0, emails: 0, alerts: 0 };

/** Send what is due now. Safe to repeat, to miss and to run twice at once. */
export async function runInvitations(now = new Date(), ids?: number[]) {
  if (ids?.length === 0) return none;
  const db = await getDb();
  if (!db) return none;
  const due = await dueApplications(now, ids);
  if (!due.length) return none;
  let mail: ReturnType<typeof mailConfig> = null;
  try {
    mail = mailConfig();
  } catch {
    // Invitations continue inside the platform.
    console.warn("[invitations] Email is not configured correctly");
  }
  const result = await retryWriteConflict(() =>
    db.transaction(tx => sendWaves(tx, now, due, mail))
  );
  if (result.emails) wakeEmailOutboxWorker();
  return result;
}

async function sendWaves(
  tx: Tx,
  now: Date,
  due: number[],
  mail: ReturnType<typeof mailConfig>
) {
  await takeTurn(tx);
  // A decision, hold, withdrawal or new round takes this same row lock.
  const locked = await tx
    .select({
      id: app.id,
      submissionCount: app.submissionCount,
      submittedAt: app.submittedAt,
      institutionId: app.institutionId,
    })
    .from(app)
    .where(and(inArray(app.id, due), awaitingDecision))
    .orderBy(asc(app.id))
    .for("update");
  const open: {
    id: number;
    round: number;
    submittedAt: Date;
    institutionId: number | null;
  }[] = [];
  for (const row of locked) {
    const pause = await currentWork(tx, row);
    if (row.submittedAt && (!pause || pause.state === "claimed"))
      open.push({
        ...row,
        round: row.submissionCount,
        submittedAt: row.submittedAt,
      });
  }
  if (!open.length) return none;
  const openIds = open.map(row => row.id);

  // Read the ledger under lock: another process may have just written to it.
  const history = await tx
    .select()
    .from(ledger)
    .where(inArray(ledger.applicationId, openIds))
    .for("update");
  const alerted = new Set(
    (
      await tx
        .select({ id: auditLog.applicationId, details: auditLog.details })
        .from(auditLog)
        .where(
          and(
            inArray(auditLog.applicationId, openIds),
            eq(auditLog.action, hourEvent)
          )
        )
    ).map(row => `${row.id}:${row.details}`)
  );
  const votes = new Set(
    (
      await tx
        .select({ id: reviewAssignments.applicationId, userId: member.userId })
        .from(reviewAssignments)
        .innerJoin(member, eq(member.id, reviewAssignments.committeeMemberId))
        .where(
          and(
            inArray(reviewAssignments.applicationId, openIds),
            inArray(reviewAssignments.status, ["approved", "rejected"])
          )
        )
    ).map(row => `${row.id}:${row.userId}`)
  );
  const onStudy = await studyPeople(tx, openIds);
  const { admins, seats } = await loadPeople(tx, !!mail);

  // Whose turn: fewest recent invitations anywhere, then the longest wait.
  const turns = new Map<number, { recent: number; last: number }>();
  if (seats.length)
    for (const row of await tx
      .select({
        userId: ledger.userId,
        recent:
          sql<number>`SUM(${ledger.sentAt} >= ${new Date(now.getTime() - rotationDays * 86400_000)})`.mapWith(
            Number
          ),
        last: sql<number>`UNIX_TIMESTAMP(MAX(${ledger.sentAt}))`.mapWith(
          Number
        ),
      })
      .from(ledger)
      .where(inArray(ledger.userId, [...new Set(seats.map(seat => seat.id))]))
      .groupBy(ledger.userId))
      turns.set(row.userId, { recent: row.recent, last: row.last * 1000 });
  const turn = (id: number) => turns.get(id) ?? { recent: 0, last: 0 };

  // One email per person and run, so one person and time is one email. Later
  // waves leave a third of the day's invitations for new applications.
  const limit = mail?.invitesPerDay ?? 0;
  const [{ used: before }] = await tx
    .select({
      used: sql<number>`COUNT(DISTINCT ${ledger.userId}, ${ledger.sentAt})`.mapWith(
        Number
      ),
    })
    .from(ledger)
    .where(
      and(
        gte(ledger.attempt, 1),
        gte(
          ledger.sentAt,
          new Date(Math.floor(now.getTime() / mailDay) * mailDay)
        )
      )
    );
  let used = before;
  let refused = false;
  const roomLeft = (firstWave: boolean) =>
    used < (firstWave ? limit : limit - Math.ceil(limit / 3));

  const rows: (typeof ledger.$inferInsert)[] = [];
  const notices: { userId: number; applicationId: number; again: boolean }[] =
    [];
  const letters = new Map<number, ReviewCall>();
  const invited = new Set<number>();
  const write = (
    userId: number,
    id: number,
    round: number,
    tone: ReviewCall["tone"],
    urgent: boolean
  ) => {
    const letter = letters.get(userId);
    if (!letter)
      letters.set(userId, { applications: [{ id, round }], tone, urgent });
    else {
      letter.applications.push({ id, round });
      letter.urgent ||= urgent;
      if (letter.tone !== tone) letter.tone = "invitation";
    }
  };

  const night = quietUntil(now) !== null;
  const work = open.map(row => {
    const sent = history.filter(
      item => item.applicationId === row.id && item.round === row.round
    );
    return {
      ...row,
      sent,
      wave: waveOf(row.submittedAt, now),
      last: Math.max(-1, ...sent.map(item => item.wave)),
      alert:
        now.getTime() - row.submittedAt.getTime() >=
          handlingTargetMinutes * minute &&
        !alerted.has(`${row.id}:round=${row.round}`),
    };
  });
  // New applications come before later waves of older ones.
  work.sort(
    (a, b) =>
      Number(a.sent.length > 0) - Number(b.sent.length > 0) ||
      a.submittedAt.getTime() - b.submittedAt.getTime()
  );

  const alerts: { id: number; round: number; to: Person[] }[] = [];
  const queue: { rank: number; send: () => void }[] = [];
  for (const row of work) {
    const free = (person: Person) =>
      !onStudy(row.id, person) && !votes.has(`${row.id}:${person.id}`);
    const overseers = admins.filter(free);
    if (row.alert && overseers.length)
      alerts.push({ id: row.id, round: row.round, to: overseers });
    if (row.last >= row.wave) continue;

    const first = row.sent.length === 0;
    const timely = !!mail && (first || !night);
    const own = seats.filter(
      seat =>
        (seat.institutionId ?? null) === (row.institutionId ?? null) &&
        free(seat)
    );
    const past = (id: number) => {
      const mine = row.sent.filter(item => item.userId === id);
      const mailed = mine.filter(item => item.attempt > 0);
      return {
        told: mine.length > 0,
        attempts: Math.max(0, ...mine.map(item => item.attempt)),
        last: Math.max(0, ...mailed.map(item => item.sentAt.getTime())),
      };
    };
    const next = (group: Person[], quota: number, byMail: boolean) => {
      const waiting = group.filter(person =>
        byMail && person.mailable
          ? past(person.id).attempts === 0
          : !past(person.id).told
      );
      // Reminders start only when everyone in the group had a first turn.
      const chosen =
        waiting.length || !byMail
          ? waiting
          : group.filter(person => {
              const { attempts, last } = past(person.id);
              return (
                person.mailable &&
                attempts < maxInvitationEmails &&
                last <= now.getTime() - invitationGapMinutes * minute
              );
            });
      return chosen
        .sort(
          (a, b) =>
            turn(a.id).recent - turn(b.id).recent ||
            turn(a.id).last - turn(b.id).last ||
            a.id - b.id
        )
        .slice(0, quota);
    };
    const groups: [string, Person[], number][] = [
      ["senior", own.filter(seat => seat.senior), waveSeniors],
      // The one-hour alert already covers a late first wave.
      ["admin", first && !row.alert ? overseers : [], Infinity],
      ["member", own.filter(seat => !seat.senior), waveMembers],
    ];
    for (const [seat, group, quota] of groups)
      queue.push({
        // The people who can decide alone hear about every new application first.
        rank: !first ? 2 : seat === "member" ? 1 : 0,
        send: () => {
          let byMail = timely;
          let chosen = next(group, quota, byMail);
          if (byMail && chosen.length && !roomLeft(first)) {
            refused = true;
            byMail = false;
            chosen = next(group, quota, false);
          }
          for (const person of chosen) {
            const { told, attempts } = past(person.id);
            const wanted = byMail && person.mailable;
            const mailed =
              wanted && (letters.has(person.id) || roomLeft(first));
            if (wanted && !mailed) refused = true;
            if (!mailed && told) continue;
            if (mailed) {
              if (!letters.has(person.id)) used++;
              write(
                person.id,
                row.id,
                row.round,
                attempts ? "reminder" : "invitation",
                first
              );
            }
            rows.push({
              applicationId: row.id,
              round: row.round,
              userId: person.id,
              attempt: mailed ? attempts + 1 : 0,
              wave: row.wave,
              seat,
              sentAt: now,
            });
            notices.push({
              userId: person.id,
              applicationId: row.id,
              again: attempts > 0,
            });
            invited.add(row.id);
            turns.set(person.id, {
              recent: turn(person.id).recent + 1,
              last: now.getTime(),
            });
          }
        },
      });
  }
  for (const { send } of queue.sort((a, b) => a.rank - b.rank)) send();

  if (rows.length) await tx.insert(ledger).values(rows);
  await tellInPlatform(tx, now, notices);
  for (const alert of alerts) {
    await tx.insert(notifications).values(
      alert.to.map(({ id }) => ({
        userId: id,
        applicationId: alert.id,
        type: "review_reminder" as const,
        title: "One hour without a decision | مضت ساعة بلا قرار",
        message: `#${alert.id} · You can decide it now. يمكنك اتخاذ القرار الآن.`,
        createdAt: now,
      }))
    );
    // Outlives inbox cleanup, so each round is alerted once.
    await tx.insert(auditLog).values({
      applicationId: alert.id,
      action: hourEvent,
      details: `round=${alert.round}`,
    });
    // At night the outbox holds this until morning, and drops it if decided.
    for (const person of alert.to)
      if (person.mailable)
        write(person.id, alert.id, alert.round, "hour", false);
  }
  if (refused && limit) await reportLimit(tx, now, admins, limit);
  let emails = 0;
  // Always lock accounts in the same order.
  for (const [userId, letter] of [...letters].sort(([a], [b]) => a - b))
    if ((await queueReviewEmail(userId, letter, tx)).status === "queued")
      emails++;
  return {
    applications: invited.size,
    invited: rows.length,
    emails,
    alerts: alerts.length,
  };
}

/** One unread notice about an application is enough for one person. */
async function tellInPlatform(
  tx: Tx,
  now: Date,
  notices: { userId: number; applicationId: number; again: boolean }[]
) {
  if (!notices.length) return;
  const unread = new Set(
    (
      await tx
        .select({
          userId: notifications.userId,
          id: notifications.applicationId,
        })
        .from(notifications)
        .where(
          and(
            inArray(notifications.userId, [
              ...new Set(notices.map(n => n.userId)),
            ]),
            eq(notifications.isRead, false),
            inArray(notifications.type, [
              "review_assignment",
              "review_reminder",
            ])
          )
        )
    ).map(row => `${row.id}:${row.userId}`)
  );
  const fresh = notices.filter(
    n => !unread.has(`${n.applicationId}:${n.userId}`)
  );
  if (fresh.length)
    await tx.insert(notifications).values(
      fresh.map(({ userId, applicationId, again }) => ({
        userId,
        applicationId,
        type: again
          ? ("review_reminder" as const)
          : ("review_assignment" as const),
        title: again
          ? "Review reminder | تذكير بالمراجعة"
          : "Review invitation | دعوة للمراجعة",
        message: `#${applicationId} · Open it and record your decision. افتح الطلب وسجّل قرارك.`,
        createdAt: now,
      }))
    );
}

/** Administrators hear once a day that invitations stopped going out by email. */
async function reportLimit(tx: Tx, now: Date, admins: Person[], limit: number) {
  if (!admins.length) return;
  const today = new Date(Math.floor(now.getTime() / mailDay) * mailDay);
  const told = new Set(
    (
      await tx
        .select({ userId: notifications.userId })
        .from(notifications)
        .where(
          and(
            inArray(
              notifications.userId,
              admins.map(admin => admin.id)
            ),
            eq(notifications.title, capTitle),
            gte(notifications.createdAt, today)
          )
        )
    ).map(row => row.userId)
  );
  const recipients = admins.filter(admin => !told.has(admin.id));
  if (recipients.length)
    await tx.insert(notifications).values(
      recipients.map(({ id }) => ({
        userId: id,
        type: "general" as const,
        title: capTitle,
        message: `Limit: ${limit} a day, with a third kept for new applications. Invitations continue inside the platform. To send more, raise MAIL_DAILY_LIMIT and REVIEW_INVITES_PER_DAY. الحد: ${limit} يومياً، ويُحفظ ثلثها للطلبات الجديدة. تستمر الدعوات داخل المنصة.`,
        createdAt: now,
      }))
    );
}

/** Every minute. An idle run is two small queries. */
export function startInvitationWorker(): () => Promise<void> {
  const poller = startAdaptivePoller({
    minMs: minute,
    maxMs: minute,
    initialDelayMs: 15_000,
    run: async () => {
      await cancelClosedReviewMail();
      await runInvitations();
      return false;
    },
    onError: error =>
      console.warn("[invitations] Will retry in a minute", safeLogError(error)),
  });
  return () => poller.stop();
}
