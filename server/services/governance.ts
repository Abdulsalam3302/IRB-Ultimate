import { availableWork, notifyAdministrators } from "./workControl";
import { accountByEmail, emailVerified, refuse, typedEmail } from "./emailVerification";
import { appointingSeat, appointmentReference, assertCommitteeOpen, retireSeats } from "./institutions";
import { issuanceEnabled } from "./intake";
import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  auditLog,
  committeeMembers,
  notifications,
  reviewAssignments,
  users,
  type CommitteeMember,
} from "../../drizzle/schema";
import {
  appeals,
  directory,
  directorySequence,
} from "../../drizzle/governanceSchema";
import { accountAuthState } from "../../drizzle/authSchema";
import { auditActorRole, getDb } from "../db";
import {
  adminProcedure,
  isPlatformOwner,
  protectedProcedure,
  router,
  staffProcedure,
} from "../_core/trpc";
import { ENV } from "../_core/env";

async function dbOrFail() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db;
}
type Tx = Parameters<
  Parameters<Awaited<ReturnType<typeof dbOrFail>>["transaction"]>[0]
>[0];
const id = z.number().int().positive();
const rejected = ["rejected", "permanently_rejected"] as const;
const forbidden = () =>
  new TRPCError({
    code: "FORBIDDEN",
    message: "Independent committee authority required.",
  });
const conflict = () =>
  new TRPCError({
    code: "CONFLICT",
    message: "This record changed. Refresh and try again.",
  });

export function qualified(
  m?: Pick<
    CommitteeMember,
    "isActive" | "appointedAt" | "qualificationReference"
  >
) {
  return (
    !!m?.isActive &&
    !!m.appointedAt &&
    (m.qualificationReference?.trim().length ?? 0) >= 10
  );
}

export const seniorProcedure = staffProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin") {
    const db = await dbOrFail();
    const [member] = await db
      .select()
      .from(committeeMembers)
      .where(
        and(
          eq(committeeMembers.userId, ctx.user.id),
          eq(committeeMembers.isActive, true)
        )
      )
      .limit(1);
    if (!qualified(member) || !member.isSenior) throw forbidden();
  }
  return next();
});

async function actorInTransaction(
  tx: Tx,
  userId: number,
  requireAppointment = false
) {
  const [actor] = await tx
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  if (
    !actor ||
    actor.loginMethod === "deleted" ||
    actor.loginMethod === "digital_reviewer" ||
    actor.openId.startsWith("digital-reviewer:")
  )
    throw forbidden();
  const admin = actor.role === "admin";
  if (!admin || requireAppointment) {
    const [member] = await tx
      .select()
      .from(committeeMembers)
      .where(
        and(
          eq(committeeMembers.userId, userId),
          eq(committeeMembers.isActive, true)
        )
      )
      .limit(1)
      .for("update");
    if (!qualified(member) || (!admin && !member.isSenior)) throw forbidden();
  }
  return { admin, owner: isPlatformOwner(actor) };
}

// Separate stable presentation numbers preserve every historical FK, audit ID and storage key.
// Serialize allocation even on clustered databases whose AUTO_INCREMENT reserves large ranges.
const ownerSubject = ENV.ownerOpenId;
export async function assignDirectoryNumbers(onlyUserId?: number) {
  const db = await dbOrFail();
  return db.transaction(async tx => {
    const [sequence] = await tx
      .select()
      .from(directorySequence)
      .where(eq(directorySequence.id, 1))
      .for("update");
    if (!sequence) throw new Error("Missing account numbering sequence");
    const rows = await tx
      .select({ id: users.id, openId: users.openId, role: users.role })
      .from(users)
      .leftJoin(directory, eq(directory.userId, users.id))
      .where(
        and(
          isNull(directory.userId),
          onlyUserId ? eq(users.id, onlyUserId) : undefined,
          sql`COALESCE(${users.loginMethod}, '') NOT IN ('deleted','digital_reviewer')`,
          sql`${users.openId} NOT LIKE 'digital-reviewer:%'`
        )
      )
      .orderBy(asc(users.createdAt), asc(users.id))
      .limit(300);
    if (!rows.length) return 0;
    let next = sequence.nextNumber;
    await tx.insert(directory).values(
      rows.map(row => ({
        userId: row.id,
        memberNumber:
          ownerSubject && row.openId === ownerSubject && row.role === "admin"
            ? 1
            : next++,
      }))
    );
    await tx
      .update(directorySequence)
      .set({ nextNumber: next })
      .where(eq(directorySequence.id, 1));
    return rows.length;
  });
}

