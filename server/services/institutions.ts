import { TRPCError } from "@trpc/server";
import { and, asc, count, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { applications, auditLog, committeeMembers, notifications, reviewAssignments, users, type User } from "../../drizzle/schema";
import { institutions, type Institution } from "../../drizzle/institutionSchema";
import { institutionTypes, normalizedInstitutionName, type InstitutionType } from "../../shared/institutions";
import { auditActorRole, getDb, type DatabaseTransaction as Tx } from "../db";
import { clientIpKey } from "../_core/security";
import { adminProcedure, isPlatformOwner, protectedProcedure, publicProcedure, router, staffProcedure } from "../_core/trpc";
import { sendAccountMails, type AccountMail } from "../email/accountMail";
import { accountByEmail, emailVerified, limit, refuse, typedEmail } from "./emailVerification";
import { retryWriteConflict } from "./retryWriteConflict";
import { denied, eligibleSeat, humanAccount, notifyAdministrators } from "./workControl";

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return db;
}
const id = z.number().int().positive();
const line = (max: number) => z.string().trim().max(max)
  .refine(text => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text), "Use one line of text.");
const optional = (max: number) => line(max).optional().transform(text => text || undefined);
/** Names appear in public menus and on certificates, so links are not accepted. */
const properName = (max: number) => line(max).refine(text => /\p{L}{2}/u.test(text) && !/www\.|\/\/|@/i.test(text), "Enter a name.");

export const registrationInput = z.object({
  name: properName(200),
  nameAr: properName(200).optional().or(z.literal("").transform(() => undefined)),
  kind: z.enum(Object.keys(institutionTypes) as [InstitutionType, ...InstitutionType[]]),
  city: properName(120),
  committeeName: properName(200),
  ncbeReference: optional(200),
  contactRole: properName(140),
  contactEmail: typedEmail.pipe(z.string().max(254)),
  contactPhone: optional(36).refine(text => !text || /^[+\d٠-٩][\d٠-٩ ()-]{5,}$/.test(text), "Enter a phone number."),
}).strict();

export const committeeTitle = (home: Pick<Institution, "name" | "committeeName">) => home.committeeName || home.name;
/** Filled in for the person, so nobody has to type paperwork. */
export const appointmentReference = (actor: string, actorId: number, at = new Date()) =>
  `Appointed by ${actor}, account #${actorId}, on ${at.toISOString().slice(0, 10)}`;

/** The seat that lets a non-administrator add people: senior, valid, and on an active committee. */
export async function appointingSeat(tx: Pick<Tx, "select">, userId: number) {
  const [row] = await tx.select({ seat: committeeMembers, institution: institutions }).from(committeeMembers)
    .leftJoin(institutions, eq(institutions.id, committeeMembers.institutionId))
    .where(and(eq(committeeMembers.userId, userId), eligibleSeat, eq(committeeMembers.isSenior, true)))
    .orderBy(desc(committeeMembers.id)).limit(1);
  if (!row || (row.seat.institutionId !== null && row.institution?.status !== "active")) return null;
  return row;
}

/** One account holds one seat, always on the given institution. Older rows that never gave any access are retired. */
export async function createSeat(tx: Tx, input: {
  target: Pick<User, "id">; institution: Pick<Institution, "id" | "name">; isSenior: boolean; reference: string; actorId: number;
}): Promise<{ id: number } | { conflict: "seatedHere" | "seatedElsewhere" }> {
  const active = await tx.select().from(committeeMembers)
    .where(and(eq(committeeMembers.userId, input.target.id), eq(committeeMembers.isActive, true))).for("update");
  const valid = active.find(seat => seat.appointedAt && (seat.qualificationReference?.trim().length ?? 0) >= 10);
  if (valid) return { conflict: valid.institutionId === input.institution.id ? "seatedHere" : "seatedElsewhere" };
  if (active.length) await retireSeats(tx, active.map(seat => seat.id));
  const [created] = await tx.insert(committeeMembers).values({
    userId: input.target.id, institutionId: input.institution.id, institution: input.institution.name,
    isSenior: input.isSenior, isActive: true, qualificationReference: input.reference,
    appointedAt: new Date(), appointedByUserId: input.actorId,
  });
  return { id: created.insertId };
}
export async function retireSeats(tx: Tx, ids: number[]) {
  await tx.update(committeeMembers).set({ isActive: false }).where(inArray(committeeMembers.id, ids));
  await tx.update(reviewAssignments).set({ status: "expired" })
    .where(and(inArray(reviewAssignments.committeeMemberId, ids), eq(reviewAssignments.status, "pending")));
}

