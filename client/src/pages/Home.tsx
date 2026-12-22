import { getPublicOffer } from "@shared/publicOffer";
import { getPlatformFaqs } from "@shared/platformFaqs";
import { Link } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { getLoginUrl } from "@/const";
import { useLocation } from "wouter";
import { LanguageToggle } from "@/components/LanguageToggle";
import { Logo } from "@/components/design/Logo";
import { Stamp } from "@/components/design/Stamp";
import { SiteFooter } from "@/components/design/SiteFooter";
import { useT } from "@/contexts/LanguageContext";
import {
  Shield, Brain, FileCheck, Users, ArrowRight,
  Target, Eye, Lightbulb, BarChart3, Globe,
  ChevronRight, Search, ArrowLeft, Check, Clock3, Scale, Zap, LogOut,
} from "lucide-react";

const offer = getPublicOffer(import.meta.env.VITE_IRB_INTAKE_MODE);
const faqs = getPlatformFaqs(offer.scope);

export default function Home() {
  const { isAuthenticated, logout } = useAuth();
  const [, setLocation] = useLocation();
  const { t, isRtl } = useT();

  const handleStartApplication = () => {
    if (isAuthenticated) {
      setLocation("/dashboard");
    } else {
      window.location.href = getLoginUrl();
    }
  };

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight;
  const ChevronIcon = isRtl ? ArrowLeft : ChevronRight;

  return (
    <div className="min-h-screen bg-cream-50 text-ink dark:bg-background dark:text-foreground">
      <nav className="sticky top-0 z-50 glass border-b border-forest-900/10">
        <div className="container flex flex-wrap min-h-16 items-center justify-between gap-x-2 gap-y-1 py-2">
          <Logo size={32} className={isAuthenticated ? "max-[419px]:[&>span]:hidden" : "max-[359px]:[&>span]:hidden"} />
          <div className="ms-auto flex items-center">
            <LanguageToggle />
          </div>
          <div className="order-last flex w-full items-center justify-center gap-1 border-t border-forest-900/10 pt-1 text-sm font-medium md:order-none md:w-auto md:gap-2 md:border-none md:pt-0">
            <Link href="/verify" className="inline-flex items-center gap-1 rounded-lg px-2 py-2 hover:bg-forest-900/5 md:px-3">
              <Search aria-hidden className="size-3.5 max-[379px]:hidden" /> {t("nav.verify")}
            </Link>
            <Link href="/resources" className="rounded-lg px-2 py-2 hover:bg-forest-900/5 md:px-3">
              {t("nav.resources")}
            </Link>
            <Link href="/about" className="rounded-lg px-2 py-2 hover:bg-forest-900/5 md:px-3">
              {t("nav.about")}
            </Link>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            {isAuthenticated ? (
              <>
                <Button size="sm" className="bg-forest-900 hover:bg-forest-800 text-cream-50" onClick={() => setLocation("/dashboard")}>
                  {t("nav.dashboard")} <ChevronIcon className="size-4 max-sm:hidden" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  title={t("nav.logout")}
                  aria-label={t("nav.logout")}
                  onClick={async () => { try { await logout(); window.location.href = "/"; } catch { toast.error(isRtl ? "تعذر تأكيد تسجيل الخروج. حاول مرة أخرى." : "Sign-out could not be confirmed. Please retry."); } }}
                >
                  <LogOut aria-hidden className="size-4" /> <span className="hidden lg:inline">{t("nav.logout")}</span>
                </Button>
              </>
            ) : (
              <Button size="sm" className="bg-forest-900 hover:bg-forest-800 text-cream-50" onClick={handleStartApplication}>
                {t("nav.login")} <ChevronIcon aria-hidden className="size-4" />
              </Button>
            )}
          </div>
        </div>
      </nav>

      {/* Hero — design v0.2 */}
      <section className="relative grain overflow-hidden bg-gradient-to-b from-white to-[#f6faf8] dark:from-background dark:to-card">
        <div className="absolute -end-40 -top-20 w-[640px] h-[640px] rounded-full bg-[radial-gradient(circle,rgba(16,185,129,0.10),transparent_60%)]" />
        <div className="container relative grid items-center gap-10 py-14 sm:py-20 lg:grid-cols-12 lg:py-28">
          <div className="min-w-0 lg:col-span-7">
            <Stamp className="max-sm:text-[11px] max-sm:tracking-[0.07em] rtl:tracking-normal rtl:font-sans rtl:text-sm dark:text-forest-100">{t("hero.badge")}</Stamp>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-forest-900 dark:text-forest-100 leading-[1.05] rtl:leading-snug rtl:font-sans mt-6">
              {t("hero.subtitle")}
            </h1>
            <p className="mt-6 text-lg text-ink-soft dark:text-foreground max-w-xl leading-relaxed">{t("hero.desc")}</p>
            <div className="mt-8 flex flex-col flex-wrap sm:flex-row gap-3">
              <Button size="lg" className="bg-forest-900 hover:bg-forest-800 text-cream-50 h-12 px-8" onClick={handleStartApplication}>
                {t("hero.apply")} <ArrowIcon className="ms-2 h-5 w-5" />
              </Button>
              <Button size="lg" variant="outline" className="h-12 px-8 ring-forest-900/15" onClick={() => setLocation("/verify")}>
                <Shield className="h-4 w-4 me-2" /> {t("hero.verify")}
              </Button>
            </div>
            <Link href="/resources#international" className="mt-4 inline-flex items-center gap-2 py-2 text-sm font-medium text-primary hover:underline underline-offset-4">
              <Globe aria-hidden className="h-4 w-4 shrink-0" />
              {isRtl ? "الدراسات الدولية • تحقّق من متطلبات كل موقع" : "International studies • Check site requirements"}
              <ArrowIcon aria-hidden className="h-4 w-4 shrink-0" />
            </Link>
            <div className="mt-4 flex flex-wrap gap-4 text-[12.5px] text-ink-muted dark:text-muted-foreground">
              {[t("footer.stamp.pdpl"), t("footer.stamp.nbceGuidelines"), t("footer.stamp.helsinki")].map(item => (
                <span key={item} className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-jade-600" /> {item}
                </span>
              ))}
            </div>
          </div>
          <figure className="min-w-0 lg:col-span-5">
            <div className="irb-card relative shadow-lift px-6 pt-10 pb-7 sm:p-8">
              <div className="absolute -top-4 start-2 sm:-start-4 z-10">
                <div className="seal dark:bg-white rtl:font-sans rtl:tracking-normal">{isRtl ? "نموذج توضيحي" : "Illustration only"}</div>
              </div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="font-mono text-[10.5px] tracking-[0.18em] rtl:tracking-normal rtl:font-sans rtl:text-sm uppercase text-ink-muted dark:text-muted-foreground">
                    {isRtl ? "شهادة موافقة IRB — نموذج توضيحي" : "Certificate of IRB approval — sample"}
                  </div>
                  <div dir="ltr" className="font-display text-lg sm:text-xl font-semibold text-forest-900 dark:text-forest-100 mt-1 num">IRB-SA-XXXX-00000</div>
                </div>
                <Logo size={36} className="shrink-0 rounded-md bg-white" withText={false} />
              </div>
              <div className="hair h-px my-5" />
              <dl className="grid grid-cols-[2fr_3fr] sm:grid-cols-2 gap-y-2 text-[12.5px]">
                <dt className="text-ink-muted dark:text-muted-foreground">{isRtl ? "القرار" : "Decision"}</dt>
                <dd className="text-jade-700 dark:text-jade-400 font-semibold flex items-center gap-1">
                  <Clock3 aria-hidden className="h-3.5 w-3.5" /> {isRtl ? "بانتظار المراجعة" : "Awaiting review"}
                </dd>
                <dt className="text-ink-muted dark:text-muted-foreground">{isRtl ? "صاحب القرار" : "Decision maker"}</dt>
                <dd className="text-forest-900 dark:text-forest-100 font-medium">{isRtl ? "اللجنة البشرية المختصة" : "Responsible human committee"}</dd>
              </dl>
            </div>
            <figcaption className="mt-4 text-sm font-medium text-ink-soft dark:text-foreground leading-relaxed text-center px-2">
              {offer.preparation
                ? isRtl
                  ? "نستقبل المسودات غير السرية للاستشارة فقط إلى حين اعتماد اللجنة للتقديم الرسمي وإصدار الشهادات."
                  : "We offer advisory review of non-confidential drafts only while formal intake and certificate issuance await committee authorization."
                : isRtl ? offer.scope.ar : offer.scope.en}
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="container py-8" data-testid="service-highlights">
        <dl className="grid grid-cols-1 rounded-2xl border border-forest-900/25 bg-card shadow-sm sm:grid-cols-2 lg:grid-cols-4 dark:border-forest-100/30">
          {[
            { title: t("stats.target"), description: t("stats.targetDesc"), Icon: Clock3 },
            { title: t("stats.ai"), description: t("stats.aiDesc"), Icon: Brain },
            { title: t("stats.committee"), description: t("stats.committeeDesc"), Icon: Users },
            { title: t("stats.digital"), description: t("stats.digitalDesc"), Icon: FileCheck },
          ].map(({ title, description, Icon }, index) => (
            <div key={title} className={`px-6 py-6 border-forest-900/15 dark:border-forest-100/20 ${index ? "border-t sm:border-t-0 lg:border-s" : ""} ${index > 1 ? "sm:border-t lg:border-t-0" : ""} ${index % 2 ? "sm:border-s" : ""}`}>
              <dt className="flex items-center gap-2 font-display text-2xl font-bold text-forest-900 dark:text-forest-100">
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                {title}
              </dt>
              <dd className="mt-1 text-sm text-ink-soft dark:text-muted-foreground">{description}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Vision, Mission, Aim — Apple-style cards */}
      <section className="py-24 bg-card border-y">
        <div className="container">
          <div className="grid md:grid-cols-3 gap-8">
            {[
              { icon: Eye, titleKey: "vision.title", textKey: "vision.text" },
              { icon: Target, titleKey: "mission.title", textKey: "mission.text" },
              { icon: Lightbulb, titleKey: "aim.title", textKey: "aim.text" },
            ].map((item, i) => (
              <div key={i} className="apple-card p-8 text-center">
                <div className="h-14 w-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-6 transition-apple group-hover:bg-primary/15">
                  <item.icon className="h-7 w-7 text-primary" />
                </div>
                <h3 className="text-xl font-bold mb-3 tracking-tight">{t(item.titleKey)}</h3>
                <p className="text-muted-foreground leading-relaxed">{t(item.textKey)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features — Apple-style grid */}
      <section className="py-24">
        <div className="container">
          <div className="text-center mb-16">
            <Stamp className="mb-4 dark:text-forest-100">{t("features.title")}</Stamp>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{t("features.title")}</h2>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              { icon: Brain, titleKey: "features.ai.title", descKey: "features.ai.desc" },
              { icon: Zap, titleKey: "features.fast.title", descKey: "features.fast.desc" },
              { icon: Users, titleKey: "features.secure.title", descKey: "features.secure.desc" },
              { icon: FileCheck, titleKey: "features.digital.title", descKey: "features.digital.desc" },
              { icon: BarChart3, titleKey: "features.analytics.title", descKey: "features.analytics.desc" },
              { icon: Globe, titleKey: "features.vision.title", descKey: "features.vision.desc" },
            ].map((f, i) => (
              <div key={i} className="apple-card group p-6">
                <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center mb-5 group-hover:bg-primary/15 transition-apple">
                  <f.icon className="h-5.5 w-5.5 text-primary" />
                </div>
                <h3 className="font-semibold text-lg mb-2 tracking-tight">{t(f.titleKey)}</h3>
                <p className="text-muted-foreground text-sm leading-relaxed">{t(f.descKey)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works — magazine layout */}
      <section id="how-it-works" className="py-20 container">
        <div className="grid lg:grid-cols-12 gap-8 mb-10">
          <div className="lg:col-span-4">
            <Stamp className="dark:text-forest-100">{t("how.title")}</Stamp>
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-forest-900 dark:text-forest-100 mt-4 leading-tight">
              {isRtl ? "أربع محطات. بلا ورق." : "Four checkpoints. Zero paper."}
            </h2>
          </div>
          <p className="lg:col-span-7 lg:col-start-6 text-ink-soft dark:text-muted-foreground leading-relaxed self-end">
            {t("mission.text")}
          </p>
        </div>
        <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {offer.steps.map(([titleEn, titleAr, bodyEn, bodyAr], i) => {
            const Icon = [FileCheck, Brain, Scale, Check][i];
            return (
              <li key={titleEn} className="irb-card p-6 flex flex-col gap-3 relative overflow-hidden">
                <div className="absolute -end-4 -top-6 font-display font-bold text-7xl text-forest-900/[0.04] num pointer-events-none">
                  {String(i + 1).padStart(2, "0")}
                </div>
                <span className="w-10 h-10 rounded-lg bg-forest-50 text-forest-900 flex items-center justify-center">
                  <Icon className="h-5 w-5" />
                </span>
                <h3 className="font-display text-lg font-bold text-forest-900 dark:text-forest-100">{isRtl ? titleAr : titleEn}</h3>
                <p className="text-[13.5px] text-ink-soft dark:text-muted-foreground leading-relaxed flex-1">{isRtl ? bodyAr : bodyEn}</p>
              </li>
            );
          })}
        </ol>
      </section>

      {/* CTA — Apple-style clean */}
      <section className="py-24 bg-card border-t">
        <div className="container text-center">
          <div className="max-w-2xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight mb-5">
              {t("hero.cta.title")}
            </h2>
            <p className="text-muted-foreground text-lg max-w-xl mx-auto mb-10 leading-relaxed">
              {t("hero.cta.desc")}
            </p>
            <Button size="lg" className="bg-forest-900 hover:bg-forest-800 text-cream-50 text-base px-10 h-13 shadow-lg" onClick={handleStartApplication}>
              {t("hero.apply")} <ArrowIcon className="ms-2 h-5 w-5" />
            </Button>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
              <Link href="/resources/guideline/irb-application-checklist" className="inline-flex items-center gap-2 font-medium text-primary hover:underline">
                {isRtl ? "افتح قائمة التحقق الكاملة" : "Open the full checklist"} <ArrowIcon aria-hidden className="h-4 w-4" />
              </Link>
              <Link href="/institutions" className="inline-flex items-center gap-2 font-medium text-primary hover:underline">
                {isRtl ? "للجهات · طلب المشاركة في مبادرة Digital IRB" : "For institutions · Apply to Digital IRB"}
                <ArrowIcon aria-hidden className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="container py-16 max-w-4xl" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="text-3xl font-bold mb-6">{isRtl ? "أسئلة شائعة" : "Common questions"}</h2>
        <div className="space-y-4">{faqs.map(faq => <details key={faq.qEn} className="rounded-xl border p-5 bg-card"><summary className="cursor-pointer font-semibold">{isRtl ? faq.qAr : faq.qEn}</summary><p className="mt-3 text-ink-soft dark:text-muted-foreground leading-relaxed">{isRtl ? faq.aAr : faq.aEn}</p></details>)}</div>
        <p className="mt-6 text-sm"><Link href="/policy" className="underline">{t("nav.policy")}</Link> · <Link href="/resources/guideline/privacy-policy" className="underline">{t("footer.privacy")}</Link> · <Link href="/support" className="underline">{t("nav.support")}</Link></p>
      </section>
      <SiteFooter />
    </div>
  );
}
