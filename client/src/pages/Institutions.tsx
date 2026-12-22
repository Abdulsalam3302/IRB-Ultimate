import { useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { Building2, CheckCircle, Loader2 } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { SiteFooter } from "@/components/design/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionFaqs, institutionTypes, participationInterests } from "@shared/institutions";

export default function Institutions() {
  const { lang, t, isRtl } = useT();
  const copy = (en: string, ar: string) => isRtl ? ar : en;
  const application = trpc.support.create.useMutation({ retry: false, gcTime: 0 });
  const pending = useRef(false);
  const [reference, setReference] = useState<number>();
  const [error, setError] = useState("");
  const selectStyle = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || reference) return;
    pending.current = true;
    setError("");
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const kind = text("kind") as keyof typeof institutionTypes;
    const interest = text("interest") as keyof typeof participationInterests;
    try {
      if (!Object.hasOwn(institutionTypes, kind) || !Object.hasOwn(participationInterests, interest) || !data.has("consent")) {
        setError(copy("Complete the required fields.", "يرجى استكمال الحقول المطلوبة."));
        return;
      }
      const result = await application.mutateAsync({
        category: "institution", institution: text("institution"), kind,
        name: text("name"), role: text("role"), email: text("email"),
        language: lang, interest, consent: true, website: text("website"),
      });
      setReference(result.id);
      application.reset();
      requestAnimationFrame(() => document.getElementById("institution-success")?.focus());
    } catch (cause) {
      const code = (cause as { data?: { code?: string } })?.data?.code;
      setError(code === "TOO_MANY_REQUESTS"
        ? copy("Too many requests. Please wait an hour before trying again.", "تجاوزت حد الطلبات. يرجى الانتظار ساعة قبل إعادة المحاولة.")
        : code === "BAD_REQUEST"
          ? copy("Check your work email and use plain names and job titles without links or numbers.", "راجع بريدك المهني واكتب الاسم والصفة دون روابط أو أرقام.")
          : copy("We could not confirm receipt. Contact support before sending again.", "تعذّر تأكيد الاستلام. تواصل مع الدعم قبل الإرسال مجدداً."));
    } finally {
      pending.current = false;
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo="/" backLabel={t("common.backHome")} />
      <main className="container max-w-6xl py-12 lg:py-20 grid lg:grid-cols-2 gap-10 lg:gap-16 items-start">
        <section>
          <p className="flex gap-2 items-center text-primary font-medium"><Building2 aria-hidden size={20} /> Digital IRB</p>
          <h1 className="font-display text-4xl font-semibold tracking-tight my-5">
            {copy("Apply for institutional participation", "طلب المشاركة المؤسسية")}
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            {copy("We welcome inquiries from institutions in Saudi Arabia and abroad. Tell us where your team works and whether you want to try the platform, arrange training or discuss collaboration.",
              "نرحّب باستفسارات الجهات من داخل السعودية وخارجها. اذكروا بلد الجهة وما يهمّكم من تجربة المنصة أو التدريب أو بحث فرص التعاون.")}
          </p>
          <Link href="/resources#international" className="mt-3 inline-block py-2 text-sm font-medium text-primary underline underline-offset-4">
            {copy("Planning an international study? Check site requirements", "تخطّطون لدراسة دولية؟ تحقّقوا من متطلبات كل موقع")}
          </Link>
          <div className="mt-8 space-y-5">
            {institutionFaqs.map(faq => <div key={faq.qEn}>
              <h2 className="font-semibold">{copy(faq.qEn, faq.qAr)}</h2>
              <p className="text-sm text-muted-foreground leading-relaxed mt-1">{copy(faq.aEn, faq.aAr)}</p>
            </div>)}
          </div>
        </section>

        {reference ? (
          <section id="institution-success" role="status" tabIndex={-1} className="rounded-2xl border p-7 bg-card space-y-4">
            <CheckCircle className="text-emerald-600" size={36} aria-hidden />
            <h2 className="text-2xl font-semibold">{copy("Participation request received", "استلمنا طلب المشاركة")}</h2>
            <p>{copy("Your reference", "رقمك المرجعي")} <bdi className="font-mono font-bold">DIRB-{reference}</bdi></p>
            <p>{copy("Keep this reference for follow-up. Your request is awaiting staff review. No partnership or access has been granted.",
              "احتفظ بالرقم للمتابعة. طلبك بانتظار مراجعة الفريق. لم تُعتمد شراكة ولم تُمنح صلاحيات.")}</p>
            <Link className="inline-block underline" href="/support">{t("nav.support")}</Link>
          </section>
        ) : (
          <form className="rounded-2xl border bg-card shadow-sm p-5 md:p-8 space-y-5" onSubmit={submit} aria-busy={application.isPending}>
            <h2 className="font-semibold text-xl">{copy("Institution and contact details", "معلومات الجهة وممثلها")}</h2>
            <p className="text-sm text-muted-foreground">{copy("All fields are required. Provide only professional contact information.",
              "جميع الحقول مطلوبة. استخدم بيانات التواصل المهنية فقط.")}</p>
            <div className="space-y-2">
              <Label htmlFor="institution">{copy("Institution name", "اسم الجهة")}</Label>
              <Input id="institution" name="institution" required autoComplete="organization" dir="auto" minLength={2} maxLength={140} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="kind">{copy("Institution type", "نوع الجهة")}</Label>
              <select id="kind" name="kind" className={selectStyle} required defaultValue="">
                <option value="" disabled>{copy("Choose a type", "اختر نوع الجهة")}</option>
                {Object.entries(institutionTypes).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="interest">{copy("Participation interest", "مجال المشاركة")}</Label>
              <select id="interest" name="interest" className={selectStyle} required defaultValue="">
                <option value="" disabled>{copy("Choose a focus", "اختر مجال الاهتمام")}</option>
                {Object.entries(participationInterests).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}
              </select>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">{copy("Your name", "اسمك")}</Label>
                <Input id="name" name="name" required autoComplete="name" dir="auto" minLength={2} maxLength={140} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="role">{copy("Job title", "المسمى الوظيفي")}</Label>
                <Input id="role" name="role" required autoComplete="organization-title" dir="auto" minLength={2} maxLength={100} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">{copy("Work email", "البريد الإلكتروني المهني")}</Label>
              <Input id="email" name="email" type="email" required autoComplete="email" dir="ltr" maxLength={254} />
            </div>
            <input hidden type="text" name="website" autoComplete="off" tabIndex={-1} />
            <label className="flex items-start gap-3 text-sm leading-relaxed">
              <input type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" required name="consent" />
              {copy("I am authorized to make this inquiry. I agree that the team may store these details and contact me about this request.",
                "أنا مخوّل بتقديم هذا الاستفسار وأوافق على حفظ هذه البيانات وتواصل الفريق معي بخصوص هذا الطلب.")}
            </label>
            <div className="flex gap-4 text-sm underline">
              <Link href="/resources/guideline/privacy-policy" target="_blank" rel="noopener noreferrer">{t("footer.privacy")}</Link>
              <Link href="/support">{t("nav.support")}</Link>
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" size="lg" disabled={application.isPending}>
              {application.isPending && <Loader2 aria-hidden className="animate-spin" />}
              {copy("Send participation request", "إرسال طلب المشاركة")}
            </Button>
          </form>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