const tell = (tx: Tx, userId: number, title: string, message: string) =>
  tx.insert(notifications).values({ userId, type: "general", title: title.slice(0, 255), message });

async function administrators(tx: Pick<Tx, "select">) {
  return tx.select({ id: users.id }).from(users).where(and(humanAccount, eq(users.role, "admin"))).orderBy(asc(users.id)).limit(10);
}

export async function registerInstitution(userId: number, input: z.output<typeof registrationInput>) {
  const db = await database();
  const result = await db.transaction(async tx => {
    // The account lock makes "one waiting request" hold for a double tap too.
    const [account] = await tx.select().from(users).where(and(eq(users.id, userId), humanAccount)).for("update");
    if (!account) throw denied();
    const [waiting] = await tx.select({ id: institutions.id }).from(institutions)
      .where(and(eq(institutions.requestedByUserId, userId), eq(institutions.status, "pending"))).limit(1);
    if (waiting) throw refuse("pendingExists");
    const [created] = await tx.insert(institutions).values({ ...input, requestedByUserId: userId });
    await tx.insert(auditLog).values({ userId, actorRole: auditActorRole(userId), action: "institution_requested",
      details: `Institution #${created.insertId}` });
    const admins = await administrators(tx);
    if (admins.length) await tx.insert(notifications).values(admins.map(admin => ({
      userId: admin.id, type: "general" as const, title: "New institution request | طلب جهة جديدة",
      message: `${input.name}. Open Institutions in the admin screen to activate it. افتح قسم الجهات في لوحة الإدارة لتفعيلها.`,
    })));
    return { id: created.insertId, admins };
  });
  await sendAccountMails(result.admins.map(admin => ({
    userId: admin.id, kind: "institution_update", eventId: `institution-request:${result.id}`,
    subject: ["New institution request", "طلب جهة جديدة"],
    body: [`${input.name} asked to run its committee on the platform. Check the request, then activate or decline it.`,
      `طلبت ${input.nameAr || input.name} تشغيل لجنتها على المنصة. راجع الطلب ثم فعّله أو ارفضه.`],
    path: "/admin", link: ["Open the request", "فتح الطلب"],
  })));
  return { id: result.id, status: "pending" as const };
}

export const decisionInput = z.object({
  id, action: z.enum(["activate", "reject", "suspend", "reactivate"]),
  note: z.string().trim().max(1000).optional(),
}).strict();
const steps = {
  activate: { from: ["pending", "rejected"], to: "active" },
  reject: { from: ["pending"], to: "rejected" },
  suspend: { from: ["active"], to: "suspended" },
  reactivate: { from: ["suspended"], to: "active" },
} as const;