export function normalizePhone(value: string) {
  const digits = value
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776))
    .replace(/[\s()-]/g, "")
    .replace(/^00/, "+");
  if (/^05\d{8}$/.test(digits)) return "+966" + digits.slice(1);
  return digits.replace(/^(?!\+)(?=\d)/, "+");
}

export const appointmentInput = z
  .object({
    // The exact address of a registered account is enough. A row in the
    // administrator's account list can use its number instead.
    email: typedEmail.optional(),
    userId: id.optional(),
    isSenior: z.boolean().default(false),
    expectedSeat: z
      .object({ id, isSenior: z.boolean() })
      .strict()
      .nullable()
      .optional(),
    qualificationReference: z.string().trim().min(10).max(2000).optional(),
    title: z.string().trim().max(128).optional(),
    specialization: z.string().trim().max(255).optional(),
    institution: z.string().trim().max(255).optional(),
  })
  .strict()
  .refine(input => !input.email !== !input.userId, {
    message: "Choose one account by email.",
    path: ["email"],
  });

export async function appoint(
  actorId: number,
  input: z.infer<typeof appointmentInput>
) {
  const db = await dbOrFail();
  return db.transaction(async tx => {
    const actor = await actorInTransaction(tx, actorId);
    // A senior reaches only the committee of their own seat, by exact address.
    const own = actor.admin ? null : await appointingSeat(tx, actorId);
    if (!actor.admin && (!own || !input.email)) throw forbidden();
    await assertCommitteeOpen(tx, own?.seat.institutionId);
    const found = input.email ? await accountByEmail(tx, input.email) : null;
    if (input.email && !found) throw refuse("notFound", "NOT_FOUND");
    const targetId = found?.user.id ?? input.userId!;
    const [target] = await tx
      .select()
      .from(users)
      .where(eq(users.id, targetId))
      .for("update");
    if (
      !target ||
      ["deleted", "digital_reviewer"].includes(target.loginMethod || "") ||
      target.openId.startsWith("digital-reviewer:")
    )
      throw forbidden();
    if (input.isSenior && !actor.admin) throw forbidden();
    if (target.role === "admin" && !actor.owner) throw forbidden();
    if (actorId === target.id && !actor.owner) throw forbidden();
    let [seat]: (CommitteeMember | undefined)[] = await tx
      .select()
      .from(committeeMembers)
      .where(
        and(
          eq(committeeMembers.userId, targetId),
          eq(committeeMembers.isActive, true)
        )
      )
      .limit(1)
      .for("update");
    if (!actor.admin && seat && qualified(seat))
      throw refuse(
        seat.institutionId === own!.seat.institutionId
          ? "seatedHere"
          : "seatedElsewhere"
      );
    if (seat && target.role === "admin" && seat.isSenior && !input.isSenior)
      throw forbidden();
    const { expectedSeat, email: _email, userId: _userId, ...appointment } = input;
    if (
      expectedSeat !== undefined &&
      (expectedSeat?.id !== seat?.id ||
        expectedSeat?.isSenior !== seat?.isSenior)
    )
      throw conflict();
    // A level change from the account list keeps the person's committee. A new
    // appointment by email never moves someone out of another committee.
    const institutionId = own
      ? own.seat.institutionId
      : expectedSeat && seat
        ? seat.institutionId
        : null;
    if (seat && qualified(seat) && seat.institutionId !== institutionId)
      throw refuse("seatedElsewhere");
    if (seat && qualified(seat) && seat.isSenior === input.isSenior)
      throw input.email ? refuse("seatedHere") : conflict();
    // Reducing someone's authority never waits for them to prove an address.
    const demotion = seat && qualified(seat) && seat.isSenior && !input.isSenior;
    if (!demotion && !(await emailVerified(tx, target.id)))
      throw refuse("unverified", "PRECONDITION_FAILED");
    // An old seat that never gave access does not carry its work across committees.
    if (seat && !qualified(seat) && seat.institutionId !== institutionId) {
      await retireSeats(tx, [seat.id]);
      seat = undefined;
    }
    const values = {
      ...appointment,
      userId: target.id,
      institutionId,
      ...(own?.institution ? { institution: own.institution.name } : {}),
      qualificationReference:
        input.qualificationReference ??
        appointmentReference(
          actor.admin ? "platform administrator" : "senior committee member",
          actorId
        ),
      isActive: true,
      appointedAt: new Date(),
      appointedByUserId: actorId,
    };
    // Never reactivate an old seat with its historical votes.
    if (seat)
      await tx
        .update(committeeMembers)
        .set(values)
        .where(eq(committeeMembers.id, seat.id));
    const seatId =
      seat?.id ??
      (await tx.insert(committeeMembers).values(values))[0].insertId;
    await tx.insert(auditLog).values({
      userId: actorId,
      actorRole: auditActorRole(actorId),
      action: input.isSenior
        ? "senior_appointed"
        : seat?.isSenior && qualified(seat)
          ? "senior_changed_to_committee"
          : "committee_member_added",
      details: `Account #${target.id}, appointment #${seatId}${institutionId ? `, institution #${institutionId}` : ""}`,
    });
    if (!actor.admin) await notifyAdministrators(tx, actorId, "committee_member_added");
    return { id: seatId };
  });
}

