import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, lt, or } from "drizzle-orm";
import { z } from "zod";
import { verificationNumber } from "@shared/verification";
import { applications } from "../../drizzle/schema";
import { ownerProcedure, router } from "../_core/trpc";
import { getDb, reportedDecisions } from "../db";

const pageSize = 20;
const filter = z
  .object({
    number: z
      .string()
      .max(128)
      .transform((raw, ctx) => {
        const number = verificationNumber(raw);
        if (number) return number;
        ctx.addIssue({ code: "custom", message: "Invalid IRB number" });
        return z.NEVER;
      })
      .optional(),
    before: z
      .object({ approvedAt: z.date(), id: z.number().int().positive() })
      .optional(),
  })
  .strict();

export const certificateRegisterRouter = router({
  list: ownerProcedure.input(filter).query(async ({ input }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });

    // Use the same signed-record criteria as the decision totals. Never
    // fetch private file paths, applicant details or authority references.
    const { id, approvedAt, retractedAt, status, irbNumber } = applications;
    const { number, before } = input;
    const rows = await db
      .select({ id, approvedAt, retractedAt, status, irbNumber })
      .from(applications)
      .where(
        and(
          gt(id, 0),
          gt(applications.applicantId, 0),
          or(reportedDecisions.approved, reportedDecisions.retracted),
          number ? eq(irbNumber, number) : undefined,
          before
            ? or(
                lt(approvedAt, before.approvedAt),
                and(eq(approvedAt, before.approvedAt), lt(id, before.id))
              )
            : undefined
        )
      )
      .orderBy(desc(approvedAt), desc(id))
      .limit(pageSize + 1);

    const entries = rows.slice(0, pageSize).map(row => {
      const value = verificationNumber(row.irbNumber ?? "");
      if (
        !value ||
        !row.approvedAt ||
        !Number.isFinite(row.approvedAt.getTime()) ||
        (row.status !== "approved" && row.status !== "retracted") ||
        (row.status === "retracted") !== Boolean(row.retractedAt)
      ) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      }
      return {
        id: row.id,
        number: value,
        status: row.status,
        approvedAt: row.approvedAt,
        retractedAt: row.retractedAt,
      };
    });
    const last = entries.at(-1);
    return {
      entries,
      next:
        rows.length > pageSize && last
          ? { approvedAt: last.approvedAt, id: last.id }
          : null,
    };
  }),
});
