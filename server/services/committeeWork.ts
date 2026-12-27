import { CapacityError, Semaphore } from "../_core/concurrency";
import { retryWriteConflict } from "./retryWriteConflict";
import { randomUUID } from "node:crypto";
import { enqueueAdministrativeEmail } from "../email/events";
import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { verificationNumber } from "@shared/verification";
import { votesToDecide } from "../../shared/decisionRoutes";
import {
  applications as a,
  applicationVersions,
  auditLog,
  committeeMembers as m,
  notifications,
  reviewAssignments as r,
  users as u,
  type Application,
} from "../../drizzle/schema";
import { applicationScreeningJobs as jobs } from "../../drizzle/screeningSchema";
import { workClaims as w } from "../../drizzle/workSchema";
import { router, staffProcedure } from "../_core/trpc";
import {
  getDb,
  reportedDecisions,
  type DatabaseTransaction as Tx,
} from "../db";
import { revisionFields } from "./governance";
import { buildRevisionPlan } from "./revisionPlan";
import { coveredBy, independent, isConflicted, sameCommittee, seatIn, staffSeat } from "./tenant";
import {
  changed,
  currentWork,
  denied,
  eligibleSeat,
  humanAccount,
  notifyAdministrators,
} from "./workControl";

const id = z.number().int().positive().max(2147483647);
const pageSize = 24;
const open = and(
  inArray(a.status, ["pending_admin", "under_review"]),
  isNotNull(a.submittedAt),
  isNull(a.humanDecisionAt)
)!;
const liveAssignment = () =>
  or(
    inArray(r.status, ["approved", "rejected"]),
    and(eq(r.status, "pending"), gt(r.expiresAt, new Date()))
  )!;
const events = {
  take: "work_claimed",
  release: "work_released",
  review: "reviewer_claimed",
  hold: "work_held",
  resume: "work_resumed",
  archive: "work_archived",
  restore: "work_restored",
  revise: "revision_requested",
  assign: "manual_assignment",
} as const;
const command = z
  .object({
    applicationId: id,
    round: id,
    action: z.enum([
      "take",
      "release",
      "review",
      "hold",
      "resume",
      "archive",
      "restore",
      "revise",
      "assign",
    ]),
    committeeMemberId: id.optional(),
    expectedClaim: z.string().max(36).optional(),
    reason: z.string().trim().max(2000).optional(),
  })
  .strict();
type Command = z.infer<typeof command>;
type Access = Awaited<ReturnType<typeof identify>>;
async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db;
}
/** Who is asking, for one application or for the whole queue. With an
 * application, only the seat in that application's own committee counts. */
async function identify(tx: Tx, userId: number, app?: Pick<Application, "id" | "institutionId">, lock = false) {
  const query = tx.select({ role: u.role }).from(u)
    .where(and(eq(u.id, userId), humanAccount));
  const [actor] = await (lock ? query.for("update") : query);
  if (!actor || (app && (await isConflicted(tx, userId, app.id)))) throw denied();
  let seat: { id: number; isSenior: boolean } | undefined;
  if (app) seat = await staffSeat(tx, userId, app, lock);
  else
    [seat] = await tx.select({ id: m.id, isSenior: m.isSenior }).from(m)
      .where(and(eq(m.userId, userId), eligibleSeat))
      .orderBy(desc(m.isSenior), desc(m.id)).limit(1);
  const admin = actor.role === "admin";
  if (!admin && !seat) throw denied();
  const role = admin
    ? ("admin" as const)
    : seat?.isSenior
      ? ("senior" as const)
      : ("committee" as const);
  return {
    userId,
    admin,
    editor: admin || !!seat?.isSenior,
    senior: role === "senior",
    role,
    seat: seat?.id,
  };
}
function liveReviews(tx: Tx, ids: number[]) {
  return tx
    .select({
      applicationId: r.applicationId,
      memberId: m.id,
      userId: u.id,
      status: r.status,
    })
    .from(r)
    .innerJoin(a, eq(a.id, r.applicationId))
    .innerJoin(m, and(eq(m.id, r.committeeMemberId), eligibleSeat, sameCommittee))
    .innerJoin(u, and(eq(u.id, m.userId), humanAccount))
    // TiDB refuses a subquery inside ON, so independence belongs in WHERE.
    .where(and(independent(u.id), inArray(r.applicationId, ids), liveAssignment()));
}
const filters = z
  .object({
    applicationId: id.optional(),
    // An explicit null starts an oldest-first active queue. Older clients omit
    // after entirely and keep their numeric, descending-ID pagination.
    after: z.object({ submittedAt: z.date(), id }).strict().nullish(),
    before: id.optional(),
    archived: z.boolean().optional(),
    held: z.boolean().optional(),
    approved: z.boolean().optional(),
  })
  .strict()
  .refine(
    input =>
      input.after === undefined ||
      !(
        input.before ||
        input.applicationId ||
        input.held ||
        input.archived ||
        input.approved
      ),
    { message: "Use the submission cursor only for the active queue." }
  );
