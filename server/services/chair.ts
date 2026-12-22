import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { chairAuthority, chairProfiles } from "../../drizzle/governanceSchema";
import { auditLog, committeeMembers, users } from "../../drizzle/schema";
import { ownerProcedure, router, isPlatformOwner } from "../_core/trpc";
import { auditActorRole, getDb } from "../db";
import {
  activeChair,
  chairRecord,
  currentTerm,
  removeChairProfile,
} from "./chairRules";

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db;
}
type Tx = Parameters<
  Parameters<Awaited<ReturnType<typeof database>>["transaction"]>[0]
>[0];

async function readChair(tx: Tx, id: number, write: boolean) {
  const userQuery = tx
    .select({
      role: users.role,
      openId: users.openId,
      login: users.loginMethod,
    })
    .from(users)
    .where(eq(users.id, id));
  const [actor] = await (write ? userQuery.for("update") : userQuery);
  if (
    !actor ||
    !isPlatformOwner(actor) ||
    ["deleted", "digital_reviewer"].includes(actor.login ?? "") ||
    actor.openId.startsWith("digital-reviewer:")
  )
    throw new TRPCError({ code: "FORBIDDEN" });
  const seats = tx
    .select()
    .from(committeeMembers)
    .where(
      and(eq(committeeMembers.userId, id), eq(committeeMembers.isActive, true))
    )
    .limit(2);
  const active = await (write ? seats.for("update") : seats);
  if (active.length > 1)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Reconcile the duplicate active committee appointments first.",
    });
  const query = tx
    .select()
    .from(chairAuthority)
    .where(eq(chairAuthority.userId, id))
    .orderBy(desc(chairAuthority.revision))
    .limit(1);
  const [latest] = await (write ? query.for("update") : query);
  const pointers = tx
    .select({ id: chairProfiles.profileId, authority: chairAuthority })
    .from(chairProfiles)
    .innerJoin(
      chairAuthority,
      and(
        eq(chairAuthority.userId, chairProfiles.userId),
        eq(chairAuthority.revision, chairProfiles.revision)
      )
    )
    .where(and(eq(chairProfiles.userId, id), isNull(chairProfiles.removedAt)))
    .orderBy(desc(chairProfiles.revision));
  const saved = await (write ? pointers.for("update") : pointers);
  // Existing installations have immutable revisions but no profile pointers.
  // A removed record leaves a tombstone so it can never become a default again.
  if (latest && !saved.length) {
    const prior = tx
      .select({ id: chairProfiles.profileId })
      .from(chairProfiles)
      .where(eq(chairProfiles.userId, id))
      .limit(1);
    const [any] = await (write ? prior.for("update") : prior);
    if (!any) {
      saved.push({ id: 1, authority: latest });
      if (write)
        await tx
          .insert(chairProfiles)
          .values({ userId: id, profileId: 1, revision: latest.revision });
    }
  }
  const profiles = saved.map(({ id, authority }) => {
    const { revision, seatId, userId, recordedAt, ...record } = authority;
    return { id, revision, record };
  });
  const profileId =
    profiles.find(p => p.revision === latest?.revision)?.id ?? null;
  return { seat: active[0], latest, profiles, profileId };
}

// The owner is designated for chair setup by the pinned account identity.
// No official seat is created until the real references are entered.
export const chairRouter = router({
  profile: ownerProcedure.query(async ({ ctx }) =>
    (await database()).transaction(async tx => {
      const { latest, seat, profiles, profileId } = await readChair(
        tx,
        ctx.user.id,
        false
      );
      return {
        revision: latest?.revision ?? 0,
        active: !!latest && profileId !== null && activeChair(latest, seat),
        record: profiles.find(p => p.id === profileId)?.record ?? null,
        profileId,
        profiles,
      };
    })
  ),
  remove: ownerProcedure
    .input(removeChairProfile)
    .mutation(async ({ ctx, input }) =>
      (await database()).transaction(async tx => {
        const userId = ctx.user.id;
        const { latest, profiles, profileId, seat } = await readChair(
          tx,
          userId,
          true
        );
        const target = profiles.find(p => p.id === input.profileId);
        if (
          !latest ||
          latest.revision !== input.revision ||
          !target ||
          target.revision !== input.profileRevision
        )
          throw new TRPCError({
            code: "CONFLICT",
            message: "The signing record changed. Refresh and try again.",
          });
        await tx
          .update(chairProfiles)
          .set({ removedAt: new Date() })
          .where(
            and(
              eq(chairProfiles.userId, userId),
              eq(chairProfiles.profileId, target.id),
              isNull(chairProfiles.removedAt)
            )
          );
        // Never switch authority implicitly or revoke an unrelated appointment.
        if (profileId === target.id && seat?.id === latest.seatId)
          await tx
            .update(committeeMembers)
            .set({ isActive: false })
            .where(
              and(
                eq(committeeMembers.userId, userId),
                eq(committeeMembers.id, latest.seatId)
              )
            );
        await tx.insert(auditLog).values({
          userId,
          actorRole: auditActorRole(userId),
          action: "chair_authority_removed",
          details: `Retired signing profile ${target.id}, revision ${target.revision}.`,
        });
        return { removed: true };
      })
    ),
  record: ownerProcedure.input(chairRecord).mutation(async ({ ctx, input }) =>
    (await database()).transaction(async tx => {
      const userId = ctx.user.id;
      const {
        seat,
        latest,
        profiles,
        profileId: activeId,
      } = await readChair(tx, userId, true);
      const {
        confirmed,
        revision: previous,
        profileId: selected,
        newProfile,
        ...record
      } = input;
      const revision = previous + 1;
      const create = !!newProfile || (!latest && !selected);
      const profileId = create ? revision : (selected ?? activeId);
      if (
        (latest?.revision ?? 0) !== previous ||
        !currentTerm(input) ||
        !profileId ||
        (!create && !profiles.some(p => p.id === profileId))
      )
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "The appointment changed. Reload and check the current dates and references.",
        });
      const values = {
        userId,
        isSenior: true,
        isActive: true,
        title: "Chair & authorized signatory",
        institution: input.issuingInstitution,
        appointedByUserId: userId,
        appointedAt: new Date(),
        qualificationReference: input.qualificationReference,
      };
      if (seat)
        await tx
          .update(committeeMembers)
          .set(values)
          .where(eq(committeeMembers.id, seat.id));
      const seatId =
        seat?.id ??
        (await tx.insert(committeeMembers).values(values))[0].insertId;
      await tx
        .insert(chairAuthority)
        .values({ ...record, userId, seatId, revision });
      if (create) {
        await tx.insert(chairProfiles).values({ userId, profileId, revision });
      } else {
        await tx
          .update(chairProfiles)
          .set({ revision })
          .where(
            and(
              eq(chairProfiles.userId, userId),
              eq(chairProfiles.profileId, profileId),
              isNull(chairProfiles.removedAt)
            )
          );
      }
      await tx.insert(auditLog).values({
        userId,
        actorRole: auditActorRole(userId),
        action: "chair_authority_recorded",
        details: `Appointment #${seatId}, chair authorization revision ${revision} recorded by the signatory.`,
      });
      return { revision };
    })
  ),
});
