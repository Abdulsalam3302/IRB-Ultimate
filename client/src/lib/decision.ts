import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { handlingTargetMinutes, reminderMinutes } from "@shared/decisionTiming";
import { SWARM_DOMAINS, type SwarmDomain } from "@shared/submissionSwarm";

type Outputs = inferRouterOutputs<AppRouter>["decide"];
export type DecisionCard = Extract<Outputs["card"], { open: true }>;
export type DecisionResult = Outputs["act"];
export type QueueEntry = Outputs["queue"]["entries"][number];
export type Pair = readonly [en: string, ar: string];

// ─── Waiting time ───────────────────────────────────────────────────────────
const units = (locale: string) => {
  const unit = (name: string) => new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "short" });
  return { day: unit("day"), hour: unit("hour"), minute: unit("minute") };
};
const elapsedUnits = { en: units("en-GB"), ar: units("ar-SA-u-nu-latn") };

/** Minutes since submission, or null when the date is missing or in the future. */
export function minutesWaiting(submittedAt: Date | string | null | undefined, now = Date.now()) {
  if (!submittedAt) return null;
  const minutes = Math.floor((now - new Date(submittedAt).getTime()) / 60_000);
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
}
/** Two units at most: "2 hrs 21 mins", "1 day 3 hrs". */
export function elapsed(minutes: number, ar: boolean) {
  const unit = elapsedUnits[ar ? "ar" : "en"];
  if (minutes < 1) return ar ? "أقل من دقيقة" : "Under a minute";
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60);
  return [
    days > 0 && unit.day.format(days),
    hours > 0 && unit.hour.format(hours),
    days === 0 && minutes % 60 > 0 && unit.minute.format(minutes % 60),
  ].filter(Boolean).join(" ");
}
export const waitTone = (minutes: number) =>
  minutes >= 1440 ? "late" as const : minutes >= reminderMinutes ? "soon" as const : "fresh" as const;
export const pastTarget = (minutes: number) => minutes >= handlingTargetMinutes;

// ─── AI notes ───────────────────────────────────────────────────────────────
export type Note = { key: string; serious: boolean; title: string; text?: string; action?: string };

/** Everything the AI left open, most serious first. */
export function openNotes(card: Pick<DecisionCard, "attention" | "concerns">, ar: boolean): Note[] {
  const concerns = card.concerns.map(({ pass, domain, signal, finding, action }) => ({
    key: `${pass}-${domain}`, serious: signal === "red_flag",
    title: SWARM_DOMAINS[domain as SwarmDomain]?.[ar ? 1 : 0] ?? domain, text: finding, action,
  }));
  return [
    ...concerns.filter(note => note.serious),
    ...concerns.filter(note => !note.serious),
    ...card.attention.map(flag => ({ key: flag.id, serious: false, title: ar ? flag.titleAr : flag.titleEn })),
  ];
}

export function noteCount(count: number, ar: boolean) {
  if (!ar) return `${count} open AI ${count === 1 ? "note" : "notes"}`;
  if (count === 1) return "ملاحظة آلية واحدة";
  if (count === 2) return "ملاحظتين آليتين";
  return `${count} ${count % 100 >= 3 && count % 100 <= 10 ? "ملاحظات آلية" : "ملاحظة آلية"}`;
}

/** The button itself says what the AI left open, so one tap is still an
 * informed tap. Anything but a finished, clean check is acknowledged. */
export function approveLabel(card: Pick<DecisionCard, "level" | "route" | "attention" | "concerns">, ar: boolean) {
  const verb = card.level === "member" ? (ar ? "أوصي بالموافقة" : "Recommend approval") : ar ? "موافقة" : "Approve";
  const notes = card.attention.length + card.concerns.length;
  const clear = card.route === "standard" && !notes;
  return {
    acknowledged: !clear,
    label: clear ? verb
      : notes ? (ar ? `${verb} مع ${noteCount(notes, true)}` : `${verb} with ${noteCount(notes, false)}`)
      : card.route === "pending" ? (ar ? `${verb} قبل اكتمال الفحص الآلي` : `${verb} before the AI check ends`)
      : card.route === "blocked" ? (ar ? `${verb} دون فحص آلي` : `${verb} without an AI check`)
      : (ar ? `${verb} مع فحص آلي غير حاسم` : `${verb} with an unclear AI check`),
  };
}

