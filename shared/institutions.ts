/** Shared labels for public forms, the structured ticket and public discovery. */
export const institutionTypes = {
  university: { en: "University or college", ar: "جامعة أو كلية" },
  healthcare: { en: "Hospital or healthcare organization", ar: "مستشفى أو منشأة صحية" },
  research: { en: "Research center", ar: "مركز أبحاث" },
  committee: { en: "Research ethics committee", ar: "لجنة أخلاقيات بحث" },
  other: { en: "Other institution", ar: "جهة أخرى" },
} as const;

export const participationInterests = {
  pilot: { en: "Explore a digital workflow pilot", ar: "استكشاف تجربة الإجراءات الرقمية" },
  training: { en: "Researcher or committee training", ar: "تدريب الباحثين أو أعضاء اللجنة" },
  collaboration: { en: "Discuss institutional collaboration", ar: "بحث التعاون المؤسسي" },
} as const;

export const institutionFaqs = [
  {
    qEn: "Who can apply to Digital IRB?",
    qAr: "من يمكنه التقدّم إلى مبادرة Digital IRB؟",
    aEn: "Representatives of universities, hospitals, research centers, ethics committees and other institutions in Saudi Arabia and abroad can apply with a work email. No platform account is needed.",
    aAr: "يمكن لممثلي الجامعات والمستشفيات ومراكز الأبحاث ولجان أخلاقيات البحث وغيرها من الجهات داخل السعودية وخارجها التقدّم بالبريد المهني دون الحاجة إلى حساب في المنصة.",
  },
  {
    qEn: "What happens after an institution applies?",
    qAr: "ماذا يحدث بعد تقديم طلب المشاركة؟",
    aEn: "Keep the reference shown on screen. The platform team can contact you to confirm your role and discuss the scope. Participation requires a separate agreement. No institution is listed publicly by applying.",
    aAr: "احتفظ بالرقم المرجعي الظاهر على الشاشة. قد يتواصل معك فريق المنصة للتحقق من صفتك ومناقشة نطاق التعاون. تتطلب المشاركة اتفاقاً منفصلاً ولا يُنشر اسم الجهة بمجرد التقديم.",
  },
  {
    qEn: "Does this application register an ethics committee?",
    qAr: "هل يُسجّل هذا الطلب لجنة أخلاقيات بحث؟",
    aEn: "No. Digital IRB is an independent initiative. This form does not register a committee with NCBE, appoint reviewers or confer ethics approval. Send no protocols, patient details or confidential files.",
    aAr: "لا. Digital IRB مبادرة مستقلة. لا يسجّل هذا الطلب لجنة لدى اللجنة الوطنية للأخلاقيات الحيوية، ولا يعيّن مراجعين أو يمنح موافقة أخلاقية. لا ترسل بروتوكولات أو بيانات مرضى أو ملفات سرية.",
  },
] as const;

// Reserved for the structured support flow. This is a routing label only.
export const institutionPrefix = "[Digital IRB] ";
export function isInstitutionTicket(ticket: { category: string; subject: string }) {
  return ticket.category === "other" && ticket.subject.startsWith(institutionPrefix);
}