export async function decideInstitution(actorId: number, input: z.infer<typeof decisionInput>) {
  const db = await database();
  const step = steps[input.action];
  const note = input.note || undefined;
  const result = await retryWriteConflict(() => db.transaction(async tx => {
    // Same order everywhere: people, then institution, then seats.
    const [known] = await tx.select({ requester: institutions.requestedByUserId }).from(institutions).where(eq(institutions.id, input.id));
    if (!known) throw new TRPCError({ code: "NOT_FOUND" });
    const people = await tx.select().from(users).where(inArray(users.id, [actorId, known.requester])).orderBy(users.id).for("update");
    const actor = people.find(person => person.id === actorId);
    if (!actor || actor.role !== "admin" || actor.loginMethod === "deleted") throw denied();
    const [home] = await tx.select().from(institutions).where(eq(institutions.id, input.id)).for("update");
    if (!home || !(step.from as readonly string[]).includes(home.status)) throw refuse("changed");
    const requester = people.find(person => person.id === home.requestedByUserId && person.loginMethod !== "deleted");
    if (input.action === "activate") {
      if (!requester || requester.loginMethod === "digital_reviewer" || requester.openId.startsWith("digital-reviewer:")) throw refuse("requesterClosed");
      if (requester.role === "admin" && !isPlatformOwner(actor)) throw refuse("adminRequester", "FORBIDDEN");
      if (!await emailVerified(tx, requester.id)) throw refuse("requesterUnverified", "PRECONDITION_FAILED");
      const seat = await createSeat(tx, { target: requester, institution: home, isSenior: true, actorId,
        reference: appointmentReference("platform administrator", actorId) });
      if ("conflict" in seat) throw refuse("requesterSeated");
    }
    await tx.update(institutions).set({ status: step.to, decidedByUserId: actorId, decidedAt: new Date(), decisionNote: note ?? null })
      .where(eq(institutions.id, home.id));
    await tx.insert(auditLog).values({ userId: actorId, actorRole: "admin", action: `institution_${step.to === "active" && input.action === "reactivate" ? "reactivated" : { active: "activated", rejected: "rejected", suspended: "suspended" }[step.to]}`,
      details: JSON.stringify({ institutionId: home.id, requesterId: home.requestedByUserId, note }) });
    const text = outcome(input.action, home, note);
    // Everyone who can act for the committee hears about a pause, not just the first requester.
    const seniors = input.action === "suspend" || input.action === "reactivate"
      ? await tx.selectDistinct({ id: committeeMembers.userId }).from(committeeMembers)
        .innerJoin(users, and(eq(users.id, committeeMembers.userId), humanAccount))
        .where(and(eq(committeeMembers.institutionId, home.id), eligibleSeat, eq(committeeMembers.isSenior, true))) : [];
    const recipients = [...new Set([...(requester ? [requester.id] : []), ...seniors.map(row => row.id)])];
    for (const userId of recipients) await tell(tx, userId, `${text.subject[0]} | ${text.subject[1]}`, `${text.body[0]} ${text.body[1]}`);
    return { status: step.to, text, recipients, at: Date.now() };
  }));
  await sendAccountMails(result.recipients.map(userId => ({ ...result.text, userId, kind: "institution_update",
    eventId: `institution:${input.id}:${input.action}:${result.at}` })));
  return { status: result.status };
}

function outcome(action: z.infer<typeof decisionInput>["action"], home: Institution, note?: string): Pick<AccountMail, "subject" | "body" | "path" | "link"> {
  const ar = home.nameAr || home.name;
  const reason: [string, string] = note ? [` Note: ${note}`, ` ملاحظة: ${note}`] : ["", ""];
  const open = { path: "/institution" as const, link: ["Open your institution", "فتح صفحة الجهة"] as const };
  switch (action) {
    case "activate": return { ...open, subject: ["Your institution is active", "تم تفعيل جهتك"],
      body: [`${home.name} is active and you are its senior member. Add your colleagues and share the application link.${reason[0]}`,
        `تم تفعيل ${ar} وأصبحت العضو الأول في لجنتها. أضف زملاءك وشارك رابط التقديم.${reason[1]}`] };
    case "reactivate": return { ...open, subject: ["Your institution is active again", "أُعيد تفعيل جهتك"],
      body: [`${home.name} can receive and decide applications again.${reason[0]}`, `يمكن لـ ${ar} استقبال الطلبات والبت فيها من جديد.${reason[1]}`] };
    case "suspend": return { ...open, subject: ["Your institution is suspended", "تم إيقاف جهتك"],
      body: [`${home.name} cannot receive or decide applications for now. Contact support for help.${reason[0]}`,
        `لا يمكن لـ ${ar} استقبال الطلبات أو البت فيها حالياً. تواصل مع الدعم للمساعدة.${reason[1]}`] };
    default: return { path: "/institutions", link: ["Open your request", "فتح طلبك"], subject: ["Your institution request was not accepted", "لم يُقبل طلب جهتك"],
      body: [`The request for ${home.name} was not accepted. You can send a new one.${reason[0]}`, `لم يُقبل طلب ${ar}. يمكنك إرسال طلب جديد.${reason[1]}`] };
  }
}

