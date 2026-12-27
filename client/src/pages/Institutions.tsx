import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { Building2, CheckCircle, Clock, Loader2 } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Navbar } from "@/components/Navbar";
import { VerifyEmail } from "@/components/VerifyEmail";
import { SiteFooter } from "@/components/design/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getLoginUrl } from "@/const";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionFaqs, institutionMessages, institutionProblem, institutionTypes, type InstitutionType } from "@shared/institutions";

const panel = "rounded-2xl border bg-card shadow-sm p-5 md:p-8 space-y-5";
function useCopy() {
  const { lang } = useT();
  const ar = lang === "ar";
  return { ar, lang, say: (en: string, arabic: string) => ar ? arabic : en };
}

export default function Institutions() {
  const { t } = useT();
  const { say } = useCopy();
  const { isAuthenticated, loading } = useAuth();
  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo="/" backLabel={t("common.backHome")} />
      <main className="container max-w-6xl py-8 lg:py-16 grid lg:grid-cols-2 lg:grid-rows-[auto_1fr] gap-8 lg:gap-x-16 items-start">
        <div className="min-w-0">
          <p className="flex gap-2 items-center text-primary font-medium"><Building2 aria-hidden size={20} /> Digital IRB</p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight my-4">
            {say("Run your ethics committee here", "شغّل لجنة أخلاقيات البحث لديك هنا")}
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            {say("Open to institutions in Saudi Arabia and abroad. Your researchers apply to you, your own members decide, and every decision is recorded.",
              "متاح للجهات من داخل السعودية وخارجها. يتقدّم باحثوكم إليكم، ويقرّر أعضاء لجنتكم، ويُسجّل كل قرار.")}
          </p>
        </div>
        <div className="min-w-0 lg:row-span-2">
          {loading ? <Waiting /> : isAuthenticated ? <Account /> : (
            <section className={panel}>
              <h2 className="font-semibold text-xl">{say("Sign in to register your institution", "سجّل الدخول لتسجيل جهتك")}</h2>
              <p className="text-sm text-muted-foreground">{say("Use your work email. We bring you back here to fill a short form.", "استخدم بريدك المهني. سنعيدك إلى هنا لملء نموذج قصير.")}</p>
              <Button asChild size="lg" className="w-full h-12"><a href={getLoginUrl("/institutions")}>{say("Sign in or create an account", "تسجيل الدخول أو إنشاء حساب")}</a></Button>
            </section>
          )}
        </div>
        <div className="space-y-5">
          {institutionFaqs.map(faq => <div key={faq.qEn}>
            <h2 className="font-semibold">{say(faq.qEn, faq.qAr)}</h2>
            <p className="text-sm text-muted-foreground leading-relaxed mt-1">{say(faq.aEn, faq.aAr)}</p>
          </div>)}
          <Link href="/resources#international" className="inline-block py-2 text-sm font-medium text-primary underline underline-offset-4">
            {say("Planning an international study? Check site requirements", "تخطّطون لدراسة دولية؟ تحقّقوا من متطلبات كل موقع")}
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function Waiting() {
  const { say } = useCopy();
  return <div role="status" className={panel}><Loader2 aria-hidden className="mx-auto h-6 w-6 animate-spin text-primary" /><span className="sr-only">{say("Loading", "جارٍ التحميل")}</span></div>;
}

/** One panel for the signed-in person: their committee, their waiting request, or the form. */
function Account() {
  const { ar, say } = useCopy();
  const mine = trpc.institution.mine.useQuery(undefined, { retry: false });
  if (mine.isLoading) return <Waiting />;
  if (!mine.data) return (
    <div role="alert" className={panel}>
      <p>{say("We could not load your details.", "تعذّر تحميل بياناتك.")}</p>
      <Button variant="outline" onClick={() => void mine.refetch()}>{say("Try again", "إعادة المحاولة")}</Button>
    </div>
  );
  const { seat, requests, email } = mine.data;
  const nameOf = (row: { name: string; nameAr: string | null }) => ar ? row.nameAr || row.name : row.name;
  if (seat) return (
    <section className={panel}>
      <CheckCircle aria-hidden className="text-emerald-600" size={32} />
      <h2 className="font-semibold text-xl break-words">{nameOf(seat)}</h2>
      {seat.status === "active" ? <>
        <p>{seat.isSenior ? say("Your institution is active. You are a senior member.", "جهتك مفعّلة وأنت عضو أول فيها.") : say("You are a member of this committee.", "أنت عضو في هذه اللجنة.")}</p>
        <Button asChild size="lg" className="w-full h-12"><Link href={seat.isSenior ? "/institution" : "/reviews"}>{seat.isSenior ? say("Open your institution", "فتح صفحة الجهة") : say("Open your review list", "فتح قائمة المراجعة")}</Link></Button>
      </> : <p>{say("This institution is suspended. Contact support for help.", "هذه الجهة موقوفة. تواصل مع الدعم للمساعدة.")} <Link className="underline text-primary" href="/support">{say("Support", "الدعم")}</Link></p>}
    </section>
  );
  const waiting = requests.find(row => row.status === "pending");
  if (waiting) return (
    <div className="space-y-4">
      <section id="institution-request" role="status" tabIndex={-1} className={panel}>
        <Clock aria-hidden className="text-primary" size={32} />
        <h2 className="font-semibold text-xl">{say("Request received", "استلمنا طلبك")}</h2>
        <p className="break-words"><strong>{nameOf(waiting)}</strong></p>
        <p>{say("We are checking it now. You will get an email and a notification when it is activated.", "نراجعه الآن. سيصلك بريد وإشعار عند التفعيل.")}</p>
      </section>
      <VerifyEmail />
    </div>
  );
  const declined = requests[0]?.status === "rejected" ? requests[0] : null;
  return (
    <div className="space-y-4">
      {declined && <div role="status" className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-sm break-words">
        <p>{say("Your last request was not accepted: ", "لم يُقبل طلبك السابق: ")}<strong>{nameOf(declined)}</strong></p>
        {declined.note && <p className="mt-1" dir="auto">{declined.note}</p>}
      </div>}
      <RegistrationForm email={email ?? ""} onSent={async () => {
        await mine.refetch();
        requestAnimationFrame(() => document.getElementById("institution-request")?.focus());
      }} />
      <VerifyEmail />
    </div>
  );
}

export function RegistrationForm({ email, onSent }: { email: string; onSent: () => void | Promise<void> }) {
  const { lang, say, ar } = useCopy();
  const [error, setError] = useState("");
  const register = trpc.institution.register.useMutation({
    retry: false,
    onSuccess: () => onSent(),
    onError: cause => {
      setError(cause.data?.code === "BAD_REQUEST"
        ? say("Check the form. Use plain names without links, and a valid email and phone number.", "راجع النموذج. اكتب الأسماء دون روابط، وتأكّد من البريد ورقم الهاتف.")
        : institutionProblem(cause, ar));
      if (cause.message === institutionMessages.pendingExists.en) void onSent();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (register.isPending) return;
    setError("");
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    register.mutate({
      name: text("name"), nameAr: text("nameAr"), kind: text("kind") as InstitutionType, city: text("city"),
      committeeName: text("committeeName"), contactRole: text("contactRole"), contactEmail: text("contactEmail"),
      contactPhone: text("contactPhone"), ncbeReference: text("ncbeReference"),
    });
  }
  const field = (name: string, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-2 min-w-0">
      <Label htmlFor={`institution-${name}`}>{label}</Label>
      <Input id={`institution-${name}`} name={name} dir="auto" className="h-11 text-base" {...props} />
    </div>
  );
  return (
    <form className={panel} onSubmit={submit} aria-busy={register.isPending}>
      <h2 className="font-semibold text-xl">{say("Register your institution", "تسجيل الجهة")}</h2>
      {field("name", say("Institution name", "اسم الجهة"), { required: true, minLength: 2, maxLength: 200, autoComplete: "organization" })}
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-2 min-w-0">
          <Label htmlFor="institution-kind">{say("Type", "نوع الجهة")}</Label>
          <select id="institution-kind" name="kind" required defaultValue="" className="h-11 w-full rounded-md border border-input bg-background px-3 text-base">
            <option value="" disabled>{say("Choose", "اختر")}</option>
            {Object.entries(institutionTypes).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}
          </select>
        </div>
        {field("city", say("City", "المدينة"), { required: true, minLength: 2, maxLength: 120, autoComplete: "address-level2" })}
      </div>
      {field("committeeName", say("Committee name, as it should appear on certificates", "اسم اللجنة كما يظهر في الشهادات"), { required: true, minLength: 2, maxLength: 200 })}
      <div className="grid sm:grid-cols-2 gap-4">
        {field("contactRole", say("Your role", "صفتك الوظيفية"), { required: true, minLength: 2, maxLength: 140, autoComplete: "organization-title" })}
        {field("contactEmail", say("Work email", "البريد المهني"), { required: true, type: "email", dir: "ltr", maxLength: 254, autoComplete: "email", defaultValue: email })}
      </div>
      <details className="rounded-lg border px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">{say("More details (optional)", "تفاصيل إضافية (اختيارية)")}</summary>
        <div className="grid sm:grid-cols-2 gap-4 pt-4">
          {field("nameAr", say("Name in Arabic", "الاسم بالعربية"), { maxLength: 200, dir: "rtl" })}
          {field("contactPhone", say("Phone", "الهاتف"), { type: "tel", dir: "ltr", maxLength: 36, autoComplete: "tel" })}
          {field("ncbeReference", say("NCBE registration number", "رقم التسجيل لدى اللجنة الوطنية"), { maxLength: 200 })}
        </div>
      </details>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" className="w-full h-12" disabled={register.isPending}>
        {register.isPending && <Loader2 aria-hidden className="animate-spin" />}
        {say("Send request", "إرسال الطلب")}
      </Button>
      <p className="text-xs text-muted-foreground">
        {say("We use these details only to check and run your committee account.", "نستخدم هذه البيانات للتحقق من حساب لجنتكم وتشغيله فقط.")}{" "}
        <Link className="underline" href="/resources/guideline/privacy-policy">{say("Privacy", "الخصوصية")}</Link>
      </p>
    </form>
  );
}
