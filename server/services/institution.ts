import { z } from "zod";
import { mailboxSchema } from "../email/address";
import { TRPCError } from "@trpc/server";
import { institutionPrefix, institutionTypes, participationInterests } from "../../shared/institutions";
import { consumeRateLimit } from "../_core/requestLimits";

const label = z.string().trim().min(2).max(140)
  .regex(/^[\p{L}\p{M}\p{N} .,'’،&()\-–/]+$/u)
  .refine(text => /\p{L}/u.test(text) && !/www\.|\/\/|\d{7}/i.test(text));

export const institutionApplication = z.object({
  category: z.literal("institution"),
  name: label,
  email: z.string().regex(/^[^\x00-\x1f\x7f]*$/).trim().pipe(mailboxSchema.max(254)),
  institution: label,
  role: label.max(100),
  kind: z.enum(["university", "healthcare", "research", "committee", "other"]),
  interest: z.enum(["pilot", "training", "collaboration"]),
  language: z.enum(["en", "ar"]),
  consent: z.literal(true),
  website: z.string().max(0),
}).strict();

/** Extra per-mutation limits also cover batched tRPC requests. */
export async function prepareInstitutionTicket(input: z.infer<typeof institutionApplication>, ip: string) {
  const limits = [
    ["institution-ip", ip, 6],
    ["institution-contact", input.email.toLowerCase(), 2],
    ["institution-global", "all", 120],
  ] as const;
  for (const [scope, identity, limit] of limits) {
    const result = await consumeRateLimit(scope, identity, limit, 60 * 60_000);
    if (!result.allowed) throw new TRPCError({
      code: result.unavailable ? "SERVICE_UNAVAILABLE" : "TOO_MANY_REQUESTS",
      message: "Participation request temporarily unavailable.",
    });
  }
  const kind = institutionTypes[input.kind];
  const interest = participationInterests[input.interest];
  return {
    category: "other" as const,
    subject: institutionPrefix + input.institution,
    name: input.name,
    email: input.email,
    message: [
      "Participation request · طلب مشاركة",
      "Unverified contact · لم يتم التحقق من صفة ممثل الجهة بعد",
      kind.en + " · " + kind.ar,
      "Role / الصفة — " + input.role,
      interest.en + " · " + interest.ar,
      input.language === "ar" ? "Arabic · العربية" : "English · الإنجليزية",
      "Contact permission confirmed · تمت الموافقة على التواصل",
    ].join("\n"),
  };
}