export async function listInstitutions(status?: Institution["status"]) {
  const db = await database();
  const rows = await db.select({
    institution: institutions, requesterName: users.name, requesterEmail: users.email, requesterMethod: users.loginMethod,
  }).from(institutions).leftJoin(users, eq(users.id, institutions.requestedByUserId))
    .where(status ? eq(institutions.status, status) : undefined)
    .orderBy(sql`${institutions.status} = 'pending' DESC`, desc(institutions.id)).limit(500);
  if (!rows.length) return [];
  const ids = rows.map(row => row.institution.id);
  const [names, seats, open, requesterSeats] = await Promise.all([
    db.select({ id: institutions.id, name: institutions.name, nameAr: institutions.nameAr, status: institutions.status })
      .from(institutions).where(ne(institutions.status, "rejected")),
    db.select({ id: committeeMembers.institutionId, total: count(), senior: sql<number>`SUM(${committeeMembers.isSenior})`.mapWith(Number) })
      .from(committeeMembers).innerJoin(users, and(eq(users.id, committeeMembers.userId), humanAccount))
      .where(and(inArray(committeeMembers.institutionId, ids), eligibleSeat)).groupBy(committeeMembers.institutionId),
    db.select({ id: applications.institutionId, total: count() }).from(applications)
      .where(and(inArray(applications.institutionId, ids), isNotNull(applications.submittedAt),
        inArray(applications.status, ["under_review", "pending_admin"]))).groupBy(applications.institutionId),
    db.select({ userId: committeeMembers.userId, institutionId: committeeMembers.institutionId }).from(committeeMembers)
      .where(and(inArray(committeeMembers.userId, rows.map(row => row.institution.requestedByUserId)), eligibleSeat)),
  ]);
  const keys = names.map(row => ({ ...row, keys: [row.name, row.nameAr].map(normalizedInstitutionName).filter(Boolean) }));
  return Promise.all(rows.map(async ({ institution, requesterName, requesterEmail, requesterMethod }) => {
    const own = [institution.name, institution.nameAr].map(normalizedInstitutionName).filter(Boolean);
    return {
      ...institution,
      requester: { name: requesterName, email: requesterEmail, closed: !requesterEmail || requesterMethod === "deleted",
        verified: await emailVerified(db, institution.requestedByUserId),
        onAnotherCommittee: requesterSeats.some(seat => seat.userId === institution.requestedByUserId && seat.institutionId !== institution.id) },
      duplicates: keys.filter(row => row.id !== institution.id && row.keys.some(key => own.includes(key)))
        .map(({ id, name, status }) => ({ id, name, status })),
      members: seats.find(row => row.id === institution.id)?.total ?? 0,
      seniors: seats.find(row => row.id === institution.id)?.senior ?? 0,
      openApplications: open.find(row => row.id === institution.id)?.total ?? 0,
    };
  }));
}

