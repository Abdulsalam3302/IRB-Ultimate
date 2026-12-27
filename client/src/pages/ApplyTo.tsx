import { useLocation, useParams } from "wouter";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Navbar } from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { getLoginUrl } from "@/const";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionMessages, institutionProblem, mainCommittee } from "@shared/institutions";

/** Where an institution's application link lands: its name and one button. */
export default function ApplyTo() {
  const { lang } = useT();
  const ar = lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const { id } = useParams<{ id: string }>();
  const committee = /^\d{1,9}$/.test(id ?? "") ? Number(id) : 0;
  const [, setLocation] = useLocation();
  const { isAuthenticated, loading } = useAuth();
  const options = trpc.institution.options.useQuery();
  const create = trpc.application.create.useMutation({ retry: false, onSuccess: (draft, input) => setLocation(
    input?.intakeChannel === "chatbot" ? `/chat-apply?id=${draft.id}`
      : `/apply/${draft.id}/${import.meta.env.VITE_IRB_INTAKE_MODE === "preparation" ? "stage1" : "declaration"}`) });
  const home = options.data?.find(option => option.id === committee);
  const start = (intakeChannel?: "chatbot") => { if (!create.isPending) create.mutate({ intakeChannel, institutionId: home?.id }); };
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container max-w-xl py-10">
        {loading || options.isLoading ? <Loader2 role="status" aria-label={say("Loading", "جارٍ التحميل")} className="mx-auto h-8 w-8 animate-spin text-primary" />
          : options.isError ? <div role="alert" className="space-y-3"><p>{say("Could not load this page.", "تعذّر تحميل الصفحة.")}</p><Button variant="outline" onClick={() => void options.refetch()}>{say("Try again", "إعادة المحاولة")}</Button></div>
          : <section className="rounded-2xl border bg-card p-6 space-y-5">
            {home ? <div className="space-y-1">
              <p className="text-sm text-muted-foreground">{say("Apply for ethics review to", "طلب مراجعة أخلاقية لدى")}</p>
              <h1 className="text-2xl font-bold break-words">{ar ? home.nameAr || home.name : home.name}</h1>
              {home.committeeName && <p className="break-words text-muted-foreground" dir="auto">{home.committeeName}</p>}
            </div> : <div className="space-y-2">
              <h1 className="text-xl font-semibold">{mainCommittee[ar ? "ar" : "en"]}</h1>
              <p role="status">{institutionMessages.committeeInactive[ar ? "ar" : "en"]}</p>
            </div>}
            {isAuthenticated ? <div className="grid gap-3">
              <Button size="lg" className="h-12" disabled={create.isPending} onClick={() => start()}>{create.isPending && <Loader2 aria-hidden className="animate-spin" />}{say("Start application", "ابدأ الطلب")}</Button>
              <Button size="lg" variant="outline" className="h-auto min-h-12 whitespace-normal" disabled={create.isPending} onClick={() => start("chatbot")}>{say("Start with the AI assistant", "ابدأ مع مساعد الذكاء الاصطناعي")}</Button>
            </div> : <Button asChild size="lg" className="h-12 w-full"><a href={getLoginUrl(home ? `/apply-to/${home.id}` : "/dashboard")}>{say("Sign in to apply", "سجّل الدخول للتقديم")}</a></Button>}
            {create.isError && <p role="alert" className="text-sm text-destructive">{create.error.data?.code === "TOO_MANY_REQUESTS"
              ? say("You have too many open drafts. Continue one from your dashboard.", "لديك مسودات كثيرة. أكمل إحداها من لوحة التحكم.") : institutionProblem(create.error, ar)}</p>}
          </section>}
      </main>
    </div>
  );
}
