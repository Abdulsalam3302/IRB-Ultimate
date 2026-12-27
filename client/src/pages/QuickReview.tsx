import { useState } from "react";
import { ExternalLink, Files, Loader2 } from "lucide-react";
import { Link, useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { DecisionBar, type Outcome } from "@/components/DecisionBar";
import { DecisionReceipt, NextStudy } from "@/components/DecisionReceipt";
import { AiResult, CategoryChip, StudyBrief, Waited } from "@/components/DecisionSummary";
import { Navbar } from "@/components/Navbar";
import { StaffMfaNotice } from "@/components/StaffMfaNotice";
import { Button } from "@/components/ui/button";
import { useT } from "@/contexts/LanguageContext";
import { getLoginUrl } from "@/const";
import { decisionProblem, type DecisionCard } from "@/lib/decision";
import { trpc } from "@/lib/trpc";

/** One study, one screen, one tap. */
export default function QuickReview() {
  const { id } = useParams<{ id: string }>();
  const applicationId = /^[1-9]\d{0,9}$/.test(id ?? "") ? Number(id) : 0;
  const { user, loading, isAuthenticated } = useAuth();
  const ar = useT().lang === "ar";
  if (loading) return <Centered busy label={ar ? "جارٍ التحميل" : "Loading"} />;
  if (!isAuthenticated) return (
    <Centered label={ar ? "سجّل الدخول لمراجعة هذه الدراسة." : "Sign in to review this study."}>
      <Button className="h-12" onClick={() => { window.location.href = getLoginUrl(); }}>{ar ? "تسجيل الدخول" : "Sign in"}</Button>
    </Centered>
  );
  if (user?.staffMfaRequired && user.authLevel !== "aal2") return <StaffMfaNotice />;
  if (!applicationId) return <Shell><Notice /></Shell>;
  return <Review key={applicationId} id={applicationId} admin={user?.role === "admin"} />;
}

function Centered({ label, busy, children }: { label: string; busy?: boolean; children?: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <p role="status" className="flex items-center gap-2">{busy && <Loader2 aria-hidden className="size-5 animate-spin" />}{label}</p>
      {children}
    </main>
  );
}
function Shell({ children, bar }: { children: React.ReactNode; bar?: React.ReactNode }) {
  const ar = useT().lang === "ar";
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {bar && <a href="#decision-bar" className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-background focus:p-3 focus:shadow">
        {ar ? "انتقل إلى القرار" : "Skip to the decision"}
      </a>}
      <Navbar notice={false} showBack backTo="/reviews" backLabel={ar ? "القائمة" : "All waiting"} />
      <main className="container mx-auto w-full max-w-3xl flex-1 space-y-4 py-5">{children}</main>
      {bar}
    </div>
  );
}
function Notice({ children }: { children?: React.ReactNode }) {
  const ar = useT().lang === "ar";
  return <div role="alert" className="rounded-xl border bg-card p-4">{children ?? (ar ? "هذا الرابط غير صحيح." : "This link is not valid.")}</div>;
}

