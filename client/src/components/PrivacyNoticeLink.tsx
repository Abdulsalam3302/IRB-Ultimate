import { useT } from "@/contexts/LanguageContext";

// Keep the current form, edits and consent state intact while the applicant reads the notice.
export function PrivacyNoticeLink() {
  const { lang } = useT();
  return (
    <a
      className="font-medium text-foreground underline underline-offset-4"
      href="/resources/guideline/privacy-policy"
      target="_blank"
      rel="noopener noreferrer"
    >
      {lang === "ar"
        ? "إشعار الخصوصية ومشاركة البيانات (يفتح في علامة تبويب جديدة)"
        : "Privacy and data sharing (opens in a new tab)"}
    </a>
  );
}

export function DraftProcessingNotice() {
  const { lang } = useT();
  return (
    <p className="rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
      {lang === "ar"
        ? "يمكنك حفظ المسودة ومتابعة تعبئتها دون استخدام الذكاء الاصطناعي. عند طلب المساعدة، قد يعالج مزوّد خارجي نص المسودة خارج السعودية. استبعد أي بيانات شخصية أو سرية. عند التقديم، سنطلب موافقتك على الفحص الآلي للنسخة المقدّمة."
        : "You can save and continue without AI assistance. If you request it, an external provider may process draft text outside Saudi Arabia. Leave out personal and confidential details. At submission we ask for your consent to automatically screen that version."}{" "}
      <PrivacyNoticeLink />
    </p>
  );
}