export const revokeAdministratorInput = z
  .object({ userId: id, memberNumber: id, confirm: z.string().max(32) })
  .strict()
  .refine(input => input.confirm === `REVOKE-${input.memberNumber}`, {
    message: "Confirmation must match the selected member number.",
  });

/** Remove legacy access without deleting the identity, its applications or prior votes. */
export async function revokeAdministrator(
  actorId: number,
  input: z.infer<typeof revokeAdministratorInput>
) {
  const db = await dbOrFail();
  return db.transaction(async tx => {
    const actor = await actorInTransaction(tx, actorId);
    if (!actor.owner || actorId === input.userId) throw forbidden();
    const [target] = await tx
      .select({
        role: users.role,
        openId: users.openId,
        loginMethod: users.loginMethod,
        memberNumber: directory.memberNumber,
      })
      .from(users)
      .innerJoin(directory, eq(directory.userId, users.id))
      .where(eq(users.id, input.userId))
      .for("update");
    if (
      !target ||
      target.role !== "admin" ||
      target.memberNumber !== input.memberNumber
    )
      throw conflict();
    if (
      isPlatformOwner(target) ||
      target.openId.startsWith("digital-reviewer:") ||
      ["deleted", "digital_reviewer"].includes(target.loginMethod ?? "")
    )
      throw forbidden();
    const seats = await tx
      .select({ id: committeeMembers.id })
      .from(committeeMembers)
      .where(eq(committeeMembers.userId, input.userId))
      .for("update");
    if (seats.length) {
      const ids = seats.map(seat => seat.id);
      await tx
        .update(committeeMembers)
        .set({ isActive: false })
        .where(
          and(
            inArray(committeeMembers.id, ids),
            eq(committeeMembers.isActive, true)
          )
        );
      await tx
        .update(reviewAssignments)
        .set({ status: "expired" })
        .where(
          and(
            inArray(reviewAssignments.committeeMemberId, ids),
            eq(reviewAssignments.status, "pending")
          )
        );
    }
    await tx
      .update(users)
      .set({ role: "user" })
      .where(eq(users.id, input.userId));
    await tx
      .insert(accountAuthState)
      .values({ userId: input.userId, version: 1 })
      .onDuplicateKeyUpdate({
        set: { version: sql`${accountAuthState.version} + 1` },
      });
    await tx.insert(auditLog).values({
      userId: actorId,
      actorRole: "admin",
      action: "administrator_revoked",
      details: `Account #${input.userId}, directory #${target.memberNumber}, appointments [${seats.map(seat => seat.id).join(", ")}]. Admin and committee access revoked and sessions invalidated.`,
    });
    return { success: true as const };
  });
}

