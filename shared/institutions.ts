/** Shared labels for public forms, the structured ticket and public discovery. */
export const institutionTypes = {
  university: { en: "University or college", ar: "جامعة أو كلية" },
  healthcare: { en: "Hospital or healthcare organization", ar: "مستشفى أو منشأة صحية" },
  research: { en: "Research center", ar: "مركز أبحاث" },
  committee: { en: "Research ethics committee", ar: "لجنة أخلاقيات بحث" },
  other: { en: "Other institution", ar: "جهة أخرى" },
} as const;

export type InstitutionType = keyof typeof institutionTypes;

export const institutionStatuses = {
  pending: { en: "Waiting for activation", ar: "بانتظار التفعيل" },
  active: { en: "Active", ar: "مفعّلة" },
  suspended: { en: "Suspended", ar: "موقوفة" },
  rejected: { en: "Not accepted", ar: "لم تُقبل" },
} as const;
export type InstitutionStatus = keyof typeof institutionStatuses;

export const mainCommittee = { en: "IRB Saudi Arabia main committee", ar: "اللجنة الرئيسة في IRB السعودية" } as const;

/** Every refusal a person can act on. The server sends the English text and
 * the page looks up the Arabic, so both languages stay in one place. */
export const institutionMessages = {
  pendingExists: { en: "You already have a request waiting for activation.", ar: "لديك طلب بانتظار التفعيل." },
  busy: { en: "Too many attempts. Please try again later.", ar: "محاولات كثيرة. حاول لاحقاً." },
  changed: { en: "This record changed. Refresh and try again.", ar: "تغيّر هذا السجل. حدّث الصفحة وأعد المحاولة." },
  requesterUnverified: { en: "The requester has not verified their email yet. Send them a code, then activate.", ar: "لم يؤكّد مقدّم الطلب بريده بعد. أرسل له رمز التأكيد ثم فعّل الجهة." },
  requesterSeated: { en: "This person already serves on another committee. Remove that seat first, or ask them to register with another account.", ar: "هذا الشخص عضو في لجنة أخرى. ألغِ عضويته هناك أولاً، أو اطلب منه التسجيل بحساب آخر." },
  requesterClosed: { en: "The requester's account is closed.", ar: "حساب مقدّم الطلب مغلق." },
  adminRequester: { en: "Only the platform owner can activate a request made by an administrator.", ar: "لا يفعّل طلب المسؤول إلا مالك المنصة." },
  notFound: { en: "No account uses this email. Ask them to sign up first.", ar: "لا يوجد حساب بهذا البريد. اطلب منه إنشاء حساب أولاً." },
  unverified: { en: "This person has not verified their email yet. Send them a code first.", ar: "لم يؤكّد هذا الشخص بريده بعد. أرسل له رمز التأكيد أولاً." },
  seatedHere: { en: "This person is already on your committee.", ar: "هذا الشخص عضو في لجنتك." },
  seatedElsewhere: { en: "This person already serves on another committee.", ar: "هذا الشخص عضو في لجنة أخرى." },
  administrator: { en: "Platform administrators already oversee every committee.", ar: "مسؤولو المنصة يشرفون على كل اللجان." },
  notSenior: { en: "Only a senior member of an active institution can do this.", ar: "هذا الإجراء لعضو أول في جهة مفعّلة فقط." },
  self: { en: "You cannot remove yourself. Ask another senior member.", ar: "لا يمكنك إزالة نفسك. اطلب ذلك من عضو أول آخر." },
  committeeInactive: { en: "This institution is not accepting applications now. Choose the main committee to continue.", ar: "لا تستقبل هذه الجهة الطلبات حالياً. اختر اللجنة الرئيسة للمتابعة." },
  codeWrong: { en: "The code is wrong or has expired. Check it or send a new one.", ar: "الرمز غير صحيح أو انتهت صلاحيته. راجعه أو أرسل رمزاً جديداً." },
  noEmail: { en: "This account has no email address.", ar: "لا يوجد بريد إلكتروني لهذا الحساب." },
  mailUnavailable: { en: "We could not send the email. Please try again later or contact support.", ar: "تعذّر إرسال البريد. حاول لاحقاً أو تواصل مع الدعم." },
} as const;
export type InstitutionMessage = keyof typeof institutionMessages;

/** Localised text for a known refusal, or a short general fallback. */
export function institutionProblem(error: { message?: string } | null | undefined, ar: boolean) {
  const known = Object.values(institutionMessages).find(item => item.en === error?.message);
  if (known) return known[ar ? "ar" : "en"];
  return ar ? "لم يكتمل الإجراء. حدّث الصفحة وأعد المحاولة." : "That did not work. Refresh the page and try again.";
}
export const isInstitutionProblem = (error: { message?: string } | null | undefined, key: InstitutionMessage) =>
  error?.message === institutionMessages[key].en;

/** Compare names the way a person would: ignore case, marks, spelling variants,
 * small words and word order. Used only to flag likely duplicates to an administrator. */
export function normalizedInstitutionName(value: string | null | undefined) {
  return (value ?? "").normalize("NFKD").toLowerCase()
    .replace(/[\p{M}\u0640]/gu, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ")
    .filter(word => word && !["the", "of", "and", "for", "at", "in"].includes(word))
    .map(word => word.replace(/^ال(?=.{3})/, ""))
    .sort().join(" ");
}

export const institutionFaqs = [
  {
    qEn: "Who can register?",
    qAr: "من يمكنه التسجيل؟",
    aEn: "A representative of a university, hospital, research center or ethics committee in Saudi Arabia or abroad. Sign in with your work email, then fill one short form.",
    aAr: "ممثل جامعة أو مستشفى أو مركز أبحاث أو لجنة أخلاقيات بحث داخل السعودية أو خارجها. سجّل الدخول ببريدك المهني ثم املأ نموذجاً قصيراً.",
  },
  {
    qEn: "What happens next?",
    qAr: "ماذا يحدث بعد ذلك؟",
    aEn: "The platform team checks the request and activates it. You become the senior member of your committee, add your colleagues and share an application link with your researchers.",
    aAr: "يراجع فريق المنصة الطلب ثم يفعّله. تصبح العضو الأول في لجنتك، وتضيف زملاءك، وتشارك رابط التقديم مع باحثيك.",
  },
  {
    qEn: "Does this register a committee with NCBE?",
    qAr: "هل يُسجّل هذا اللجنة لدى اللجنة الوطنية للأخلاقيات الحيوية؟",
    aEn: "No. Digital IRB is an independent platform. Registration with the National Committee of Bioethics (NCBE) stays with your institution. If you have a number, add it to the form.",
    aAr: "لا. Digital IRB منصة مستقلة. يبقى التسجيل لدى اللجنة الوطنية للأخلاقيات الحيوية من مسؤولية جهتكم. إن كان لديكم رقم تسجيل فأضيفوه في النموذج.",
  },
] as const;

// Requests sent through the earlier contact form. Public tickets cannot use this label.
export const institutionPrefix = "[Digital IRB] ";
export function isInstitutionTicket(ticket: { category: string; subject: string }) {
  return ticket.category === "other" && ticket.subject.startsWith(institutionPrefix);
}