export const memberInput = z.object({ email: typedEmail, isSenior: z.boolean().default(false) }).strict();
/** Add one person by exact email. The committee always comes from the acting seat. */
export async function addInstitutionMember(actorId: number, input: z.infer<typeof memberInput>) {
  const db = await database();
  const result = await retryWriteConflict(() => db.transaction(async tx => {
    const found = await accountByEmail(tx, input.email);
    const people = await tx.select().from(users).where(inArray(users.id, [actorId, ...(found ? [found.user.id] : [])])).orderBy(users.id).for("update");
    const { home } = await lockedSenior(tx, actorId);
    if (!found) throw refuse("notFound", "NOT_FOUND");
    const target = people.find(person => person.id === found.user.id)!;
    if (target.role === "admin") throw refuse("administrator", "FORBIDDEN");
    if (!await emailVerified(tx, target.id)) throw refuse("unverified", "PRECONDITION_FAILED");
    const seat = await createSeat(tx, { target, institution: home, isSenior: input.isSenior, actorId,
      reference: appointmentReference(`senior member of ${home.name}`, actorId) });
    if ("conflict" in seat) throw refuse(seat.conflict);
    await tx.insert(auditLog).values({ userId: actorId, actorRole: auditActorRole(actorId),
      action: input.isSenior ? "senior_appointed" : "committee_member_added",
      details: `Account #${target.id}, appointment #${seat.id}, institution #${home.id}` });
    await notifyAdministrators(tx, actorId, input.isSenior ? "senior_appointed" : "committee_member_added");
    const mail = {
      subject: ["You joined a review committee", "انضممت إلى لجنة مراجعة"],
      body: [`You are now a ${input.isSenior ? "senior member" : "member"} of ${committeeTitle(home)}. Applications sent to it appear in your review list.`,
        `أصبحت ${input.isSenior ? "عضواً أول" : "عضواً"} في ${committeeTitle(home)}. تظهر الطلبات المرسلة إليها في قائمة المراجعة لديك.`],
      path: "/reviews", link: ["Open your review list", "فتح قائمة المراجعة"],
    } as const;
    await tell(tx, target.id, mail.subject.join(" | "), mail.body.join(" "));
    return { id: seat.id, mail: { ...mail, userId: target.id, kind: "committee_update" as const, eventId: `seat:${seat.id}` } };
  }));
  await sendAccountMails([result.mail]);
  return { id: result.id };
}

/** Recheck the acting senior and the institution inside the write. */
async function lockedSenior(tx: Tx, actorId: number) {
  const row = await appointingSeat(tx, actorId);
  if (!row?.institution) throw refuse("notSenior", "FORBIDDEN");
  // A suspension waits for, or stops, this change.
  const [home] = await tx.select().from(institutions).where(eq(institutions.id, row.institution.id)).for("update");
  const [seat] = await tx.select().from(committeeMembers)
    .where(and(eq(committeeMembers.id, row.seat.id), eligibleSeat, eq(committeeMembers.isSenior, true))).for("update");
  if (!seat || home?.status !== "active") throw refuse("notSenior", "FORBIDDEN");
  return { home, seat };
}

export async function removeInstitutionMember(actorId: number, memberId: number) {
  const db = await database();
  return retryWriteConflict(() => db.transaction(async tx => {
    const [known] = await tx.select({ userId: committeeMembers.userId }).from(committeeMembers).where(eq(committeeMembers.id, memberId));
    await tx.select({ id: users.id }).from(users).where(inArray(users.id, [actorId, ...(known ? [known.userId] : [])])).orderBy(users.id).for("update");
    const { home } = await lockedSenior(tx, actorId);
    const [seat] = await tx.select().from(committeeMembers).where(and(eq(committeeMembers.id, memberId),
      eq(committeeMembers.institutionId, home.id), eq(committeeMembers.isActive, true))).for("update");
    // The same answer for another committee's seat and one that does not exist.
    if (!seat) throw new TRPCError({ code: "NOT_FOUND" });
    if (seat.userId === actorId) throw refuse("self", "FORBIDDEN");
    await retireSeats(tx, [seat.id]);
    await tx.insert(auditLog).values({ userId: actorId, actorRole: auditActorRole(actorId), action: "committee_member_removed",
      details: `Account #${seat.userId}, appointment #${seat.id} deactivated, institution #${home.id}` });
    await notifyAdministrators(tx, actorId, "committee_member_removed");
    await tell(tx, seat.userId, "Committee access ended | انتهت عضويتك في اللجنة",
      `You are no longer a member of ${committeeTitle(home)}. Your own applications are not affected. لم تعد عضواً في ${committeeTitle(home)}. لا تتأثر طلباتك.`);
    return { success: true as const };
  }));
}

