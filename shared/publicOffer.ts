/** Public copy only. The API independently enforces intake and issuance. */
export function getPublicOffer(mode?: string) {
  const formal = mode === "open";
  const preparation = mode === "preparation";
  const scope = preparation ? {
    en: "Submit a non-confidential draft for advisory feedback. Submission requires your permission for automatic AI screening of this protocol version. To keep a draft without AI review, pre-register for a private dated receipt. This does not submit it for review, reserve a place or authorize research. Formal intake and certificates are closed.",
    ar: "قدّم مسودتك غير السرية للمراجعة الاستشارية. يتطلب التقديم موافقتك على الفحص التلقائي لهذه النسخة من البروتوكول بالذكاء الاصطناعي. يمكنك حفظ المسودة دون فحص آلي والتسجيل الأولي للحصول على إيصال خاص مؤرّخ. لا يرسل التسجيل المسودة للمراجعة ولا يحجز دوراً ولا يجيز إجراء البحث. التقديم الرسمي وإصدار الشهادات غير متاحين حالياً.",
  } : formal ? {
    en: "We accept formal applications. Your application may wait for reviewer assignment. The platform generates the certificate automatically only after an authorized committee signatory records approval.",
    ar: "نستقبل طلبات المراجعة الرسمية. قد يبقى طلبك قيد الانتظار حتى يُكلَّف مراجع مختص. لا تُنشئ المنصة شهادة الموافقة تلقائيًا إلا بعد أن يوثّق المفوّض بالتوقيع عن اللجنة قرار الموافقة.",
  } : {
    en: "Use non-confidential examples to prepare a draft. Formal intake and certificates are closed. Contact your institution for ethics review.",
    ar: "استخدم أمثلة غير سرية لإعداد مسودة. التقديم الرسمي وإصدار الشهادات غير متاحين حالياً. تواصل مع مؤسستك لطلب المراجعة الأخلاقية.",
  };
  const steps = [
    ["Start a draft", "أنشئ مسودة", "Choose the guided form or chat in Arabic or English.", "اختر النموذج الموجّه أو المحادثة بالعربية أو الإنجليزية."],
    ["Describe the study", "صِف الدراسة", "Explain your objectives, methods and safeguards. Leave out personal and confidential data.", "وضّح الأهداف والمنهجية وتدابير الحماية. تجنّب البيانات الشخصية والسرية."],
    ["Check your work", "راجع المسودة", "Check missing sections and verify any AI suggestions against your protocol.", "استكمل الأقسام الناقصة وطابق اقتراحات الذكاء الاصطناعي مع بروتوكولك."],
    preparation
      ? ["Request advisory feedback", "اطلب ملاحظات استشارية", "Submit with AI screening or keep a private receipt. Neither authorizes research.", "قدّم المسودة للاستشارة والفحص الآلي أو احتفظ بإيصال خاص. لا يجيز أي منهما بدء البحث."]
      : formal
        ? ["Submit for review", "قدّم الطلب للمراجعة", "Confirm this version and consent to automatic AI screening. Wait for ethics approval and any required site permissions before starting research.", "أكّد هذه النسخة ووافق على فحصها تلقائيًا بالذكاء الاصطناعي. انتظر الموافقة الأخلاقية وأذونات مواقع الدراسة اللازمة قبل بدء البحث."]
        : ["Keep your draft", "احفظ مسودتك", "Confirm the formal submission route with your institution.", "تحقّق من طريقة التقديم الرسمي لدى مؤسستك."],
  ];
  return { formal, preparation, scope, steps };
}