export const revisionFields = {
  status: "resubmission_required",
  stage1Passed: false,
  stage2Passed: false,
  stage1AiScore: null,
  stage2AiScore: null,
  stage1AiFeedback: null,
  stage2AiFeedback: null,
  stage2AiFieldScores: null,
  proceedDespiteStage1: false,
  proceedDespiteStage2: false,
  proceedDespiteStage1Reason: null,
  proceedDespiteStage2Reason: null,
  certificateUrl: null,
} as const;

export async function permitRevision(actorId: number, applicationId: number) {
  const db = await dbOrFail();
  return db.transaction(async tx => {
    const [app] = await tx
      .select()
      .from(applications)
      .where(eq(applications.id, applicationId))
      .for("update");
    if (!app || app.applicantId === actorId) throw forbidden();
    if (app.status !== "rejected" || app.submissionCount >= 2) throw conflict();
    const [appeal] = await tx
      .select()
      .from(appeals)
      .where(
        and(
          eq(appeals.applicationId, applicationId),
          eq(appeals.submissionCount, app.submissionCount)
        )
      );
    if (appeal)
      throw new TRPCError({
        code: "CONFLICT",
        message: "Use the independent appeal process for this decision.",
      });
    await tx
      .update(applications)
      .set(revisionFields)
      .where(eq(applications.id, app.id));
    await tx.insert(auditLog).values({
      applicationId,
      userId: actorId,
      actorRole: "admin",
      action: "resubmission_allowed",
    });
    return { success: true };
  });
}

/** Never disclose an appeal to its signer, applicant or original voters.
 * Use the same live eligibility check for the queue and for deep links, even
 * when the previous voter has moved to another appointment. */
async function independentAppeals(userId: number, applicationId?: number) {
  const db = await dbOrFail();
  const appointment = db
    .select({ id: committeeMembers.id })
    .from(committeeMembers)
    .innerJoin(users, eq(users.id, committeeMembers.userId))
    .where(
      and(
        eq(committeeMembers.userId, userId),
        eq(committeeMembers.isActive, true),
        isNotNull(committeeMembers.appointedAt),
        sql`CHAR_LENGTH(TRIM(${committeeMembers.qualificationReference})) >= 10`,
        or(eq(users.role, "admin"), eq(committeeMembers.isSenior, true))
      )
    );
  const vote = db
    .select({ id: reviewAssignments.id })
    .from(reviewAssignments)
    .innerJoin(
      committeeMembers,
      eq(committeeMembers.id, reviewAssignments.committeeMemberId)
    )
    .where(
      and(
        eq(committeeMembers.userId, userId),
        eq(reviewAssignments.applicationId, appeals.applicationId),
        inArray(reviewAssignments.status, ["approved", "rejected"])
      )
    );
  return db
    .select(getTableColumns(appeals))
    .from(appeals)
    .innerJoin(applications, eq(applications.id, appeals.applicationId))
    .where(
      and(
        applicationId === undefined
          ? undefined
          : eq(appeals.applicationId, applicationId),
        eq(appeals.outcome, "pending"),
        ne(appeals.applicantId, userId),
        ne(appeals.originalSignerId, userId),
        eq(appeals.applicantId, applications.applicantId),
        eq(appeals.submissionCount, applications.submissionCount),
        eq(appeals.originalSignerId, applications.humanDecisionByUserId),
        eq(appeals.decisionAt, applications.humanDecisionAt),
        sql`BINARY ${appeals.originalReason} = COALESCE(${applications.rejectionReason}, '')`,
        inArray(applications.status, [...rejected]),
        isNotNull(applications.submittedAt),
        exists(appointment),
        notExists(vote)
      )
    )
    .orderBy(asc(appeals.id))
    .limit(applicationId === undefined ? 100 : 1);
}

