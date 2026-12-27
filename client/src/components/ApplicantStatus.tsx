import { CheckCircle2, Clock, Download, Undo2, XCircle } from "lucide-react";
import { Link } from "wouter";
import { decisionRouteLabel } from "@shared/decisionRoutes";
import { verificationNumber } from "@shared/verification";
import { Button } from "@/components/ui/button";
import { useT } from "@/contexts/LanguageContext";
import { elapsed, minutesWaiting } from "@/lib/decision";

type Mine = {
  id: number; status: string; submittedAt: Date | null; humanDecisionAt: Date | null; approvedAt: Date | null; irbNumber: string | null;
  decisionVerified?: boolean; decisionMethod?: string | null; decisionCommittee?: string | null; retractionReason?: string | null;
};
/** Where a study stands, in words an applicant uses. */
export function applicantState(app: Pick<Mine, "status" | "submittedAt" | "humanDecisionAt" | "decisionVerified">) {
  if (["submitted", "under_review", "pending_admin"].includes(app.status)) return app.submittedAt ? "review" as const : null;
  if (app.status === "resubmission_required") return "changes" as const;
  if (!app.decisionVerified || !app.humanDecisionAt) return null;
  return app.status === "approved" ? "approved" as const : app.status === "retracted" ? "withdrawn" as const
    : ["rejected", "permanently_rejected"].includes(app.status) ? "rejected" as const : null;
}
export const promiseMinutes = 24 * 60;

/** The promise in one line. Honest when it is missed. */
export function promiseText(submittedAt: Date | string | null, ar: boolean, now = Date.now()) {
  const waited = minutesWaiting(submittedAt, now);
  if (waited === null || waited < promiseMinutes) return ar
    ? "ستصلك الإجابة خلال ٢٤ ساعة، وغالبًا قبل ذلك."
    : "You will have an answer within 24 hours, often much sooner.";
  return ar
    ? "تأخرنا عن ٢٤ ساعة ونعتذر لك. راسل الدعم مع ذكر رقم طلبك وسنتابعه."
    : "This is taking longer than the 24 hours we promised. We are sorry. Write to support with your application number and we will follow up.";
}

export function ApplicantStatus({ app }: { app: Mine }) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const state = applicantState(app);
  if (!state) return null;
  const waited = minutesWaiting(app.submittedAt);
  const number = verificationNumber(app.irbNumber ?? "");
  const [Icon, tone, title] = {
    review: [Clock, "border-sky-300 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40", l("We have your study. It is being reviewed", "استلمنا دراستك وهي قيد المراجعة")],
    changes: [Undo2, "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40", l("Please make a few changes", "نحتاج إلى بعض التعديلات")],
    approved: [CheckCircle2, "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40", l("Your study is approved", "تمت الموافقة على دراستك")],
    rejected: [XCircle, "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40", l("Your study was not approved", "لم تتم الموافقة على دراستك")],
    withdrawn: [XCircle, "border-orange-300 bg-orange-50 dark:border-orange-900 dark:bg-orange-950/40", l("This approval was withdrawn", "سُحبت هذه الموافقة")],
  }[state] as [typeof Clock, string, string];
  const decided = [app.decisionCommittee, decisionRouteLabel(app.decisionMethod, ar)].filter(Boolean);
  return (
    <section aria-labelledby="applicant-status" data-applicant-status={state} className={`mb-6 space-y-3 rounded-xl border p-4 text-sm sm:p-5 ${tone}`}>
      <h2 id="applicant-status" className="flex items-center gap-2 text-lg font-semibold"><Icon aria-hidden className="size-5 shrink-0" />{title}</h2>
      {state === "review" && <>
        <p>{promiseText(app.submittedAt, ar)}</p>
        <p className="text-foreground/75">{waited !== null && <>{l("Sent", "أُرسلت")} {ar ? `منذ ${elapsed(waited, true)}` : `${elapsed(waited, false)} ago`}. </>}
          {l("We will tell you here and by email. You do not need to do anything now.", "سنخبرك هنا وبالبريد. لا يلزمك أي إجراء الآن.")}</p>
        {waited !== null && waited >= promiseMinutes && <Button asChild size="sm" variant="outline"><Link href="/support">{l("Write to support", "مراسلة الدعم")}</Link></Button>}
      </>}
      {state === "rejected" && <p>{l("The reason is below. You can ask for an independent look once.", "السبب أدناه. يمكنك طلب مراجعة مستقلة مرة واحدة.")}</p>}
      {state === "withdrawn" && <p>{l("The certificate is no longer valid. Stop work that relies on it.", "لم تعد الشهادة سارية. أوقف أي عمل يعتمد عليها.")}</p>}
      {state === "withdrawn" && app.retractionReason && <p dir="auto" className="whitespace-pre-wrap text-start">{app.retractionReason}</p>}
      {(state === "approved" || state === "withdrawn") && number && <p>{l("IRB number", "رقم الموافقة")} <bdi dir="ltr" className="select-all break-all font-mono font-medium">{number}</bdi></p>}
      {state === "approved" && decided.length > 0 && <p className="text-foreground/75">{decided.map((part, index) => <span key={index}>{index > 0 && " · "}<bdi>{part}</bdi></span>)}</p>}
      {(state === "approved" || state === "withdrawn") && <div className="flex flex-wrap gap-2">
        <Button asChild className="h-11"><a href={`/api/export/certificate/${app.id}`} target="_blank" rel="noopener noreferrer" data-certificate>
          <Download aria-hidden />{state === "approved" ? l("Download certificate", "تنزيل الشهادة") : l("Download withdrawal notice", "تنزيل إشعار السحب")}</a></Button>
        {number && <Button asChild variant="outline" className="h-11"><a href={`/verify?n=${encodeURIComponent(number)}`} target="_blank" rel="noopener noreferrer" data-verification-link>
          {l("Public verify page", "صفحة التحقق العامة")}</a></Button>}
      </div>}
    </section>
  );
}
