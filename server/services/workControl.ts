import { directory } from "../../drizzle/governanceSchema";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import {
  applications,
  committeeMembers,
  notifications,
  researchAuthors,
  users,
  type Application,
} from "../../drizzle/schema";
import { institutions } from "../../drizzle/institutionSchema";
import { workClaims } from "../../drizzle/workSchema";
import type { DatabaseTransaction as Tx } from "../db";
import { sameCommittee } from "./tenant";

type Reader = Pick<Tx, "select">;

export const humanAccount = sql`COALESCE(${users.loginMethod}, '') NOT IN ('deleted','digital_reviewer') AND ${users.openId} NOT LIKE 'digital-reviewer:%'`;
export const eligibleSeat = and(
  eq(committeeMembers.isActive, true),
  sql`${committeeMembers.appointedAt} IS NOT NULL AND CHAR_LENGTH(TRIM(COALESCE(${committeeMembers.qualificationReference},''))) >= 10`
)!;

// Administrative holds affect the worklist, never the legal status or the
// applicant's original record. A claim cannot suppress a later submission.
export function availableWork(editorId?: number): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM committee_work cw
    WHERE cw.applicationId = ${applications.id} AND cw.round = ${applications.submissionCount}
    AND (cw.workState IN ('held','archived') ${editorId ? sql`OR (cw.userId <> ${editorId} AND cw.expiresAt > CURRENT_TIMESTAMP)` : sql``}))`;
}

export const changed = () =>
  new TRPCError({
    code: "CONFLICT",
    message: "This work item changed or was taken. Refresh the queue.",
  });
export const denied = () =>
  new TRPCError({
    code: "FORBIDDEN",
    message: "Independent committee access required.",
  });

// Call after locking the application. The parent lock also serializes claims
// on a newly submitted application with no committee_work row yet.
export async function currentWork(
  tx: Tx,
  app: Pick<Application, "id" | "submissionCount">
) {
  const [row] = await tx
    .select()
    .from(workClaims)
    .where(eq(workClaims.applicationId, app.id))
    .for("update");
  if (
    !row ||
    row.round !== app.submissionCount ||
    (row.state === "claimed" &&
      (!row.expiresAt || row.expiresAt.getTime() <= Date.now()))
  )
    return undefined;
  return row;
}
export async function assertActionable(
  tx: Tx,
  app: Application,
  editorId?: number
) {
  const row = await currentWork(tx, app);
  if (row && (row.state !== "claimed" || (editorId && row.userId !== editorId)))
    throw changed();
}

/** People on a study never hear about, judge or steer their own review. */
export async function studyPeople(tx: Reader, applicationIds: number[]) {
  const clean = (value: string | null) => value?.trim().toLowerCase() || null;
  const people = new Map<number, Set<string | number | null>>();
  if (applicationIds.length) {
    const rows = await tx
      .select({
        id: applications.id,
        applicantId: applications.applicantId,
        email: applications.piEmail,
      })
      .from(applications)
      .where(inArray(applications.id, applicationIds));
    for (const row of rows)
      people.set(row.id, new Set([row.applicantId, clean(row.email)]));
    const authors = await tx
      .select({
        id: researchAuthors.applicationId,
        email: researchAuthors.email,
      })
      .from(researchAuthors)
      .where(inArray(researchAuthors.applicationId, applicationIds));
    for (const row of authors) people.get(row.id)?.add(clean(row.email));
  }
  return (
    applicationId: number,
    user: { id: number; email: string | null }
  ) => {
    const listed = people.get(applicationId);
    const email = clean(user.email);
    return !!listed && (listed.has(user.id) || (!!email && listed.has(email)));
  };
}

/** A vote in the current round. Earlier rounds are marked expired. */
export const notVoted = (userId: number): SQL => sql`NOT EXISTS (
  SELECT 1 FROM review_assignments vote JOIN committee_members voter ON voter.id = vote.committeeMemberId
  WHERE vote.applicationId = ${applications.id} AND voter.userId = ${userId} AND vote.status IN ('approved','rejected'))`;

/** An institution that is not active gives its staff no work. */
export const committeeOpen: SQL = sql`(${applications.institutionId} IS NULL OR EXISTS (
  SELECT 1 FROM institutions home WHERE home.id = ${applications.institutionId} AND home.institutionStatus = 'active'))`;

/** Platform administrators oversee every committee. */
export function platformAdmins(tx: Reader) {
  return tx
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(humanAccount, eq(users.role, "admin")))
    .orderBy(users.id);
}

export async function notifyAdministrators(
  tx: Tx,
  actorId: number,
  action: string,
  applicationId?: number
) {
  const [actor] = await tx
    .select({ name: users.name, number: directory.memberNumber })
    .from(users)
    .leftJoin(directory, eq(directory.userId, users.id))
    .where(eq(users.id, actorId));
  const who =
    [actor?.name?.slice(0, 100), actor?.number ? "#" + actor.number : ""]
      .filter(Boolean)
      .join(" ") || "Committee member";
  const [home] = applicationId
    ? await tx
        .select({ name: institutions.name })
        .from(applications)
        .innerJoin(
          institutions,
          eq(institutions.id, applications.institutionId)
        )
        .where(eq(applications.id, applicationId))
    : [];
  const onStudy = await studyPeople(tx, applicationId ? [applicationId] : []);
  const recipients = (await platformAdmins(tx)).filter(
    admin =>
      admin.id !== actorId && !(applicationId && onStudy(applicationId, admin))
  );
  if (recipients.length)
    await tx.insert(notifications).values(
      recipients.map(({ id }) => ({
        userId: id,
        applicationId,
        type: "general" as const,
        title: "Committee action | إجراء في اللجنة",
        message: `${[who, action, applicationId && "#" + applicationId, home?.name].filter(Boolean).join(" · ")} · See privileged members for the audit trail. التفاصيل في سجل الأعضاء المخولين.`,
      }))
    );
}

/** Tell the application's own committee, and nobody else's. */
export async function notifyPool(
  tx: Tx,
  applicantId: number,
  applicationId: number,
  event: "submitted" | "expedited_approved" = "submitted"
) {
  const expedited = event === "expedited_approved";
  const onStudy = await studyPeople(tx, [applicationId]);
  const recipients = (
    await tx
      .selectDistinct({ id: users.id, email: users.email })
      .from(applications)
      .innerJoin(users, and(ne(users.id, applicantId), humanAccount))
      .leftJoin(
        committeeMembers,
        and(
          eq(committeeMembers.userId, users.id),
          eligibleSeat,
          sameCommittee
        )
      )
      .where(
        and(
          eq(applications.id, applicationId),
          or(
            expedited ? undefined : eq(users.role, "admin"),
            // TiDB refuses a subquery inside ON, so this check belongs in WHERE.
            and(sql`${committeeMembers.id} IS NOT NULL`, committeeOpen)
          )
        )
      )
  ).filter(user => !onStudy(applicationId, user));
  // A generic alert grants no application access. Every click rechecks eligibility.
  for (let i = 0; i < recipients.length; i += 250)
    await tx.insert(notifications).values(
      recipients.slice(i, i + 250).map(({ id }) => ({
        userId: id,
        applicationId,
        type: expedited ? ("general" as const) : ("review_assignment" as const),
        title: expedited
          ? "Expedited approval | موافقة بالمراجعة المعجّلة"
          : "New committee work | طلب جديد للجنة",
        message: expedited
          ? `#${applicationId} · The authorized signer recorded approval after expedited review. وثّق المفوض الموافقة بعد المراجعة المعجّلة.`
          : "Open the shared queue to see available work. افتح قائمة اللجنة المشتركة للاطلاع على المهام المتاحة.",
      }))
    );
}