function Review({ id, admin }: { id: number; admin: boolean }) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const query = trpc.decide.card.useQuery({ applicationId: id }, {
    enabled: !outcome, retry: false, gcTime: 0, refetchInterval: 12_000,
  });
  const queue = trpc.decide.queue.useQuery({}, { retry: false, gcTime: 0, refetchInterval: 30_000 });
  // An ordinary member can open the full file only when the server allows it.
  // Offer the links then, instead of a link that leads to a refusal.
  const full = trpc.application.getById.useQuery({ id }, {
    enabled: !outcome && query.data?.open === true && query.data.level === "member", retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const others = queue.data?.entries.filter(entry => entry.id !== id) ?? [];
  const next = queue.data && <NextStudy entry={others[0]} waiting={others.length} />;

  if (outcome) return (
    <Shell>
      {withdrawn
        ? <p role="status" className="text-lg font-semibold">{l("Approval withdrawn. The certificate is no longer valid.", "سُحبت الموافقة ولم تعد الشهادة سارية.")}</p>
        : <DecisionReceipt id={id} outcome={outcome} admin={admin} onWithdrawn={() => setWithdrawn(true)} />}
      {next}
    </Shell>
  );
  if (query.isError) {
    const refused = ["FORBIDDEN", "NOT_FOUND"].includes(query.error.data?.code ?? "");
    return (
      <Shell>
        <Notice>
          <p>{refused ? decisionProblem(query.error, ar) : l("Could not load this study.", "تعذّر تحميل الدراسة.")}</p>
          {!refused && <Button className="mt-3" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>{l("Try again", "إعادة المحاولة")}</Button>}
        </Notice>
        {refused && next}
      </Shell>
    );
  }
  if (!query.data) return <Centered busy label={l("Loading the study", "جارٍ تحميل الدراسة")} />;
  if (!query.data.open) return (
    <Shell>
      <div role="status" data-settled className="space-y-1">
        <h1 className="text-xl font-semibold">{unconfirmed
          ? l("This one is settled", "حُسم هذا الطلب")
          : l("Someone has already taken care of this one", "تولّى زميل هذا الطلب")}</h1>
        <p className="text-sm text-muted-foreground">
          <bdi>#{id}</bdi> {unconfirmed
            ? l("has a saved result, although the connection dropped. There is no need to repeat it.", "له نتيجة محفوظة رغم انقطاع الاتصال. لا داعي لتكرار القرار.")
            : l("no longer needs a decision. Thank you for coming.", "لم يعد بحاجة إلى قرار. شكرًا لحضورك.")}
          {admin && <> <Link className="text-primary underline underline-offset-4" href={`/application/${id}`}>{l("See the record", "عرض السجل")}</Link></>}
        </p>
      </div>
      {next}
    </Shell>
  );
  const card = query.data;
  const readable = card.level !== "member" || full.isSuccess;
  return (
    <Shell bar={<DecisionBar key={`${card.round}-${card.revision}`} card={card} onOutcome={setOutcome} onUnconfirmed={() => setUnconfirmed(true)} />}>
      <StudyHeader card={card} ar={ar} />
      <AiResult card={card} ar={ar} />
      <StudyBrief card={card} ar={ar} />
      {readable && <div className="flex flex-wrap gap-2 text-sm">
        <Button asChild variant="outline"><a href={`/application/${id}`} target="_blank" rel="noopener noreferrer">
          <ExternalLink aria-hidden />{l("Full application", "الطلب كاملًا")}
        </a></Button>
        <Button asChild variant="outline"><a href={`/application/${id}#files`} target="_blank" rel="noopener noreferrer">
          <Files aria-hidden />{l("Files", "الملفات")}
        </a></Button>
      </div>}
      {card.votes.mine && next}
    </Shell>
  );
}

function StudyHeader({ card, ar }: { card: DecisionCard; ar: boolean }) {
  const { study } = card;
  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <CategoryChip category={card.category} ar={ar} />
        <Waited since={card.submittedAt} ar={ar} />
        <bdi className="text-muted-foreground">#{card.id}</bdi>
        {card.round > 1 && <span className="text-muted-foreground">{ar ? "التقديم رقم" : "Submission"} {card.round}</span>}
      </div>
      <h1 className="text-xl font-bold leading-snug sm:text-2xl [overflow-wrap:anywhere]">
        <bdi>{study.title || (ar ? "دراسة بلا عنوان" : "Untitled study")}</bdi>
      </h1>
      <p className="text-sm [overflow-wrap:anywhere]">
        <bdi className="font-medium">{study.investigator}</bdi>{study.institution && <> · <bdi>{study.institution}</bdi></>}
        <span className="block text-muted-foreground">{ar ? "اللجنة" : "Committee"}: <bdi>{card.committee}</bdi></span>
      </p>
      {(!card.classified || card.categoryReason) && <p className="text-sm [overflow-wrap:anywhere]">
        {card.classified
          ? <><span className="text-muted-foreground">{ar ? "سبب التصنيف الآلي" : "Why the AI chose this path"}: </span><bdi>{card.categoryReason}</bdi></>
          : ar ? "لم يصنّف الذكاء الاصطناعي هذه الدراسة بعد. المسار الظاهر من اختيار الباحث." : "The AI has not classified this study yet. The path shown is the applicant's choice."}
      </p>}
    </header>
  );
}