export async function canReviewAppeal(userId: number, applicationId: number) {
  return (await independentAppeals(userId, applicationId)).length === 1;
}

/** A live appointment only grants access to a live assignment. Never preload
 * the full protocol, attachments or other applicant data into the dashboard. */
export async function assignedReviews(
  member: CommitteeMember,
  pendingOnly: boolean
) {
  const db = await dbOrFail();
  return db
    .select({
      ...getTableColumns(reviewAssignments),
      application: {
        researchTitle: applications.researchTitle,
        principalInvestigator: applications.principalInvestigator,
        piInstitution: applications.piInstitution,
        researchType: applications.researchType,
        stage1AiScore: applications.stage1AiScore,
        stage2AiScore: applications.stage2AiScore,
      },
    })
    .from(reviewAssignments)
    .innerJoin(
      applications,
      eq(applications.id, reviewAssignments.applicationId)
    )
    .where(
      and(
        availableWork(),
        eq(reviewAssignments.committeeMemberId, member.id),
        ne(applications.applicantId, member.userId),
        pendingOnly
          ? eq(reviewAssignments.status, "pending")
          : ne(reviewAssignments.status, "expired"),
        gt(reviewAssignments.expiresAt, new Date()),
        isNotNull(applications.submittedAt),
        inArray(applications.status, ["under_review", "pending_admin"])
      )
    )
    .orderBy(desc(reviewAssignments.assignedAt));
}