async function list(tx: Tx, userId: number, input: z.infer<typeof filters>) {
  const { admin, editor, senior } = await identify(tx, userId);
  const { applicationId, before, after, archived, held, approved } = input;
  const oldestFirst = after !== undefined;
  if (!editor && (archived || held || approved)) throw denied();
  const paused = archived ? "archived" : held ? "held" : null;
  const now = new Date();
  const free = or(
    isNull(w.applicationId),
    and(
      eq(w.state, "claimed"),
      or(isNull(w.expiresAt), lt(w.expiresAt, now), eq(w.userId, userId))
    )
  )!;
  const live = sql`FROM review_assignments rr JOIN committee_members cm ON cm.id=rr.committeeMemberId AND COALESCE(cm.institutionId,0)=COALESCE(${a.institutionId},0)
 JOIN users uu ON uu.id=cm.userId WHERE rr.applicationId=${a.id} AND cm.isActive=1 AND cm.appointedAt IS NOT NULL AND CHAR_LENGTH(TRIM(cm.qualificationReference))>=10
 AND uu.id<>${a.applicantId} AND COALESCE(uu.loginMethod,'') NOT IN ('deleted','digital_reviewer') AND uu.openId NOT LIKE 'digital-reviewer:%'
 AND (rr.status IN ('approved','rejected') OR (rr.status='pending' AND rr.expiresAt>CURRENT_TIMESTAMP))`;
  const rows = await tx
    .select({
      id: a.id,
      round: a.submissionCount,
      title: a.researchTitle,
      category: sql<Application["irbCategory"]>`COALESCE(${a.aiCategory}, ${a.irbCategory})`,
      // This viewer's seat in the application's own committee.
      seat: sql<number | null>`(SELECT MAX(seat.id) FROM committee_members seat WHERE seat.userId=${userId} AND seat.isActive=1
        AND seat.appointedAt IS NOT NULL AND CHAR_LENGTH(TRIM(seat.qualificationReference))>=10
        AND COALESCE(seat.institutionId,0)=COALESCE(${a.institutionId},0))`,
      submittedAt: a.submittedAt,
      irbNumber: approved && editor ? a.irbNumber : sql<null>`NULL`,
      claim: w,
      holder: u.name,
    })
    .from(a)
    .leftJoin(w, and(eq(w.applicationId, a.id), eq(w.round, a.submissionCount)))
    .leftJoin(u, eq(u.id, w.userId))
    .where(
      and(
        independent(userId),
        // Titles, holds and approvals need a senior seat in that committee.
        admin ? undefined : coveredBy(userId, editor),
        approved ? and(gt(a.id, 0), gt(a.applicantId, 0), reportedDecisions.approved) : open,
        applicationId ? eq(a.id, applicationId) : undefined,
        before ? lt(a.id, before) : undefined,
        after
          ? or(
              gt(a.submittedAt, after.submittedAt),
              and(eq(a.submittedAt, after.submittedAt), gt(a.id, after.id))
            )
          : undefined,
        paused
          ? eq(w.state, paused)
          : approved || (applicationId && editor)
            ? undefined
            : senior
              ? free
              : or(isNull(w.applicationId), eq(w.state, "claimed")),
        editor
          ? undefined
          : and(
              sql`NOT EXISTS (SELECT 1 ${live} AND cm.userId=${userId})`,
              sql`(SELECT COUNT(DISTINCT cm.userId) ${live}) < ${votesToDecide}`
            )
      )
    )
    .orderBy(...(oldestFirst ? [asc(a.submittedAt), asc(a.id)] : [desc(a.id)]))
    .limit(pageSize + 1);
  const page = rows.slice(0, pageSize);
  const reviews = page.length
    ? await liveReviews(
        tx,
        page.map(x => x.id)
      )
    : [];
  const entries = page.map(row => {
    const relevant = reviews.filter(x => x.applicationId === row.id);
    const mine = relevant.find(x => x.userId === userId);
    const count = new Set(relevant.map(x => x.userId)).size;
    const c = row.claim;
    const claim =
      !editor || approved || !c
        ? ("open" as const)
        : c.state !== "claimed"
          ? c.state
          : !c.expiresAt || c.expiresAt <= now
            ? ("open" as const)
            : c.userId === userId
              ? ("mine" as const)
              : ("taken" as const);
    const slots = votesToDecide;
    return {
      id: row.id,
      round: row.round,
      title: editor ? row.title : null,
      ...(approved && editor ? { irbNumber: verificationNumber(row.irbNumber ?? "") } : {}),
      category: row.category,
      submittedAt: row.submittedAt,
      claim,
      claimToken:
        claim === "mine" || (claim === "taken" && !senior)
          ? (c?.token ?? null)
          : null,
      assigned: mine?.status === "pending",
      reviewed: !!mine && mine.status !== "pending",
      slots,
      reviewCount: relevant.filter(x => x.status !== "pending").length,
      canReview:
        !approved &&
        !!row.seat &&
        !mine &&
        count < slots &&
        claim !== "archived" &&
        claim !== "held",
      expiresAt: claim !== "open" ? (c?.expiresAt ?? null) : null,
      holder: claim !== "open" ? row.holder : null,
      reason: claim !== "open" ? (c?.reason ?? null) : null,
    };
  });
  const last = page.at(-1);
  return {
    editor,
    senior,
    // One reference time for all active rows, refreshed by the queue poll.
    asOfMs: editor && !paused && !approved ? now.getTime() : null,
    entries,
    next:
      rows.length > pageSize && last
        ? oldestFirst && last.submittedAt
          ? { submittedAt: last.submittedAt, id: last.id }
          : last.id
        : null,
  };
}