/** The applicant's choice must be open for applications at this moment. */
export async function assertCommitteeOpen(tx: Pick<Tx, "select">, institutionId: number | null | undefined) {
  if (!institutionId) return;
  const [home] = await tx.select({ status: institutions.status }).from(institutions).where(eq(institutions.id, institutionId)).for("update");
  if (home?.status !== "active") throw refuse("committeeInactive", "PRECONDITION_FAILED");
}

export const institutionRouter = router({
  /** Public: the active committees an applicant can choose. Names only. */
  options: publicProcedure.query(async () => {
    const db = await database();
    return db.select({ id: institutions.id, name: institutions.name, nameAr: institutions.nameAr, committeeName: institutions.committeeName })
      .from(institutions).where(eq(institutions.status, "active")).orderBy(asc(institutions.name), asc(institutions.id));
  }),

  register: protectedProcedure.input(registrationInput).mutation(async ({ ctx, input }) => {
    await limit("institution-user", ctx.user.id, 5);
    await limit("institution-ip", clientIpKey(ctx.req), 10);
    await limit("institution-global", "all", 120);
    return registerInstitution(ctx.user.id, input);
  }),

  /** What this account asked for and where it serves. No staff data. */
  mine: protectedProcedure.query(async ({ ctx }) => {
    const db = await database();
    const [requests, [seat], verified] = await Promise.all([
      db.select({ id: institutions.id, name: institutions.name, nameAr: institutions.nameAr, committeeName: institutions.committeeName,
        status: institutions.status, note: institutions.decisionNote, createdAt: institutions.createdAt })
        .from(institutions).where(eq(institutions.requestedByUserId, ctx.user.id)).orderBy(desc(institutions.id)).limit(20),
      db.select({ institutionId: institutions.id, name: institutions.name, nameAr: institutions.nameAr, committeeName: institutions.committeeName,
        status: institutions.status, isSenior: committeeMembers.isSenior }).from(committeeMembers)
        .innerJoin(institutions, eq(institutions.id, committeeMembers.institutionId))
        .where(and(eq(committeeMembers.userId, ctx.user.id), eligibleSeat)).orderBy(desc(committeeMembers.id)).limit(1),
      emailVerified(db, ctx.user.id),
    ]);
    return { requests, seat: seat ?? null, email: ctx.user.email, emailVerified: verified };
  }),

  adminList: adminProcedure.input(z.object({ status: z.enum(["pending", "active", "suspended", "rejected"]).optional() }).strict().optional())
    .query(({ input }) => listInstitutions(input?.status)),
  decide: adminProcedure.input(decisionInput).mutation(({ ctx, input }) => decideInstitution(ctx.user.id, input)),

  members: staffProcedure.query(async ({ ctx }) => {
    const db = await database();
    const row = await appointingSeat(db, ctx.user.id);
    if (!row?.institution) throw refuse("notSenior", "FORBIDDEN");
    const { id, name, nameAr, committeeName } = row.institution;
    const members = await db.select({ id: committeeMembers.id, name: users.name, email: users.email, isSenior: committeeMembers.isSenior,
      appointedAt: committeeMembers.appointedAt, userId: committeeMembers.userId }).from(committeeMembers)
      .innerJoin(users, and(eq(users.id, committeeMembers.userId), humanAccount))
      .where(and(eq(committeeMembers.institutionId, id), eligibleSeat)).orderBy(desc(committeeMembers.isSenior), asc(committeeMembers.id));
    return { institution: { id, name, nameAr, committeeName },
      members: members.map(({ userId, ...member }) => ({ ...member, isMe: userId === ctx.user.id })) };
  }),
  addMember: staffProcedure.input(memberInput).mutation(async ({ ctx, input }) => {
    await limit("institution-members", ctx.user.id, 60);
    return addInstitutionMember(ctx.user.id, input);
  }),
  removeMember: staffProcedure.input(z.object({ memberId: id }).strict())
    .mutation(({ ctx, input }) => removeInstitutionMember(ctx.user.id, input.memberId)),
});
