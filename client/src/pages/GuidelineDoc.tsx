import { Navbar } from "@/components/Navbar";
import { Stamp } from "@/components/design/Stamp";
import { useT } from "@/contexts/LanguageContext";
import { useLocation, useParams } from "wouter";
import { ethicsReferences } from "@shared/ethicsReferences";
import { getGuidelineBySlug } from "@shared/guidelineDocs";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { SiteFooter } from "@/components/design/SiteFooter";

const ncbeRegulations = "https://ncbe.kacst.gov.sa/media/vxjktjtv/اللائحة-التنفيذية-لنظام-أخلاقيات-البحث-على-المخلوقات-الحية.pdf";

export default function GuidelineDoc() {
  const { slug } = useParams<{ slug: string }>();
  const [, setLocation] = useLocation();
  const { t, lang } = useT();
  const isAr = lang === "ar";
  const doc = slug ? getGuidelineBySlug(slug) : undefined;

  if (!doc) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar showBack backTo="/resources" backLabel={t("nav.resources")} />
        <div className="container py-16 max-w-2xl mx-auto text-center">
          <h1 className="font-display text-2xl font-bold text-foreground mb-4">
            {isAr ? "المستند غير موجود" : "Document not found"}
          </h1>
          <Button onClick={() => setLocation("/resources")}>{t("nav.resources")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo="/resources" backLabel={t("nav.resources")} />

      <div className="container py-10 max-w-3xl mx-auto">
        <Button variant="ghost" size="sm" className="mb-4 -ms-2" onClick={() => setLocation("/resources")}>
          <ArrowLeft className="h-4 w-4 me-1 rtl:rotate-180" aria-hidden /> {t("nav.resources")}
        </Button>
        <Stamp>{t("resources.guidelines")}</Stamp>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-foreground mt-3 leading-tight">
          {isAr ? doc.titleAr : doc.titleEn}
        </h1>
        <p className="text-muted-foreground mt-3 leading-relaxed">{isAr ? doc.descAr : doc.descEn}</p>

        <aside className="mt-5 rounded-lg border p-4 text-sm leading-relaxed">
          {doc.slug === "privacy-policy" ? (
            <>
              <p>
                {isAr
                  ? "لا تشارك بيانات المشاركين أو السجلات الطبية أو المواد السرية. للاستفسار عن معالجة بياناتك أو ممارسة حقوقك، تواصل معنا دون إرفاق أي بيانات بحثية."
                  : "Keep participant data, medical records and confidential material off the platform. For questions or requests about your personal data, contact us without attaching study information."}
              </p>
              <div className="mt-3 flex flex-wrap gap-4">
                <a href="/support" className="underline underline-offset-4">
                  {isAr ? "طلب متعلق بالخصوصية" : "Make a privacy request"}
                </a>
                <a href="mailto:committee@irb-sa.org" dir="ltr" className="underline underline-offset-4">
                  committee@irb-sa.org
                </a>
              </div>
            </>
          ) : (
            <p>
              {isAr
                ? "هذا دليل للإعداد فقط. راجع النصوص الرسمية والمتطلبات الحالية وقرارات اللجنة المختصة قبل تطبيقه على دراستك."
                : "Use this guide to prepare your application. Check the official sources, current requirements and your committee’s instructions before applying them to your study."}
            </p>
          )}
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
            {doc.slug !== "privacy-policy" && (
              <li>
                <a href={ncbeRegulations} rel="noopener noreferrer" target="_blank" className="underline underline-offset-4">
                  {isAr ? "اللائحة التنفيذية لنظام أخلاقيات البحث على المخلوقات الحية" : "NCBE implementing regulations (Arabic PDF)"}
                </a>
              </li>
            )}
            {ethicsReferences
              .filter(ref => doc.slug === "privacy-policy"
                ? ref.id === "pdpl"
                : ["ncbe", "pdpl", "helsinki", "ich"].includes(ref.id))
              .map(ref => (
                <li key={ref.id}>
                  <a href={ref.url} rel="noopener noreferrer" target="_blank" className="underline underline-offset-4">
                    {ref.title[isAr ? 1 : 0]}
                  </a>
                </li>
              ))}
          </ul>
        </aside>
        <div className="mt-10 space-y-10">
          {doc.sections.map((section, i) => (
            <section key={i}>
              <h2 className="font-display text-xl font-semibold text-foreground mb-3">
                {isAr ? section.titleAr : section.titleEn}
              </h2>
              <div className="space-y-3 text-[15px] text-muted-foreground leading-relaxed">
                {(isAr ? section.bodyAr : section.bodyEn).map((p, j) => (
                  <p key={j}>{p}</p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
