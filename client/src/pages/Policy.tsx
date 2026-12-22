import { PrivacyNoticeLink } from "@/components/PrivacyNoticeLink";
import { Navbar } from "@/components/Navbar";
import { useT } from "@/contexts/LanguageContext";
import { SiteFooter } from "@/components/design/SiteFooter";

const sectionsEn = [
  {
    "title": "1. Purpose and scope",
    "text": "IRB Saudi Arabia is an independent platform for preparing and managing research ethics applications. Use of this platform does not establish government affiliation, NCBE accreditation or permission to conduct research. Check the responsible committee, submission route and site requirements with your institution."
  },
  {
    "title": "2. Researcher responsibilities",
    "text": "Provide accurate researcher, institution, protocol, and funding information. Before submitting, check with your institution and each study site that the committee can review the study and that you may share the protocol for external screening. An approval in one country does not automatically apply in another. Obtain all required local approvals before starting research. Do not fabricate data, signatures, qualifications, or consent."
  },
  {
    "title": "3. AI assistance and human decisions",
    "text": "AI assistance with drafting is optional. Review each suggestion against your protocol. To submit, confirm the saved version and consent to automatic screening of its protocol text. Automated checks can miss issues or raise false concerns. The responsible committee makes ethics decisions through qualified human review under the applicable procedure."
  },
  {
    "title": "4. Review process and timing",
    "text": "Complete the declarations, study details, safeguards and supporting documents before submitting. A formal application may wait for reviewer assignment. The initial check target applies only to complete applications. The committee determines the review pathway and may request changes or evidence. Decision times vary with risk and reviewer availability. This platform accepts one appeal per documented rejection. You can also challenge a rejection or conditional approval with the local committee and, where applicable, refer an unresolved complaint to the NCBE Monitoring Office. Check the official process and deadlines with your institution."
  },
  {
    "title": "5. Reviewer appointment and conflicts",
    "text": "Committee participation requires documented appointment and verified qualifications. Administrative access alone grants no decision authority. Reviewers must assess conflicts of interest and maintain confidentiality. A researcher must never decide their own application."
  },
  {
    "title": "6. Documents, certificates, and verification",
    "text": "Templates are drafts. An approval certificate can be generated automatically only after the committee’s authorized signatory records approval. Check the dates, conditions, scope and current status before relying on a decision. Anyone with the approval number can verify the record, including any withdrawal. Each institution decides whether it accepts the record."
  },
  {
    "title": "7. Confidentiality and data minimization",
    "text": "Mobile numbers are optional. Authorized appointment staff can search by name, email or exact mobile number. Enter investigator details only in the designated fields. Keep participant data, medical records, confidential information, passwords and API keys out of protocols, chat and uploads. Share only documents you are authorized to provide. An external AI provider may process submitted text outside Saudi Arabia."
  },
  {
    "title": "8. Acceptable use and service limits",
    "text": "Do not attempt unauthorized access, data extraction, impersonation, prompt manipulation to bypass controls, or bulk generation that exceeds service limits. Quotas and temporary restrictions protect users and service availability. Do not automatically replay a submission or generation after an uncertain response. Check its state first. Security and audit records may be retained to investigate misuse."
  },
  {
    "title": "9. Amendments, withdrawals, and support",
    "text": "Follow the responsible committee’s requirements for protocol amendments, adverse event reporting, continuing review, and closure. Account deletion does not automatically erase decision and audit records that must be retained. Use the support area for application questions and privacy requests. Avoid sharing sensitive study details in public or social messages."
  }
];
const sectionsAr = [
  {
    "title": "1. الغرض والنطاق",
    "text": "منصة IRB السعودية مستقلة لإعداد طلبات أخلاقيات البحث وإدارتها. لا يعني استخدام المنصة التبعية لجهة حكومية أو الحصول على اعتماد اللجنة الوطنية للأخلاقيات الحيوية أو الإذن بإجراء البحث. تحقّق من اللجنة المختصة وطريقة التقديم ومتطلبات مواقع الدراسة لدى مؤسستك."
  },
  {
    "title": "2. مسؤوليات الباحث",
    "text": "قدّم معلومات دقيقة عن الباحث والمؤسسة والبروتوكول والتمويل. قبل التقديم، تحقّق مع مؤسستك وكل موقع للدراسة من صلاحية اللجنة لمراجعة الدراسة ومن السماح لك بمشاركة البروتوكول للفحص الخارجي. لا تسري موافقة صادرة في بلد ما تلقائياً في بلد آخر. احصل على جميع الموافقات المحلية المطلوبة قبل بدء البحث. يُحظر اختلاق البيانات أو التوقيعات أو المؤهلات أو موافقة المشاركين."
  },
  {
    "title": "3. المساعدة بالذكاء الاصطناعي والقرارات البشرية",
    "text": "الاستعانة بالذكاء الاصطناعي في صياغة المسودة اختيارية. طابِق كل اقتراح مع بروتوكولك. للتقديم، أكّد النسخة المحفوظة ووافق على الفحص الآلي لنص بروتوكولها. قد يُغفل الفحص مشكلات أو يثير ملاحظات غير دقيقة. تتخذ اللجنة المختصة القرارات الأخلاقية من خلال مراجعة بشرية مؤهلة وفق الإجراء المعتمد."
  },
  {
    "title": "4. إجراءات المراجعة ومدتها",
    "text": "أكمل الإقرارات وتفاصيل الدراسة وتدابير الحماية والمستندات الداعمة قبل التقديم. قد ينتظر الطلب الرسمي تعيين مراجع. تنطبق المدة المستهدفة للفحص الأولي على الطلبات المكتملة فقط. تحدد اللجنة مسار المراجعة وقد تطلب تعديلات أو أدلة إضافية. تختلف مدة اتخاذ القرار بحسب المخاطر وتوفّر المراجعين. تقبل المنصة تظلّماً واحداً لكل رفض موثّق. يمكنك أيضاً التظلّم من الرفض أو الموافقة المشروطة أمام اللجنة المحلية، واللجوء إلى مكتب المراقبة عند تعذّر تسوية الشكوى وفق الإجراءات المنطبقة. تحقّق من الإجراءات والمهل الرسمية لدى مؤسستك."
  },
  {
    "title": "5. تعيين المراجعين وتعارض المصالح",
    "text": "تتطلب عضوية اللجنة تعييناً موثقاً والتحقق من المؤهلات. لا تمنح صلاحيات إدارة المنصة وحدها سلطة اتخاذ القرار. يلتزم المراجعون بتقييم تعارض المصالح والحفاظ على السرية، ولا يجوز للباحث البت في طلبه."
  },
  {
    "title": "6. المستندات والشهادات والتحقق",
    "text": "النماذج المنشأة مسودات. لا يمكن إنشاء شهادة الموافقة تلقائياً إلا بعد توثيق الموافقة من المفوّض بالتوقيع عن اللجنة. تحقّق من التواريخ والشروط والنطاق والحالة الحالية قبل الاعتماد على القرار. يستطيع من لديه رقم الموافقة التحقق من السجل وأي سحب للموافقة. تحدد كل مؤسسة مدى قبولها للسجل."
  },
  {
    "title": "7. السرية وتقليل البيانات",
    "text": "إضافة رقم الجوال اختيارية. يمكن للمخوّلين بالتعيين البحث بالاسم أو البريد الإلكتروني أو رقم الجوال الكامل. أدخل بيانات الباحثين في الحقول المخصصة فقط. استبعد بيانات المشاركين والسجلات الطبية والمعلومات السرية وكلمات المرور ومفاتيح API من البروتوكول والمحادثة والمرفقات. شارك فقط الوثائق التي تملك صلاحية تقديمها. قد يعالج مزوّد ذكاء اصطناعي خارجي النصوص المرسلة خارج السعودية."
  },
  {
    "title": "8. الاستخدام المقبول وحدود الخدمة",
    "text": "يُحظر الوصول غير المخول أو استخراج البيانات أو انتحال الهوية أو التلاعب بالتعليمات لتجاوز الضوابط أو التوليد الجماعي المتجاوز لحدود الخدمة. تحمي الحصص والقيود المؤقتة المستخدمين وتوفر الخدمة. لا تُكرر التقديم أو التوليد آلياً بعد استجابة غير مؤكدة. تحقق من حالته أولاً. قد تُحفظ سجلات الأمن والتدقيق للتحقيق في سوء الاستخدام."
  },
  {
    "title": "9. التعديلات وسحب الموافقة والدعم",
    "text": "اتبع متطلبات اللجنة المختصة لتعديل البروتوكول والإبلاغ عن الأحداث الضارة والمراجعة المستمرة وإغلاق الدراسة. لا يؤدي حذف الحساب تلقائياً إلى محو سجلات القرارات والتدقيق الواجب الاحتفاظ بها. استخدم الدعم للاستفسارات وطلبات الخصوصية، وتجنب مشاركة تفاصيل الدراسة الحساسة في الرسائل العامة أو وسائل التواصل."
  }
];

