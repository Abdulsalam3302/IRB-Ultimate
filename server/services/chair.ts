import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { chairAuthority } from "../../drizzle/governanceSchema";
import { auditLog, committeeMembers, users } from "../../drizzle/schema";
import { ownerProcedure, router, isPlatformOwner } from "../_core/trpc";
import { auditActorRole, getDb } from "../db";
import { activeChair, chairRecord, currentTerm } from "./chairRules";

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
  return { seat: active[0], latest };
}

// The owner is designated for chair setup by the pinned account identity.
// No official seat is created until the real references are entered.
export const chairRouter = router({
  profile: ownerProcedure.query(async ({ ctx }) =>
    (await database()).transaction(async tx => {
      const { latest, seat } = await readChair(tx, ctx.user.id, false);
      if (!latest) return { revision: 0, active: false, record: null };
      const { revision, userId, seatId, recordedAt, ...record } = latest;
      return { revision, active: activeChair(latest, seat), record };
    })
  ),
  record: ownerProcedure.input(chairRecord).mutation(async ({ ctx, input }) =>
    (await database()).transaction(async tx => {
      const userId = ctx.user.id;
      const { seat, latest } = await readChair(tx, userId, true);
      if ((latest?.revision ?? 0) !== input.revision || !currentTerm(input))
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "The appointment changed. Reload and check the current dates and references.",
        });
      const { confirmed, revision: previous, ...record } = input;
      const revision = previous + 1;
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
      await tx
        .insert(auditLog)
        .values({
          userId,
          actorRole: auditActorRole(userId),
          action: "chair_authority_recorded",
          details: `Appointment #${seatId}, chair authorization revision ${revision} recorded by the signatory.`,
        });
      return { revision };
    })
  ),
});
