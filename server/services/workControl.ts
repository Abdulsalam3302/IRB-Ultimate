import { directory } from "../../drizzle/governanceSchema";
import { TRPCError } from "@trpc/server";
import { and, eq, ne, or, sql, type SQL } from "drizzle-orm";
import {
  applications,
  committeeMembers,
  notifications,
  users,
  type Application,
} from "../../drizzle/schema";
import { workClaims } from "../../drizzle/workSchema";
import type { DatabaseTransaction as Tx } from "../db";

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

export async function notifyAdministrators(
  tx: Tx,
  seniorId: number,
  action: string,
  applicationId?: number
) {
  const [actor] = await tx
    .select({ name: users.name, number: directory.memberNumber })
    .from(users)
    .leftJoin(directory, eq(directory.userId, users.id))
    .where(eq(users.id, seniorId));
  const who =
    [actor?.name?.slice(0, 100), actor?.number ? "#" + actor.number : ""]
      .filter(Boolean)
      .join(" ") || "Senior member";
  const recipients = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(humanAccount, eq(users.role, "admin"), ne(users.id, seniorId)));
  if (recipients.length)
    await tx.insert(notifications).values(
      recipients.map(({ id }) => ({
        userId: id,
        applicationId,
        type: "general" as const,
        title: "Senior committee action | إجراء عضو لجنة أول",
        message: `${who} · ${action}${applicationId ? " · #" + applicationId : ""} · See privileged members for the audit trail. التفاصيل في سجل الأعضاء المخولين.`,
      }))
    );
}

export async function notifyPool(
  tx: Tx,
  applicantId: number,
  applicationId: number,
  event: "submitted" | "expedited_approved" = "submitted"
) {
  const expedited = event === "expedited_approved";
  const recipients = await tx
    .selectDistinct({ id: users.id })
    .from(users)
    .leftJoin(
      committeeMembers,
      and(eq(committeeMembers.userId, users.id), eligibleSeat)
    )
    .where(
      and(
        ne(users.id, applicantId),
        humanAccount,
        or(
          expedited ? undefined : eq(users.role, "admin"),
          sql`${committeeMembers.id} IS NOT NULL`
        )
      )
    );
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
