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
    <p className="text-xs text-muted-foreground">
      {lang === "ar"
        ? "مساعدة الذكاء الاصطناعي اختيارية. قد يعالج مزوّد خارجي نص المسودة خارج السعودية، فلا تكتب بيانات شخصية أو سرية."
        : "AI help is optional. An external provider may process the draft text outside Saudi Arabia, so leave out personal and confidential details."}{" "}
      <PrivacyNoticeLink />
    </p>
  );
}
