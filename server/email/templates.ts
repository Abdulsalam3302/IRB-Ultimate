import { z } from "zod";
import { mailboxSchema } from "./address";
import type { MailConfig } from "./config";

const text = z
  .string()
  .max(16000)
  .refine(v => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v));
export const attachmentSchema = z
  .object({
    filename: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\.pdf$/),
    contentType: z.literal("application/pdf"),
    content: z.string().max(6_000_000),
  })
  .strict();
export const mailPayloadSchema = z
  .object({
    to: mailboxSchema,
    subject: z
      .string()
      .min(1)
      .max(240)
      .refine(v => !/[\r\n\x00-\x1f\x7f]/.test(v)),
    html: z.string().max(100000),
    text: z.string().max(50000),
    attachments: z.array(attachmentSchema).max(1),
    unsubscribeUrl: z.string().url().optional(),
    decision: z
      .object({
        applicationId: z.number().int().positive(),
        status: z.string(),
        decisionAt: z.string(),
        recipientUserId: z.number().int().positive(),
      })
      .strict()
      .optional(),
    certificateRequired: z.boolean().optional(),
    // A call to review. Checked again when it is sent: a decided application
    // needs no review, and only the first wave may arrive at night.
    review: z
      .object({
        applications: z
          .array(
            z
              .object({
                id: z.number().int().positive(),
                round: z.number().int().positive(),
              })
              .strict()
          )
          .min(1)
          .max(200),
        urgent: z.boolean(),
        tone: z.enum(["invitation", "reminder", "hour", "overdue"]),
      })
      .strict()
      .optional(),
    passwordReset: z
      .object({
        userId: z.number().int().positive(),
        tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .optional(),
  })
  .strict();
export type MailPayload = z.infer<typeof mailPayloadSchema>;
export type ReviewCall = NonNullable<MailPayload["review"]>;
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function brandedMail(
  input: {
    to: string;
    subjectEn: string;
    subjectAr: string;
    titleEn: string;
    titleAr: string;
    bodyEn: string;
    bodyAr: string;
    link?: string;
    linkEn?: string;
    linkAr?: string;
    secondLink?: { href: string; en: string; ar: string };
    unsubscribeUrl?: string;
  },
  config: MailConfig
): MailPayload {
  for (const value of [
    input.titleEn,
    input.titleAr,
    input.bodyEn,
    input.bodyAr,
  ])
    text.parse(value);
  const links = [
    ...(input.link
      ? [
          {
            href: input.link,
            en: input.linkEn || "Open your dashboard",
            ar: input.linkAr || "فتح لوحة التحكم",
          },
        ]
      : []),
    ...(input.secondLink ? [input.secondLink] : []),
  ];
  if (links.some(({ href }) => new URL(href).origin !== config.site))
    throw new Error("Email links must use the platform origin");
  const paragraph = (v: string) => escapeHtml(v).replace(/\n/g, "<br>");
  const link = links
    .map(
      ({ href, en, ar }) =>
        `<p><a style="color:#065f46;font-weight:bold" href="${escapeHtml(href)}">${escapeHtml(en)} · ${escapeHtml(ar)}</a></p>`
    )
    .join("");
  const unsubscribe = input.unsubscribeUrl
    ? `<p style="font-size:12px"><a href="${escapeHtml(input.unsubscribeUrl)}">Unsubscribe from optional updates · إلغاء الاشتراك في التحديثات الاختيارية</a></p>`
    : "";
  const html = `<!doctype html><html><body style="margin:0;background:#f3f5f3;font-family:Arial,Tahoma,sans-serif;color:#18352c"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="600" style="max-width:100%;background:white;border-radius:12px" cellspacing="0" cellpadding="24"><tr><td style="border-bottom:4px solid #13795b"><img src="${config.site}/email-logo.png" width="48" height="48" alt="IRB Saudi Arabia" style="vertical-align:middle"><strong style="font-size:22px"> IRB Saudi Arabia</strong><div lang="ar" dir="rtl" style="font-size:16px;margin-top:10px">منصة أخلاقيات البحوث — المملكة العربية السعودية</div></td></tr><tr><td><section lang="en" dir="ltr"><h1 style="font-size:22px">${escapeHtml(input.titleEn)}</h1><p style="line-height:1.7">${paragraph(input.bodyEn)}</p></section><hr style="border:0;border-top:1px solid #dce6df;margin:28px 0"><section lang="ar" dir="rtl" style="text-align:right"><h2 style="font-size:22px">${escapeHtml(input.titleAr)}</h2><p style="line-height:1.9">${paragraph(input.bodyAr)}</p></section>${link}</td></tr><tr><td style="background:#edf4ef;font-size:13px;line-height:1.7"><strong>IRB Saudi Arabia | منصة أخلاقيات البحوث</strong><br>Committee coordination · تنسيق شؤون اللجنة<br><a href="mailto:${config.from}">${config.from}</a><br><a href="${config.site}">${config.site}</a><p>Confidential account correspondence. For case details and current decision conditions, use your authenticated dashboard.<br><span lang="ar" dir="rtl">مراسلات خاصة بالحساب. للاطلاع على تفاصيل الطلب وشروط القرار الحالية، يرجى الدخول إلى لوحة التحكم.</span></p>${unsubscribe}</td></tr></table></td></tr></table></body></html>`;
  const plain = `${input.titleEn}\n\n${input.bodyEn}\n\n${input.titleAr}\n\n${input.bodyAr}${links.map(({ href, en, ar }) => `\n\n${en} / ${ar}: ${href}`).join("")}\n\nIRB Saudi Arabia | منصة أخلاقيات البحوث\nCommittee coordination · تنسيق شؤون اللجنة\n${config.from}\n${config.site}${input.unsubscribeUrl ? `\nUnsubscribe from optional updates / إلغاء الاشتراك في التحديثات الاختيارية: ${input.unsubscribeUrl}` : ""}`;
  return mailPayloadSchema.parse({
    to: input.to,
    subject: `${input.subjectEn} | ${input.subjectAr}`,
    html,
    text: plain,
    attachments: [],
    unsubscribeUrl: input.unsubscribeUrl,
  });
}

const reviewCopy: Record<
  ReviewCall["tone"],
  { en: [string, string, string]; ar: [string, string, string] }
> = {
  invitation: {
    en: [
      "A study is waiting for your review",
      "studies are waiting for your review",
      "Please open the link and record your decision. If the study is already decided, there is nothing to do.",
    ],
    ar: [
      "دراسة بانتظار مراجعتك",
      "دراسات بانتظار مراجعتك",
      "يرجى فتح الرابط وتسجيل قرارك. إذا صدر القرار من قبل فلا يلزمك أي إجراء.",
    ],
  },
  reminder: {
    en: [
      "Reminder: a study still needs your review",
      "studies still need your review",
      "No decision has been recorded yet. Please open the link and record yours.",
    ],
    ar: [
      "تذكير: دراسة ما زالت بانتظار مراجعتك",
      "دراسات ما زالت بانتظار مراجعتك",
      "لم يُسجّل قرار بعد. يرجى فتح الرابط وتسجيل قرارك.",
    ],
  },
  hour: {
    en: [
      "A study has waited one hour",
      "studies have waited one hour",
      "No decision has been recorded in the first hour. You can decide now.",
    ],
    ar: [
      "مضت ساعة على دراسة بلا قرار",
      "دراسات مضت عليها ساعة بلا قرار",
      "لم يُسجّل قرار خلال الساعة الأولى. يمكنك اتخاذ القرار الآن.",
    ],
  },
  overdue: {
    en: [
      "A study has waited 24 hours",
      "studies have waited 24 hours",
      "Applicants are promised a decision within 24 hours. Please decide now.",
    ],
    ar: [
      "مضت ٢٤ ساعة على دراسة بلا قرار",
      "دراسات مضت عليها ٢٤ ساعة بلا قرار",
      "وعدنا المتقدمين بقرار خلال ٢٤ ساعة. يرجى اتخاذ القرار الآن.",
    ],
  },
};

/** One email per person, however many studies wait. No study title or name. */
export function reviewMail(
  to: string,
  review: ReviewCall,
  config: MailConfig
): MailPayload {
  const count = review.applications.length;
  const { en, ar } = reviewCopy[review.tone];
  const titleEn = count === 1 ? en[0] : `${count} ${en[1]}`;
  const titleAr = count === 1 ? ar[0] : `${ar[1]} (${count})`;
  return {
    ...brandedMail(
      {
        to,
        subjectEn: titleEn,
        subjectAr: titleAr,
        titleEn,
        titleAr,
        bodyEn: en[2],
        bodyAr: ar[2],
        link: `${config.site}${count === 1 ? `/review/${review.applications[0].id}` : "/reviews"}`,
        linkEn: count === 1 ? "Open the study" : "Open your list",
        linkAr: count === 1 ? "فتح الدراسة" : "فتح قائمتك",
      },
      config
    ),
    review,
  };
}

export function validatePdfAttachment(input: {
  filename: string;
  contentType: "application/pdf";
  content: Buffer;
}) {
  if (
    !Buffer.isBuffer(input.content) ||
    input.content.length < 8 ||
    input.content.length > 4 * 1024 * 1024 ||
    input.content.subarray(0, 5).toString() !== "%PDF-"
  )
    throw new Error("Invalid decision PDF attachment");
  return attachmentSchema.parse({
    ...input,
    content: input.content.toString("base64"),
  });
}
