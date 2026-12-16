import { Info } from "lucide-react";
import { getPublicOffer } from "@shared/publicOffer";
import { useT } from "@/contexts/LanguageContext";

const mode = import.meta.env.VITE_IRB_INTAKE_MODE;
const offer = getPublicOffer(mode);

/** Platform scope notice. */
export function PlatformNotice() {
  const { t, lang } = useT();

  return (
    <div
      role="note"
      className="border-b border-forest-900/10 bg-cream-100/80 dark:bg-forest-950/40 px-4 py-2 text-center text-[12px] leading-relaxed text-ink-soft dark:text-foreground"
    >
      <div className="container flex items-start justify-center gap-2 max-w-4xl mx-auto">
        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-forest-700 dark:text-forest-100" aria-hidden />
        <span>{offer.formal
          ? offer.scope[lang]
          : offer.preparation
          ? lang === "ar"
            ? "يمكنك تقديم مسودة غير سرية للمراجعة الاستشارية. احذف بيانات المشاركين قبل الرفع. المراجعة الأخلاقية الرسمية وإصدار الشهادات بانتظار اعتماد اللجنة."
            : "Advisory submissions are open for non-confidential drafts. Remove participant details before uploading. Formal ethics review and certificates await committee authorization."
          : mode === "draft"
          ? lang === "ar"
            ? "إعداد المسودات فقط. التقديم الرسمي وإصدار الشهادات غير متاحين بعد. استخدم أمثلة غير سرية واحذف بيانات الأشخاص قبل الرفع أو استخدام الذكاء الاصطناعي الخارجي."
            : "Draft preparation only. Formal review and certificates are pending committee authorization. Use non-confidential examples and remove personal details before uploads or external AI assistance."
          : t("platform.notice")}</span>
      </div>
    </div>
  );
}