async function assign(tx: Tx, app: Application, actor: Access, cmd: Command) {
  const self = cmd.action === "review";
  const memberId = self ? actor.seat : cmd.committeeMemberId;
  if (!memberId) throw denied();
  const [member] = await tx
    .select({ userId: u.id })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(
      and(
        eq(m.id, memberId),
        eligibleSeat,
        humanAccount,
        seatIn(app.institutionId)
      )
    )
    .for("update");
  if (!member || (self && member.userId !== actor.userId) ||
      (await isConflicted(tx, member.userId, app.id))) throw denied();
  const reviews = await liveReviews(tx, [app.id]);
  const occupied = new Set(reviews.map(x => x.userId));
  const slots = votesToDecide;
  if (occupied.has(member.userId) || (self && occupied.size >= slots))
    throw changed();
  await tx
    .update(r)
    .set({ status: "expired" })
    .where(
      and(
        eq(r.applicationId, app.id),
        eq(r.status, "pending"),
        sql`${r.expiresAt} <= CURRENT_TIMESTAMP`
      )
    );
  await tx.insert(r).values({
    applicationId: app.id,
    committeeMemberId: memberId,
    assignedBy: self ? "system" : "admin",
    status: "pending",
    expiresAt: new Date(Date.now() + 86400000),
  });
  await tx
    .update(m)
    .set({ totalAssignments: sql`${m.totalAssignments} + 1` })
    .where(eq(m.id, memberId));
  if (
    occupied.size + 1 >= slots &&
    !reviews.some(row => row.status !== "pending")
  ) {
    await tx.update(a).set({ status: "under_review" }).where(eq(a.id, app.id));
  }
  if (!self)
    await tx.insert(notifications).values({
      userId: member.userId,
      applicationId: app.id,
      type: "review_assignment",
      title: "Review assigned | تكليف بالمراجعة",
      message:
        "See your committee assignments. يرجى مراجعة التكليفات في لوحة اللجنة.",
    });
  return memberId;
}

