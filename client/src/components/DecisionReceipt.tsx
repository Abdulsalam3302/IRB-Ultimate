import { useEffect, useRef } from "react";
import { ArrowRight, BadgeCheck, CheckCircle2, FileText, Undo2, XCircle } from "lucide-react";
import { Link } from "wouter";
import { publicCertificatePath, verificationNumber } from "@shared/verification";
import type { Outcome } from "@/components/DecisionBar";
import { Waited } from "@/components/DecisionSummary";
import { WithdrawAction } from "@/components/RecordActions";
import { Button } from "@/components/ui/button";
import { useT } from "@/contexts/LanguageContext";
import type { QueueEntry } from "@/lib/decision";

/** Certificate and public check for one approval. */
export function ApprovalLinks({ id, number, admin, pending = false }: { id: number; number?: string | null; admin: boolean; pending?: boolean }) {
  const ar = useT().lang === "ar";
  const value = verificationNumber(number ?? "");
  if (!value) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {!pending && <Button asChild size="sm">
        <a target="_blank" rel="noopener noreferrer" data-certificate href={admin ? `/api/export/certificate/${id}` : publicCertificatePath(value)}>
          <FileText aria-hidden />{ar ? "الشهادة" : "Certificate"}
        </a>
      </Button>}
      <Button asChild size="sm" variant="outline">
        <a target="_blank" rel="noopener noreferrer" data-verify href={`/verify?n=${encodeURIComponent(value)}`}>
          <BadgeCheck aria-hidden />{ar ? "صفحة التحقق" : "Verify page"}
        </a>
      </Button>
    </div>
  );
}

export function DecisionReceipt({ id, outcome, admin, focus = true, onWithdrawn }: {
  id: number; outcome: Outcome; admin: boolean; focus?: boolean; onWithdrawn?: () => void;
}) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) heading.current?.focus(); }, [focus]);
  const decided = outcome.kind === "decided" ? outcome : null;
  const final = decided?.result.final ? decided.result : null;
  const approved = decided?.decision === "approved";
  const [Icon, tone] = !decided ? [Undo2, "text-primary"] : approved ? [CheckCircle2, "text-emerald-700 dark:text-emerald-400"] : [XCircle, "text-destructive"];
  const title = !decided ? l("Sent back for changes", "أُعيد للتعديل")
    : final ? approved ? l("Approved", "تمت الموافقة") : l("Rejected", "تم الرفض")
    : l("Your recommendation is saved", "حُفظت توصيتك");
  const number = verificationNumber(final?.irbNumber ?? "");
  return (
    <div role="status" data-receipt={!decided ? "changes" : final ? decided.decision : "vote"} className="space-y-3">
      <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2 text-xl font-semibold outline-none">
        <Icon aria-hidden className={`size-6 shrink-0 ${tone}`} />{title}
      </h2>
      {!decided && <p className="text-sm">{l("The applicant can see your note and submit again.", "يمكن للباحث قراءة ملاحظتك وإعادة التقديم.")}</p>}
      {decided && !final && (
        <p className="text-sm">
          {l(`${decided.result.votes} of ${decided.result.needed}. One more matching vote settles it.`,
            `${decided.result.votes} من ${decided.result.needed}. يكتمل القرار بصوت مماثل آخر.`)}
        </p>
      )}
      {final && !approved && <p className="text-sm">{l("The applicant has been told and can read the reason.", "أُبلغ الباحث ويمكنه قراءة السبب.")}</p>}
      {final && approved && <>
        {number && <p className="text-sm">
          {l("IRB number", "رقم الموافقة")}{" "}
          <bdi dir="ltr" data-irb-number className="select-all break-all font-mono font-medium">{number}</bdi>
        </p>}
        {final.certificatePending && <p className="text-sm text-muted-foreground">
          {l("The approval is saved. The certificate file is still being made and will be ready shortly.",
            "حُفظت الموافقة. ملف الشهادة قيد الإعداد وسيجهز قريبًا.")}
        </p>}
        <div className="flex flex-wrap items-center gap-2">
          <ApprovalLinks id={id} number={number} admin={admin} pending={final.certificatePending} />
          {admin && <WithdrawAction id={id} irbNumber={number} onDone={onWithdrawn} />}
        </div>
      </>}
    </div>
  );
}

/** Offer the next waiting study. Opening it is a choice, never automatic. */
export function NextStudy({ entry, waiting }: { entry?: QueueEntry; waiting: number }) {
  const ar = useT().lang === "ar";
  if (!entry) return (
    <div className="rounded-xl border bg-card p-4 text-sm">
      <p className="font-medium">{ar ? "لا يوجد طلب آخر بانتظارك. شكرًا لك." : "Nothing else is waiting for you. Thank you."}</p>
      <Link href="/reviews" className="mt-2 inline-block text-primary underline underline-offset-4">{ar ? "إلى القائمة" : "Go to the list"}</Link>
    </div>
  );
  return (
    <section aria-labelledby="next-study" className="space-y-3 rounded-xl border bg-card p-4">
      <h2 id="next-study" className="text-sm text-muted-foreground">
        {ar ? "التالي بانتظارك" : "Next one waiting"}{waiting > 1 && ` (${waiting})`}
      </h2>
      <p dir="auto" className="font-medium text-start [overflow-wrap:anywhere]">{entry.title || `#${entry.id}`}</p>
      <p className="text-sm"><Waited since={entry.submittedAt} ar={ar} /></p>
      <Button asChild className="h-12 w-full text-base sm:w-auto">
        <Link href={`/review/${entry.id}`} data-next>{ar ? "افتح التالي" : "Open next"}<ArrowRight aria-hidden className="rtl:rotate-180" /></Link>
      </Button>
    </section>
  );
}
