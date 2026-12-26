import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { chairAuthority } from "../../drizzle/governanceSchema";
import type { CommitteeMember } from "../../drizzle/schema";

export function saudiDay(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Riyadh" }).format(
    now
  );
}

const field = (min: number, max = 200) =>
  z
    .string()
    .max(max)
    .refine(
      s => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s) && /[\p{N}\p{L}]/u.test(s),
      "Use one line of text."
    )
    .transform(s => s.trim())
    .pipe(
      z
        .string()
        .min(min)
        .refine(
          s =>
            !/^(?:unknown|none|pending|tbd|n\/?a|غير متوفر|قيد الانتظار)$/i.test(
              s
            ),
          "Enter the issued reference."
        )
    );

export const recordsAssessment = z.object({
  sourceReference: field(5).refine(value => !/@|:\/\/|^ED-\d+-R\d+$/i.test(value),
    "Enter the private access authorization reference."),
  scopeVerified: z.literal(true),
  privacyVerified: z.literal(true),
  consentWaiverGranted: z.literal(true),
}).strict();
export type RecordsAssessment = z.infer<typeof recordsAssessment>;

export const chairRecord = z
  .object({
    revision: z.number().int().nonnegative(),
    profileId: z.number().int().positive().optional(),
    newProfile: z.literal(true).optional(),
    issuingInstitution: field(2),
    committeeName: field(2),
    ncbeRegistrationReference: field(3),
    signatoryAuthorizationReference: field(3),
    qualificationReference: field(10, 500),
    validFrom: z.iso.date(),
    validUntil: z.iso.date().nullable(),
    confirmed: z.literal(true),
  })
  .strict()
  .refine(
    input => !(input.profileId && input.newProfile),
    "Select a record or add a new one."
  )
  .refine(
    input => currentTerm(input),
    "Check the effective date and expiry of the appointment and registration."
  );

export const removeChairProfile = z
  .object({
    revision: z.number().int().positive(),
    profileId: z.number().int().positive(),
    profileRevision: z.number().int().positive(),
    confirmed: z.literal(true),
  })
  .strict();

type Authority = typeof chairAuthority.$inferSelect;
export function currentTerm(
  record: Pick<Authority, "validFrom" | "validUntil">,
  day = saudiDay()
) {
  return (
    record.validFrom <= day && (!record.validUntil || record.validUntil >= day)
  );
}

export function activeChair(record: Authority, seat?: CommitteeMember) {
  return (
    !!seat &&
    record.userId === seat.userId &&
    record.seatId === seat.id &&
    seat.isActive &&
    seat.isSenior &&
    !!seat.appointedAt &&
    record.qualificationReference === seat.qualificationReference &&
    currentTerm(record)
  );
}

export function checkChair(
  record: Authority | undefined,
  seat: CommitteeMember,
  pinned: boolean,
  signing?: {
    authorityRevision?: number;
    issuingInstitution: string;
    ncbeRegistrationReference: string;
    signatoryAuthorizationReference: string;
  }
) {
  // A separately appointed signatory without a chair profile documents
  // their authority for each decision using the original process.
  if (!record && signing?.authorityRevision == null) return;
  if (
    !record ||
    !pinned ||
    !activeChair(record, seat) ||
    (signing &&
      (signing.authorityRevision !== record.revision ||
        signing.issuingInstitution !== record.issuingInstitution ||
        signing.ncbeRegistrationReference !==
          record.ncbeRegistrationReference ||
        signing.signatoryAuthorizationReference !==
          record.signatoryAuthorizationReference))
  ) {
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "Chair authority changed or expired. Check the current appointment in the review panel.",
    });
  }
}