// ─── Common reasons ─────────────────────────────────────────────────────────
type Reason = { chip: Pair; text: Pair };
export const rejectReasons: Reason[] = [
  { chip: ["Risk too high", "الخطر مرتفع"], text: ["The risk to participants is too high for the expected benefit.", "الخطر على المشاركين أعلى من الفائدة المتوقعة."] },
  { chip: ["Consent missing", "الموافقة ناقصة"], text: ["The study does not explain how participants will give informed consent.", "لا توضح الدراسة كيف سيحصل الباحث على موافقة المشاركين بعد التبصير."] },
  { chip: ["Weak design", "تصميم ضعيف"], text: ["The study design cannot answer the research question.", "تصميم الدراسة لا يجيب عن سؤال البحث."] },
  { chip: ["Privacy gap", "ثغرة في الخصوصية"], text: ["The plan does not protect participants' private data.", "الخطة لا تحمي بيانات المشاركين الخاصة."] },
  { chip: ["Outside our scope", "خارج اختصاصنا"], text: ["This study is outside the scope of this committee.", "هذه الدراسة خارج اختصاص هذه اللجنة."] },
];
export const changeReasons: Reason[] = [
  { chip: ["Consent form", "نموذج الموافقة"], text: ["Please attach the consent form, or explain why consent is not needed.", "أرفق نموذج الموافقة أو اشرح سبب عدم الحاجة إليها."] },
  { chip: ["Sample size", "حجم العينة"], text: ["Please explain how you chose the sample size.", "اشرح كيف حددت حجم العينة."] },
  { chip: ["Data protection", "حماية البيانات"], text: ["Please say where the data will be kept, who can see it, and when it will be deleted.", "وضح أين ستُحفظ البيانات ومن يطّلع عليها ومتى تُحذف."] },
  { chip: ["Site permission", "إذن الموقع"], text: ["Please attach written permission from the study site.", "أرفق إذنًا كتابيًا من موقع الدراسة."] },
  { chip: ["Risks", "المخاطر"], text: ["Please describe the risks to participants and how you will reduce them.", "صف المخاطر على المشاركين وكيف ستقللها."] },
];
/** Add a sentence once. Tapping the same reason again changes nothing. */
export function addReason(current: string, sentence: string, max: number) {
  if (current.includes(sentence)) return current;
  const next = current.trim() ? `${current.trimEnd()}\n${sentence}` : sentence;
  return next.length > max ? current : next;
}

// ─── Who is deciding ────────────────────────────────────────────────────────
// Several people can share one account. Keep the last name used on this device
// for this account only, so it never follows someone into another account.
const signerKey = (accountId: number) => `irb-signer-${accountId}`;
export function savedSigner(accountId: number | undefined, accountName: string | null | undefined) {
  let saved: string | null = null;
  try { saved = accountId ? localStorage.getItem(signerKey(accountId)) : null; } catch { /* Storage can be blocked. */ }
  return saved?.trim() || accountName?.trim() || "";
}
export function saveSigner(accountId: number | undefined, name: string) {
  try {
    if (!accountId) return;
    if (name.trim()) localStorage.setItem(signerKey(accountId), name.trim().slice(0, 160));
    else localStorage.removeItem(signerKey(accountId));
  } catch { /* The name is still sent with this decision. */ }
}

// ─── Errors ─────────────────────────────────────────────────────────────────
type Failure = { message: string; data?: { code?: string; httpStatus?: number } | null };
/** No reply, or a server fault: the decision may already be saved. */
export const uncertain = (error: Failure) =>
  !error.data || (error.data.httpStatus ?? 0) >= 500 || error.data.code === "TIMEOUT";
export function decisionProblem(error: Failure, ar: boolean) {
  if (uncertain(error)) return ar
    ? "لم نتأكد من الحفظ. حدّثنا الصفحة لتعرض الحالة الحالية."
    : "We could not confirm this was saved. The page now shows the current status.";
  switch (error.data?.code) {
    case "CONFLICT":
      return error.message.includes("on hold")
        ? ar ? "الطلب معلّق. استأنفه أولًا." : "This application is on hold. Resume it first."
        : error.message.includes("already recorded")
          ? ar ? "توصيتك مسجّلة من قبل." : "Your recommendation is already recorded."
          : ar ? "تغيّر الطلب. هذه أحدث حالة." : "This application changed. Here is the latest.";
    case "FORBIDDEN":
      return error.message.includes("listed on this study")
        ? ar ? "اسمك مدرج في هذه الدراسة. يجب أن يقرر شخص آخر." : "You are listed on this study. Another person must decide."
        : ar ? "لا يمكنك البت في هذا الطلب." : "You cannot decide this application.";
    case "PRECONDITION_FAILED":
      return error.message.includes("switched off")
        ? ar ? "إصدار الشهادات متوقف حاليًا." : "Certificates are switched off right now."
        : ar ? "ظهرت ملاحظات آلية جديدة. راجعها ثم اضغط مرة أخرى." : "The AI left new notes. Read them, then tap again.";
    case "TOO_MANY_REQUESTS":
      return ar ? "الخدمة مشغولة. انتظر قليلًا ثم حاول." : "The service is busy. Wait a moment and try again.";
    default:
      return ar ? "تعذّر الحفظ. راجع الطلب وحاول مرة أخرى." : error.message;
  }
}