export default function Policy() {
  const { t, lang } = useT();
  const isAr = lang === "ar";
  const sections = isAr ? sectionsAr : sectionsEn;
  // Fixed revision date — a terms page must show when the terms actually
  // changed, not render today's date on every visit. Bump on every edit
  // to the sections above.
  const lastUpdated = new Date("2026-12-22T00:00:00Z");

  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo="/" backLabel={t("common.backHome")} />

      <div className="container py-12 max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">{t("policy.title")}</h1>
        <p className="text-muted-foreground mb-8">{t("policy.subtitle")}</p>

        <div className="prose prose-neutral max-w-none space-y-8">
          {sections.map((s, i) => (
            <section key={i}>
              <h2 className="text-xl font-semibold mb-3 text-foreground">{s.title}</h2>
              <p className="text-muted-foreground leading-relaxed">{s.text}</p>
              {i === 6 && <PrivacyNoticeLink />}
            </section>
          ))}

          <div className="border-t pt-6 mt-10">
            <p className="text-sm text-muted-foreground">
              {isAr ? "آخر تحديث: " : "Last updated: "}{lastUpdated.toLocaleDateString(isAr ? "ar-SA-u-ca-gregory" : "en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" })}
            </p>
            <p className="text-sm text-muted-foreground mt-1">
              <a href="/support" className="underline underline-offset-4">
                {isAr ? "تواصل مع الدعم للاستفسار عن السياسة أو الخصوصية" : "Contact support about this policy or your privacy"}
              </a>
            </p>
          </div>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