// Simultaneous alerts cause synchronized refreshes and claims. Reserve separate
// capacity for actions so polling cannot consume the entire connection pool.
// The application row lock remains authoritative across server instances.
const claims = new Semaphore(4, 256, 8_000);
const listings = new Semaphore(2, 256, 8_000);
async function boundedWork<T>(gate: Semaphore, execute: () => Promise<T>) {
  try {
    return await gate.run(execute);
  } catch (error) {
    if (error instanceof CapacityError)
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Committee queue is busy. Refresh and try again.",
      });
    throw error;
  }
}

export function actOnWork(userId: number, cmd: Command, legacyAssign = false) {
  return boundedWork(claims, () => processAction(userId, cmd, legacyAssign));
}

async function processAction(
  userId: number,
  cmd: Command,
  legacyAssign: boolean
) {
  const db = await database();
  const recipient = await retryWriteConflict(() =>
    db.transaction(async tx => {
      const [app] = await tx
        .select()
        .from(a)
        .where(and(eq(a.id, cmd.applicationId), open))
        .for("update");
      if (!app || app.submissionCount !== cmd.round) throw changed();
      const actor = await identify(tx, userId, app, true);
      const { action, reason } = cmd;
      if (!actor.editor && action !== "review") throw denied();
      const claim = await currentWork(tx, app);
      const mine = claim?.state === "claimed" && claim.userId === userId;
      const key = eq(w.applicationId, app.id);
      const pause = action === "hold" || action === "archive";
      if (
        (pause || action === "revise") &&
        (!reason || reason.length < (pause ? 10 : 20))
      )
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Give a specific reason for this action.",
        });
      let memberId: number | undefined;
      if (action === "take" || pause) {
        if (action === "take" ? !!claim : !mine) throw changed();
        const values = {
          token: randomUUID(),
          applicationId: app.id,
          round: app.submissionCount,
          userId,
          state:
            action === "take"
              ? ("claimed" as const)
              : action === "hold"
                ? ("held" as const)
                : ("archived" as const),
          reason: pause ? reason! : null,
          expiresAt: pause ? null : new Date(Date.now() + 7200000),
        };
        await tx.insert(w).values(values).onDuplicateKeyUpdate({ set: values });
      } else if (
        action === "release" ||
        action === "restore" ||
        action === "resume"
      ) {
        if (
          action === "release"
            ? (!mine && !(actor.admin && claim?.state === "claimed")) ||
              !cmd.expectedClaim ||
              cmd.expectedClaim !== claim?.token
            : claim?.state !== (action === "restore" ? "archived" : "held")
        )
          throw changed();
        await tx.delete(w).where(key);
      } else if (action === "revise") {
        if (!mine) throw changed();
        await tx
          .update(a)
          .set({ ...revisionFields, adminNotes: null, rejectionReason: reason })
          .where(eq(a.id, app.id));
        await tx
          .update(r)
          .set({ status: "expired" })
          .where(and(eq(r.applicationId, app.id), eq(r.status, "pending")));
        await tx.delete(w).where(key);
        await tx.insert(notifications).values({
          userId: app.applicantId,
          applicationId: app.id,
          type: "resubmission_required",
          title: "Changes requested | طلب تعديلات",
          message:
            "Open your application for requested corrections. افتح طلبك للاطلاع على التعديلات المطلوبة.",
        });
      } else {
        if (
          action === "review"
            ? claim && claim.state !== "claimed"
            : !mine && !(legacyAssign && actor.admin && !claim)
        )
          throw changed();
        memberId = await assign(tx, app, actor, cmd);
      }
      const event = events[action];
      await tx.insert(auditLog).values({
        userId,
        actorRole: actor.role,
        applicationId: app.id,
        action: event,
        details: JSON.stringify({
          round: cmd.round,
          previousHolder: claim?.userId,
          memberId,
          reason: pause || action === "revise" ? reason : undefined,
        }),
      });
      if (actor.senior) await notifyAdministrators(tx, userId, event, app.id);
      return action === "revise" ? app.applicantId : undefined;
    })
  );
  // Only the application workspace includes the requested corrections.
  // No confidential revision text is included in a transactional email.
  if (recipient)
    await enqueueAdministrativeEmail({
      userId: recipient,
      eventId: `revision:${cmd.applicationId}:round:${cmd.round}`,
      path: `/application/${cmd.applicationId}`,
      category: "transactional",
      subjectEn: "Application changes requested",
      subjectAr: "تعديلات مطلوبة على طلبك",
      bodyEn:
        "Open your application to review the committee’s requested changes and submit a revised version.",
      bodyAr:
        "افتح طلبك للاطلاع على تعديلات اللجنة المطلوبة وإرسال النسخة المعدلة.",
    }).catch(() =>
      console.warn(
        "[committee] Revision email unavailable. In-app notice saved."
      )
    );
  return { success: true as const };
}

