import { PrivacyNoticeLink } from "@/components/PrivacyNoticeLink";
import { useEffect, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { CheckCircle2, Clock3, Loader2, RefreshCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";

type Advisory = NonNullable<
  inferRouterOutputs<AppRouter>["application"]["getSubmissionReadiness"]["advisory"]
>;

const labels = {
  queued: ["In queue", "في قائمة الانتظار"],
  running: ["Checks in progress", "الفحص جارٍ"],
  completed: ["Checks complete", "اكتمل الفحص"],
  local_only: ["Local checks complete", "اكتمل الفحص المحلي"],
  attention: ["Awaiting follow-up", "بانتظار المتابعة"],
  superseded: ["Earlier version", "نسخة سابقة"],
} as const;

export function AdvisoryStatus({
  request,
  isAr,
  busy,
  refresh,
}: {
  request: Advisory;
  isAr: boolean;
  busy: boolean;
  refresh: () => Promise<unknown>;
}) {
  const status = request.current ? request.status : "superseded";
  const waiting = status === "queued" || status === "running";
  const [pollingEnded, setPollingEnded] = useState(false);

  // Poll the existing read endpoint only while work is pending. Never replay
  // the submission mutation to check progress, even after a network error.
  useEffect(() => {
    if (!waiting) return;
    let done = false;
    let count = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        await refresh().catch(() => undefined);
      }
      if (done) return;
      if (++count < 20) timer = setTimeout(tick, 6000);
      else setPollingEnded(true);
    };
    timer = setTimeout(tick, 6000);
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [waiting, refresh]);

  return (
    <section className="space-y-3 text-sm" aria-labelledby="advisory-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="advisory-status"
          data-status={status}
          role="status"
          className="flex items-center gap-2 font-semibold"
        >
          {waiting || status === "attention" || status === "superseded" ? (
            <Clock3 className="size-4" aria-hidden />
          ) : (
            <CheckCircle2 className="size-4 text-primary" aria-hidden />
          )}
          {labels[status][isAr ? 1 : 0]}
        </h2>
        {request.current && (
          <Button
            id="advisory-refresh"
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden className={busy ? "animate-spin" : ""} />
            {isAr ? "تحديث الحالة" : "Refresh status"}
          </Button>
        )}
      </div>
      {status === "superseded" ? (
        <div className="rounded-lg border bg-muted/40 p-3 space-y-1">
          <p dir="ltr" className="break-all font-mono">
            {request.reference}
          </p>
          <p>
            {isAr
              ? "هذا المرجع لنسخة سابقة. راجع تعديلاتك ثم أرسل النسخة الجديدة إذا رغبت في فحصها."
              : "This reference belongs to an earlier version. Review your edits and submit the new version if you want it checked."}
          </p>
        </div>
      ) : (
        <>
          <p className="text-muted-foreground">
            {request.allowAiScreening
              ? isAr
                ? "أذنت بالفحص الخارجي لهذه النسخة."
                : "You authorized external checks for this version."
              : isAr
                ? "اخترت الفحص المحلي فقط."
                : "You chose local checks only."}{" "}
            {waiting && !pollingEnded
              ? isAr
                ? "تُحدّث الحالة تلقائيًا. يمكنك العودة لاحقًا من «طلباتي»."
                : "Status updates automatically. You can return later from My applications."
              : waiting
                ? isAr
                  ? "اضغط على تحديث الحالة للتحقق من التقدم."
                  : "Use Refresh status to check progress."
                : isAr
                  ? "أي ملاحظات يشاركها فريق المنصة معك ستظهر هنا."
                  : "Any feedback the platform team shares with you will appear here."}
          </p>
          {request.feedback && (
            <div className="space-y-2 rounded-lg border-s-4 border-primary bg-muted/40 p-4">
              <h3 className="font-semibold">
                {isAr ? "ملاحظات فريق المنصة" : "Platform team feedback"}
              </h3>
              <p
                id="advisory-feedback"
                className="whitespace-pre-wrap break-words"
                dir="auto"
              >
                {request.feedback}
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// The parent keys this form by account, application and exact saved revision.
// Editing any part of the draft therefore resets both confirmations.
export function AdvisorySubmission({
  isAr,
  busy,
  pending,
  submit,
}: {
  isAr: boolean;
  busy: boolean;
  pending: boolean;
  submit: (allowAiScreening: true) => Promise<void>;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [consent, setConsent] = useState(false);
  return (
    <form
      className="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm leading-relaxed"
      aria-labelledby="advisory-heading"
      onSubmit={event => {
        event.preventDefault();
        if (busy || !acknowledged || !consent) return;
        void submit(consent);
        setAcknowledged(false);
        setConsent(false);
      }}
    >
      <div className="space-y-1">
        <h2 id="advisory-heading" className="text-lg font-semibold">
          {isAr ? "مراجعة استشارية للمسودة" : "Advisory review"}
        </h2>
        <p>
          {isAr
            ? "ستصل هذه النسخة إلى فريق المنصة للفحص والإرشاد. تبقى المسودة قابلة للتعديل. لا يصدر عن الطلب قرار أخلاقي أو شهادة ولا يجيز بدء البحث."
            : "Send this version to the platform team for checks and guidance. You can keep editing. This process issues no ethics decision or certificate and does not authorize research."}
        </p>
      </div>
      <label className="flex cursor-pointer items-start gap-3">
        <input
          id="advisory-acknowledge"
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-primary"
          required
          autoComplete="off"
          disabled={busy}
          checked={acknowledged}
          onChange={event => setAcknowledged(event.target.checked)}
        />
        <span>
          {isAr
            ? "أؤكد أن هذه النسخة المحفوظة ومرفقاتها غير سرية ولا تتضمن بيانات مشاركين أو معرّفات شخصية في نص البروتوكول."
            : "I confirm this saved version and its attachments are non-confidential, contain no participant data and have no personal identifiers in the protocol text."}
        </span>
      </label>
      <PrivacyNoticeLink />
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3">
        <input
          id="advisory-ai-consent"
          type="checkbox"
          required
          className="mt-1 size-4 shrink-0 accent-primary"
          autoComplete="off"
          disabled={busy}
          checked={consent}
          onChange={event => setConsent(event.target.checked)}
        />
        <span className="space-y-1">
          <span className="block font-medium">
            {isAr
              ? "أوافق على فحص هذه النسخة تلقائياً بالذكاء الاصطناعي"
              : "I consent to automatic AI screening of this version"}
          </span>
          <span className="block text-muted-foreground">
            {isAr
              ? "بعد فحوص الخصوصية، قد يعالج مزوّد خارجي نص البروتوكول خارج السعودية. تُستبعد بيانات التواصل والمرفقات والمحادثة. يطّلع مالك المنصة وحده على نتائج الفحص التفصيلية. يمكنك حفظ المسودة أو طلب إيصال دون إرسالها للمراجعة."
              : "After privacy checks, an external provider may process the protocol text outside Saudi Arabia. Contact fields, attachments and chat are excluded. Only the platform owner sees the detailed findings. You can save your draft or get a receipt without requesting review."}
          </span>
        </span>
      </label>
      <Button
        type="submit"
        id="advisory-submit"
        className="w-full min-h-11 h-auto whitespace-normal"
        disabled={busy || !acknowledged || !consent}
      >
        {pending ? (
          <Loader2 aria-hidden className="animate-spin" />
        ) : (
          <Send aria-hidden />
        )}
        {pending
          ? isAr
            ? "جارٍ الإرسال…"
            : "Sending…"
          : isAr
            ? "إرسال للمراجعة الاستشارية"
            : "Submit for advisory review"}
      </Button>
    </form>
  );
}