export const governanceRouter = router({
  profile: protectedProcedure.query(async ({ ctx }) => {
    const db = await dbOrFail();
    const read = () =>
      db.select().from(directory).where(eq(directory.userId, ctx.user.id));
    let [entry] = await read();
    if (!entry) {
      await assignDirectoryNumbers(ctx.user.id);
      [entry] = await read();
    }
    const [seat] = await db
      .select()
      .from(committeeMembers)
      .where(
        and(
          eq(committeeMembers.userId, ctx.user.id),
          eq(committeeMembers.isActive, true)
        )
      )
      .limit(1);
    const level =
      ctx.user.role === "admin"
        ? "admin"
        : qualified(seat)
          ? seat.isSenior
            ? "senior"
            : "committee"
          : "user";
    return {
      level,
      memberNumber: entry?.memberNumber,
      phone: entry?.phone,
      chairWorkspace: isPlatformOwner(ctx.user),
      appointed: qualified(seat),
      appointmentKey:
        qualified(seat) && (level === "admin" || level === "senior")
          ? [ctx.user.id, seat.id, seat.appointedAt!.getTime()].join("-")
          : null,
      issuanceEnabled: issuanceEnabled(),
    };
  }),
  setPhone: protectedProcedure
    .input(z.object({ phone: z.string().trim().max(36) }))
    .mutation(async ({ ctx, input }) => {
      const phone = input.phone ? normalizePhone(input.phone) : null;
      if (phone && !/^\+[1-9]\d{7,14}$/.test(phone))
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Use an international phone number.",
        });
      const db = await dbOrFail();
      await assignDirectoryNumbers(ctx.user.id);
      await db.transaction(async tx => {
        const [owner] = await tx
          .select()
          .from(users)
          .where(eq(users.id, ctx.user.id))
          .for("update");
        if (!owner || owner.loginMethod === "deleted") throw forbidden();
        await tx
          .update(directory)
          .set({ phone })
          .where(eq(directory.userId, ctx.user.id));
        await tx.insert(auditLog).values({
          userId: ctx.user.id,
          actorRole: auditActorRole(ctx.user.id),
          action: "directory_contact_changed",
        });
      });
      return { success: true };
    }),
  // POST keeps contact searches out of request URLs and browser history.
  // The directory covers every account, so only administrators can search it.
  search: adminProcedure
    .input(z.object({ query: z.string().trim().min(3).max(320) }))
    .mutation(async ({ ctx, input }) => {
      const db = await dbOrFail();
      const phone = normalizePhone(input.query);
      const q = input.query.toLowerCase();
      const matches = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          memberNumber: directory.memberNumber,
          seat: committeeMembers.id,
          isSenior: committeeMembers.isSenior,
          isQualified:
            sql<number>`CASE WHEN ${committeeMembers.appointedAt} IS NOT NULL
            AND CHAR_LENGTH(TRIM(COALESCE(${committeeMembers.qualificationReference}, ''))) >= 10
            THEN 1 ELSE 0 END`.mapWith(Number),
          role: users.role,
        })
        .from(users)
        .leftJoin(directory, eq(directory.userId, users.id))
        .leftJoin(
          committeeMembers,
          and(
            eq(committeeMembers.userId, users.id),
            eq(committeeMembers.isActive, true)
          )
        )
        .where(
          and(
            sql`COALESCE(${users.loginMethod}, '') NOT IN ('deleted','digital_reviewer')`,
            sql`${users.openId} NOT LIKE 'digital-reviewer:%'`,
            or(
              eq(users.role, "user"),
              isPlatformOwner(ctx.user)
                ? eq(users.id, ctx.user.id)
                : undefined
            ),
            or(
              sql`LOCATE(${q},LOWER(${users.name}))>0`,
              sql`LOCATE(${q},LOWER(${users.email}))>0`,
              /^\+\d{7,15}$/.test(phone)
                ? eq(directory.phone, phone)
                : undefined
            )
          )
        )
        .orderBy(users.id)
        .limit(20);
      await db.insert(auditLog).values({
        userId: ctx.user.id,
        actorRole: auditActorRole(ctx.user.id),
        action: "committee_directory_search",
      });
      return matches;
    }),
  cases: seniorProcedure.query(async ({ ctx }) => {
    const db = await dbOrFail();
    return db
      .select({
        id: applications.id,
        title: applications.researchTitle,
        category: applications.irbCategory,
        submittedAt: applications.submittedAt,
        round: applications.submissionCount,
      })
      .from(applications)
      .where(
        and(
          availableWork(ctx.user.id),
          ne(applications.applicantId, ctx.user.id),
          inArray(applications.status, ["pending_admin", "under_review"]),
          sql`${applications.submittedAt} IS NOT NULL`
        )
      )
      .orderBy(asc(applications.submittedAt))
      .limit(100);
  }),
  myAppeal: protectedProcedure
    .input(z.object({ applicationId: id }))
    .query(async ({ ctx, input }) => {
      const db = await dbOrFail();
      const [item] = await db
        .select({
          outcome: appeals.outcome,
          grounds: appeals.grounds,
          resolution: appeals.resolution,
          createdAt: appeals.createdAt,
        })
        .from(appeals)
        .innerJoin(
          applications,
          and(
            eq(appeals.applicationId, applications.id),
            eq(appeals.submissionCount, applications.submissionCount)
          )
        )
        .where(
          and(
            eq(appeals.applicantId, ctx.user.id),
            eq(appeals.applicationId, input.applicationId)
          )
        );
      return item ?? null;
    }),
  appeal: protectedProcedure
    .input(
      z.object({
        applicationId: id,
        round: id,
        grounds: z.string().trim().min(20).max(4000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await dbOrFail();
      return db.transaction(async tx => {
        const [app] = await tx
          .select()
          .from(applications)
          .where(eq(applications.id, input.applicationId))
          .for("update");
        if (!app || ctx.user.id !== app.applicantId) throw forbidden();
        if (
          !rejected.some(r => r === app.status) ||
          !app.submittedAt ||
          !app.humanDecisionAt ||
          !app.humanDecisionByUserId ||
          app.submissionCount !== input.round
        )
          throw conflict();
        const [prior] = await tx
          .select()
          .from(appeals)
          .where(
            and(
              eq(appeals.applicationId, app.id),
              eq(appeals.submissionCount, input.round)
            )
          )
          .for("update");
        if (prior) throw conflict();
        await tx.insert(appeals).values({
          applicationId: app.id,
          submissionCount: input.round,
          applicantId: ctx.user.id,
          grounds: input.grounds,
          originalSignerId: app.humanDecisionByUserId,
          decisionAt: app.humanDecisionAt,
          originalReason: app.rejectionReason ?? "",
        });
        await tx.insert(auditLog).values({
          applicationId: app.id,
          userId: ctx.user.id,
          actorRole: auditActorRole(ctx.user.id),
          action: "appeal_filed",
          details: `Round ${input.round}`,
        });
        return { success: true };
      });
    }),
  pending: seniorProcedure.query(({ ctx }) => independentAppeals(ctx.user.id)),
  resolve: seniorProcedure
    .input(
      z.object({
        appealId: id,
        applicationId: id,
        outcome: z.enum(["upheld", "reopened"]),
        resolution: z.string().trim().min(20).max(4000),
        independent: z.literal(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await dbOrFail();
      return db.transaction(async tx => {
        const [app] = await tx
          .select()
          .from(applications)
          .where(eq(applications.id, input.applicationId))
          .for("update");
        const [item] = await tx
          .select()
          .from(appeals)
          .where(eq(appeals.id, input.appealId))
          .for("update");
        if (
          !app ||
          !item ||
          app.id !== item.applicationId ||
          ctx.user.id === app.applicantId ||
          ctx.user.id === item.originalSignerId
        )
          throw forbidden();
        const actor = await actorInTransaction(tx, ctx.user.id, true);
        if (
          !app.submittedAt ||
          item.applicantId !== app.applicantId ||
          (app.rejectionReason ?? "") !== item.originalReason ||
          item.outcome !== "pending" ||
          app.submissionCount !== item.submissionCount ||
          !rejected.some(r => r === app.status) ||
          app.humanDecisionAt?.getTime() !== item.decisionAt.getTime() ||
          app.humanDecisionByUserId !== item.originalSignerId
        )
          throw conflict();
        const [vote] = await tx
          .select({ id: reviewAssignments.id })
          .from(reviewAssignments)
          .innerJoin(
            committeeMembers,
            eq(reviewAssignments.committeeMemberId, committeeMembers.id)
          )
          .where(
            and(
              eq(committeeMembers.userId, ctx.user.id),
              eq(reviewAssignments.applicationId, app.id),
              inArray(reviewAssignments.status, ["approved", "rejected"])
            )
          )
          .limit(1);
        if (vote) throw forbidden();
        await tx
          .update(appeals)
          .set({
            outcome: input.outcome,
            resolution: input.resolution,
            resolvedBy: ctx.user.id,
            resolvedAt: new Date(),
          })
          .where(eq(appeals.id, item.id));
        if (input.outcome === "reopened")
          await tx
            .update(applications)
            .set(revisionFields)
            .where(eq(applications.id, app.id));
        await tx.insert(auditLog).values({
          applicationId: app.id,
          userId: ctx.user.id,
          actorRole: auditActorRole(ctx.user.id),
          action: `appeal_${input.outcome}`,
          details: `Appeal #${item.id}. Independence declared.`,
        });
        if (!actor.admin) await notifyAdministrators(tx, ctx.user.id, `appeal_${input.outcome}`, app.id);
        await tx.insert(notifications).values({
          userId: app.applicantId,
          applicationId: app.id,
          type: "general",
          title: "Appeal reviewed | نتيجة التظلم",
          message:
            input.outcome === "upheld"
              ? "Decision upheld. Open your application for reasons. | تم تأييد القرار. راجع أسباب القرار في طلبك."
              : "Reopened for revision and fresh review. | أعيد فتح الطلب للتعديل والمراجعة من جديد.",
        });
        return { success: true };
      });
    }),
});