async function claimedCase(
  tx: Tx,
  userId: number,
  applicationId: number,
  round?: number
) {
  const [app] = await tx
    .select({ id: a.id, applicantId: a.applicantId, institutionId: a.institutionId, round: a.submissionCount })
    .from(a)
    .where(and(eq(a.id, applicationId), open));
  // Check the committee first. Outsiders learn nothing about who holds a case.
  if (!(await identify(tx, userId, app)).editor) throw denied();
  if (!app || (round && round !== app.round)) throw changed();
  const [claim] = await tx
    .select({ id: w.applicationId })
    .from(w)
    .where(
      and(
        eq(w.applicationId, app.id),
        eq(w.round, app.round),
        eq(w.userId, userId),
        eq(w.state, "claimed"),
        gt(w.expiresAt, new Date())
      )
    );
  if (!claim) throw changed();
  return app;
}
export const workRouter = router({
  list: staffProcedure
    .input(filters)
    .query(({ ctx, input }) =>
      boundedWork(listings, async () =>
        (await database()).transaction(tx => list(tx, ctx.user.id, input))
      )
    ),
  act: staffProcedure
    .input(command)
    .mutation(({ ctx, input }) => actOnWork(ctx.user.id, input)),
  reviewers: staffProcedure
    .input(z.object({ applicationId: id }))
    .query(async ({ ctx, input }) =>
      (await database()).transaction(async tx => {
        const app = await claimedCase(tx, ctx.user.id, input.applicationId);
        const occupied = new Set(
          (await liveReviews(tx, [app.id])).map(row => row.userId)
        );
        const reviewers = await tx
          .select({ id: m.id, userId: m.userId, name: u.name })
          .from(m)
          .innerJoin(u, eq(u.id, m.userId))
          .innerJoin(a, eq(a.id, app.id))
          .where(and(eligibleSeat, humanAccount, sameCommittee, independent(u.id)))
          .orderBy(u.name, m.id);
        return reviewers
          .filter(row => !occupied.has(row.userId))
          .map(({ id, name }) => ({ id, name: name || `Reviewer #${id}` }));
      })
    ),
  plan: staffProcedure
    .input(
      z.object({ applicationId: id, round: id, lang: z.enum(["en", "ar"]) })
    )
    .query(async ({ ctx, input }) =>
      (await database()).transaction(async tx => {
        const app = await claimedCase(
          tx,
          ctx.user.id,
          input.applicationId,
          input.round
        );
        const [row] = await tx
          .select({ job: jobs })
          .from(applicationVersions)
          .leftJoin(
            jobs,
            and(
              eq(jobs.applicationId, app.id),
              eq(jobs.applicantId, app.applicantId),
              eq(jobs.applicationVersion, applicationVersions.version)
            )
          )
          .where(eq(applicationVersions.applicationId, app.id))
          .orderBy(desc(applicationVersions.version))
          .limit(1);
        return {
          draft: row?.job ? buildRevisionPlan(row.job, input.lang) : "",
        };
      })
    ),
});
