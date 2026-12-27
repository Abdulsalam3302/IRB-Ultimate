import { eq } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { applications, users } from "../../drizzle/schema";
import { institutions } from "../../drizzle/institutionSchema";
import { getDb, type DatabaseTransaction } from "../db";
import { mailConfig, normalizedEmail } from "./config";
import { recipientHash, unsubscribeToken } from "./crypto";
import {
  brandedMail,
  reviewMail,
  validatePdfAttachment,
  type ReviewCall,
} from "./templates";
import { enqueueMail, type QueueResult } from "./outbox";
import { promisedHours } from "../../shared/decisionTiming";

async function recipient(userId: number, tx?: DatabaseTransaction) {
  const db = tx ?? (await getDb());
  if (!db)
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "Email delivery storage is unavailable.",
    });
  const [user] = await db
    .select({ email: users.email, loginMethod: users.loginMethod })
    .from(users)
    .where(eq(users.id, userId));
  if (!user || user.loginMethod === "deleted" || !user.email) return null;
  return { email: normalizedEmail(user.email) };
}
export async function queueWelcomeEmail(
  input: {
    userId: number;
    eventId: string;
  },
  tx?: DatabaseTransaction
): Promise<QueueResult> {
  const config = mailConfig();
  if (!config) return { id: null, status: "disabled" };
  const user = await recipient(input.userId, tx);
  if (!user) return { id: null, status: "suppressed" };
  const payload = brandedMail(
    {
      to: user.email,
      subjectEn: "Welcome to IRB Saudi Arabia",
      subjectAr: "مرحباً بك في منصة أخلاقيات البحوث",
      titleEn: "Your account is ready",
      titleAr: "حسابك جاهز",
      bodyEn:
        "Welcome to IRB Saudi Arabia. You can prepare and track your research ethics applications from your account. Creating an account does not grant research approval. Official decisions require the responsible qualified committee and applicable institutional authorization.",
      bodyAr:
        "مرحباً بك في منصة أخلاقيات البحوث. يمكنك إعداد طلبات المراجعة الأخلاقية ومتابعتها من حسابك. إنشاء الحساب لا يُعد موافقة على إجراء البحث؛ إذ تتطلب القرارات الرسمية مراجعة اللجنة المختصة المؤهلة والتفويض المؤسسي المعمول به.",
      link: `${config.site}/dashboard`,
    },
    config
  );
  return enqueueMail(
    {
      ...input,
      kind: "welcome",
      category: "transactional",
      payload,
    },
    tx
  );
}
export async function queuePasswordResetEmail(
  input: {
    userId: number;
    eventId: string;
    resetUrl: string;
    expiresAt: Date;
  },
  tx?: DatabaseTransaction
): Promise<QueueResult> {
  const config = mailConfig();
  if (!config) return { id: null, status: "disabled" };
  const url = new URL(input.resetUrl);
  if (
    url.origin !== config.site ||
    url.username ||
    url.password ||
    !["/reset-password", "/auth/reset-password"].includes(url.pathname)
  )
    throw new Error("Invalid reset destination");
  if (url.search || !/^#token=[a-f0-9]{64}$/.test(url.hash))
    throw new Error("Invalid reset link token");
  const user = await recipient(input.userId, tx);
  if (!user) return { id: null, status: "suppressed" };
  const payload = brandedMail(
    {
      to: user.email,
      subjectEn: "Reset your password",
      subjectAr: "إعادة تعيين كلمة المرور",
      titleEn: "Password reset requested",
      titleAr: "طلب إعادة تعيين كلمة المرور",
      bodyEn:
        "Use the secure link below to choose a new password. The link is temporary and can be used once. Requesting a newer reset link invalidates previous links, including any email already in transit. If you did not request this, ignore this email; your password has not changed. Never share the link or your password.",
      bodyAr:
        "استخدم الرابط الآمن أدناه لاختيار كلمة مرور جديدة. الرابط مؤقت وصالح للاستخدام مرة واحدة. طلب رابط جديد يُبطل الروابط السابقة، بما فيها الروابط في الرسائل التي لا تزال قيد الإرسال. إذا لم تطلب ذلك، فتجاهل الرسالة؛ لم تتغير كلمة مرورك. لا تشارك الرابط أو كلمة المرور مع أي شخص.",
      link: input.resetUrl,
      linkEn: "Reset password",
      linkAr: "إعادة تعيين كلمة المرور",
    },
    config
  );
  payload.passwordReset = {
    userId: input.userId,
    tokenHash: createHash("sha256").update(url.hash.slice(7)).digest("hex"),
  };
  return enqueueMail(
    {
      userId: input.userId,
      eventId: input.eventId,
      kind: "password_reset",
      category: "transactional",
      payload,
      expiresAt: input.expiresAt,
    },
    tx
  );
}

/** The name an applicant knows the committee by. */
async function committeeLabel(
  institutionId: number | null,
  recorded: string | null
) {
  const line = (value: string) => value.replace(/\p{C}/gu, " ").trim();
  if (recorded) return { en: line(recorded), ar: line(recorded) };
  const db = institutionId ? await getDb() : null;
  const [home] = db
    ? await db
        .select()
        .from(institutions)
        .where(eq(institutions.id, institutionId!))
    : [];
  if (!home)
    return {
      en: "IRB Saudi Arabia, main committee",
      ar: "اللجنة الرئيسية في المنصة",
    };
  const en = line(home.committeeName || home.name);
  return { en, ar: line(home.nameAr || en) };
}

export async function queueApplicationEmail(input: {
  applicationId: number;
  event: "submitted" | "approved" | "rejected" | "retracted";
  eventId?: string;
  certificate?: {
    filename: string;
    content: Buffer;
    contentType: "application/pdf";
  };
}): Promise<QueueResult> {
  const config = mailConfig();
  if (!config) return { id: null, status: "disabled" };
  const db = await getDb();
  if (!db) throw new Error("Email delivery storage unavailable");
  const [app] = await db
    .select()
    .from(applications)
    .where(eq(applications.id, input.applicationId));
  if (!app) throw new Error("Email application unavailable");
  const user = await recipient(app.applicantId);
  if (!user) return { id: null, status: "suppressed" };
  const final = input.event !== "submitted";
  const allowed =
    input.event === "approved"
      ? ["approved"]
      : input.event === "retracted"
        ? ["retracted"]
        : input.event === "rejected"
          ? ["rejected", "permanently_rejected", "resubmission_required"]
          : [
              "submitted",
              "under_review",
              "pending_admin",
              "resubmission_required",
            ];
  if (!allowed.includes(app.status))
    throw new Error("Application event no longer matches the recorded state");
  const at =
    input.event === "submitted"
      ? app.submittedAt
      : input.event === "retracted"
        ? app.retractedAt
        : app.humanDecisionAt;
  if (
    !at ||
    !Number.isFinite(new Date(at).getTime()) ||
    (final && (!app.humanDecisionByUserId || !app.humanDecisionAt))
  )
    throw new Error("Application email requires recorded event provenance");
  const revision = app.status === "resubmission_required";
  const by = await committeeLabel(app.institutionId, app.decisionCommittee);
  const copy =
    input.event === "submitted"
      ? {
          subjectEn: "Application received",
          subjectAr: "تم استلام الطلب",
          titleEn: "We received your application",
          titleAr: "استلمنا طلبك",
          bodyEn: `Committee: ${by.en}\nYou will get a decision within ${promisedHours} hours. Please do not start the research before it is approved.`,
          bodyAr: `اللجنة: ${by.ar}\nسيصلك القرار خلال ${promisedHours} ساعة. يرجى عدم بدء البحث قبل صدور الموافقة.`,
        }
      : input.event === "approved"
        ? {
            subjectEn: "Your study is approved",
            subjectAr: "تمت الموافقة على دراستك",
            titleEn: "Your study is approved",
            titleAr: "تمت الموافقة على دراستك",
            bodyEn: `Decided by: ${by.en}\nApproval number: ${app.irbNumber ?? "see your application"}\nYour certificate is attached. Anyone can check it with the link below. Please follow the plan that was approved, and ask first if you need to change it.`,
            bodyAr: `جهة القرار: ${by.ar}\nرقم الموافقة: ${app.irbNumber ?? "في صفحة طلبك"}\nالشهادة مرفقة، ويمكن لأي شخص التحقق منها من الرابط أدناه. يرجى الالتزام بالخطة المعتمدة وطلب الموافقة قبل أي تغيير.`,
          }
        : input.event === "retracted"
          ? {
              subjectEn: "Your approval was withdrawn",
              subjectAr: "تم سحب الموافقة",
              titleEn: "Please stop this study now",
              titleAr: "يرجى إيقاف الدراسة الآن",
              bodyEn:
                "The approval of your study was withdrawn. The withdrawal notice is attached. Open your application to read the reason and what to do next.",
              bodyAr:
                "تم سحب الموافقة على دراستك، وإشعار السحب مرفق. افتح طلبك لقراءة السبب والخطوة التالية.",
            }
          : revision
            ? {
                subjectEn: "Changes requested",
                subjectAr: "طلب تعديلات",
                titleEn: "Your application needs changes",
                titleAr: "طلبك يحتاج إلى تعديلات",
                bodyEn:
                  "Open your application, read what the committee asked for, make the changes and send it again. The study is not approved yet.",
                bodyAr:
                  "افتح طلبك واقرأ ما طلبته اللجنة، ثم عدّل الطلب وأرسله من جديد. لم تصدر الموافقة بعد.",
              }
            : {
                subjectEn: "Your study was not approved",
                subjectAr: "لم تتم الموافقة على دراستك",
                titleEn: "Your study was not approved",
                titleAr: "لم تتم الموافقة على دراستك",
                bodyEn: `Decided by: ${by.en}\nThe decision is attached. Next step: open your application and read the reason. If you disagree, you can send an appeal from the same page. Please do not start the research.`,
                bodyAr: `جهة القرار: ${by.ar}\nالقرار مرفق. الخطوة التالية: افتح طلبك واقرأ السبب. إذا لم توافق على القرار يمكنك تقديم تظلم من الصفحة نفسها. يرجى عدم بدء البحث.`,
              };
  const payload = brandedMail(
    {
      to: user.email,
      ...copy,
      link: `${config.site}/application/${app.id}`,
      linkEn: "Open your application",
      linkAr: "فتح طلبك",
      ...(input.event === "approved" && app.irbNumber
        ? {
            secondLink: {
              href: `${config.site}/verify/${encodeURIComponent(app.irbNumber)}`,
              en: "Verify the certificate",
              ar: "التحقق من الشهادة",
            },
          }
        : {}),
    },
    config
  );
  if (final) {
    payload.decision = {
      applicationId: app.id,
      status: app.status,
      decisionAt: new Date(at).toISOString(),
      recipientUserId: app.applicantId,
    };
    payload.certificateRequired = !revision;
    if (input.certificate)
      payload.attachments = [validatePdfAttachment(input.certificate)];
  }
  return enqueueMail({
    userId: app.applicantId,
    eventId:
      input.eventId ??
      `${input.event}:${app.id}:${app.submissionCount}:${new Date(at).toISOString()}`,
    kind: `application_${input.event}`,
    category: "transactional",
    payload,
  });
}

/** Calls to review are the last mail to go out and are checked again on sending. */
export async function queueReviewEmail(
  userId: number,
  review: ReviewCall,
  tx?: DatabaseTransaction
): Promise<QueueResult> {
  const config = mailConfig();
  if (!config) return { id: null, status: "disabled" };
  const user = await recipient(userId, tx);
  if (!user) return { id: null, status: "suppressed" };
  return enqueueMail(
    {
      userId,
      // The caller's own record decides whether a person is due.
      eventId: randomUUID(),
      kind: "review_invitation",
      category: "transactional",
      payload: reviewMail(user.email, review, config),
      expiresAt: new Date(Date.now() + 86400_000),
    },
    tx
  );
}

/** A page on this site. Nothing that a browser could read as another host. */
function pageLink(path: string, site: string) {
  if (
    path.length > 300 ||
    !/^\/(?!\/)[A-Za-z0-9/_.~?=&%#-]*$/.test(path) ||
    new URL(path, site).origin !== site
  )
    throw new Error("Email links must be a page on this site");
  return `${site}${path}`;
}

export async function enqueueAdministrativeEmail(input: {
  /** Where the link goes, such as /review/12. The dashboard when left out. */
  path?: string;
  userId: number;
  eventId: string;
  subjectEn: string;
  subjectAr: string;
  bodyEn: string;
  bodyAr: string;
  category: "transactional" | "bulk";
  expectedRecipientHash?: string;
}): Promise<QueueResult> {
  const config = mailConfig();
  if (!config) return { id: null, status: "disabled" };
  const user = await recipient(input.userId);
  if (!user) return { id: null, status: "suppressed" };
  if (
    input.expectedRecipientHash &&
    recipientHash(user.email, config) !== input.expectedRecipientHash
  )
    return { id: null, status: "suppressed" };
  const unsubscribeUrl =
    input.category === "bulk"
      ? `${config.site}/api/email/unsubscribe/${unsubscribeToken(recipientHash(user.email, config), config)}`
      : undefined;
  const payload = brandedMail(
    {
      to: user.email,
      subjectEn: input.subjectEn,
      subjectAr: input.subjectAr,
      titleEn: input.subjectEn,
      titleAr: input.subjectAr,
      bodyEn: input.bodyEn,
      bodyAr: input.bodyAr,
      ...(input.path === undefined
        ? { link: `${config.site}/dashboard` }
        : {
            link: pageLink(input.path, config.site),
            linkEn: "Open the page",
            linkAr: "فتح الصفحة",
          }),
      unsubscribeUrl,
    },
    config
  );
  return enqueueMail({
    userId: input.userId,
    eventId: input.eventId,
    kind: "administrative",
    category: input.category,
    payload,
  });
}
