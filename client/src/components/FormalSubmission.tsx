import { useRef, useState } from "react";
import { TRPCClientError } from "@trpc/client";
import { useLocation } from "wouter";
import type { inferRouterOutputs } from "@trpc/server";
import { AlertTriangle, CheckCircle, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import type { AppRouter } from "../../../server/routers";
import { PrivacyNoticeLink } from "@/components/PrivacyNoticeLink";
import { SubmissionQualityPanel } from "@/components/SubmissionQualityPanel";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { institutionProblem, isInstitutionProblem } from "@shared/institutions";
import { requirementPath } from "@shared/applicationRequirements";

type Readiness =
  inferRouterOutputs<AppRouter>["application"]["getSubmissionReadiness"];

const statements = [
  [
    "My answers and files are true and complete.",
    "إجاباتي وملفاتي صحيحة ومكتملة.",
  ],
  [
    "I hold valid research ethics training (NCBE or equivalent).",
    "لديّ تدريب ساري في أخلاقيات البحث (من اللجنة الوطنية أو ما يعادله).",
  ],
  [
    "People take part by free choice and with clear consent, unless the committee grants a waiver.",
    "المشاركة طوعية وبموافقة واضحة، ما لم تمنح اللجنة إعفاءً.",
  ],
] as const;

/** Last step: what to fix, one confirmation, one consent, one button. */
export function FormalSubmission({
  appId,
  userId,
  readiness,
  versionOnScreen,
  loading,
  isAr,
  refresh,
}: {
  appId: number;
  userId: number;
  readiness: Readiness;
  /** The revision of the answers shown on this page. */
  versionOnScreen: string | null;
  loading: boolean;
  isAr: boolean;
  refresh: () => Promise<unknown>;
}) {
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const submitApp = trpc.application.submit.useMutation({ retry: false });
  const [declared, setDeclared] = useState<string | null>(null);
  const [consented, setConsented] = useState<string | null>(null);
  const sending = useRef(false);
  const revision = readiness.submissionRevision;
  // Both confirmations belong to one saved version. An edit clears them.
  const key =
    revision && versionOnScreen === revision
      ? `${userId}/${appId}/${revision}`
      : null;
  const ready = readiness.readyToConfirm && key !== null;
  const confirmed = ready && declared === key && consented === key;
  const busy = loading || submitApp.isPending;
  const todo = [
    ...readiness.missingFields
      .filter(item => !item.field.startsWith("declaration_"))
      .map(item => ({
        field: item.field,
        stage: item.stage,
        text: isAr
          ? `${item.labelAr}: أضف إجابة.`
          : `${item.labelEn}: add an answer.`,
      })),
    ...readiness.fixes.map(item => ({
      field: item.field,
      stage: item.stage,
      text: isAr ? item.messageAr : item.messageEn,
    })),
  ];
  const listed = new Set(todo.map(item => item.field));
  const quality = readiness.quality && {
    ...readiness.quality,
    items: readiness.quality.items.filter(item => !listed.has(item.field)),
  };

  const submit = async () => {
    if (!confirmed || busy || sending.current || !revision) return;
    sending.current = true;
    try {
      await submitApp.mutateAsync({
        id: appId,
        revision,
        allowAiScreening: true,
        declarations: true,
      });
      toast.success(isAr ? "تم تقديم طلبك." : "Your application is submitted.");
      void utils.application.getById.invalidate({ id: appId });
      void utils.application.myApplications.invalidate();
      void utils.chatApplication.history.invalidate({ applicationId: appId });
      setLocation(`/application/${appId}`);
    } catch (error) {
      const closed = error instanceof TRPCClientError && isInstitutionProblem(error, "committeeInactive");
      if (closed) void utils.institution.options.invalidate();
      toast.error(
        closed ? institutionProblem(error, isAr) : isAr
          ? "لم نتمكن من تأكيد التقديم. حدّثنا هذه الصفحة. راجعها ثم أعد المحاولة."
          : "We could not confirm the submission. This page is refreshed. Check it, then try again."
      );
      setDeclared(null);
      setConsented(null);
      await refresh();
    } finally {
      sending.current = false;
    }
  };

  return (
    <div className="space-y-6">
      {readiness.blockers.map(blocker => (
        <p key={blocker.code} role="status" className="rounded-lg border p-4">
          {isAr ? blocker.messageAr : blocker.messageEn}
        </p>
      ))}
      {todo.length > 0 ? (
        <section
          aria-labelledby="to-fix"
          className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-4"
        >
          <h2 id="to-fix" className="flex items-center gap-2 font-semibold">
            <AlertTriangle
              className="size-5 shrink-0 text-amber-700 dark:text-amber-300"
              aria-hidden
            />
            {isAr
              ? `أصلح ${todo.length === 1 ? "نقطة واحدة" : todo.length === 2 ? "نقطتين" : todo.length <= 10 ? `${todo.length} نقاط` : `${todo.length} نقطة`} قبل التقديم`
              : `Fix ${todo.length === 1 ? "one thing" : `${todo.length} things`} before you submit`}
          </h2>
          <ul className="space-y-1">
            {todo.map(item => (
              <li key={item.field}>
                <a
                  className="flex min-h-11 items-center justify-between gap-3 rounded-md px-2 py-2 text-sm hover:bg-background/60"
                  href={requirementPath(appId, item.field, item.stage)}
                >
                  <span>{item.text}</span>
                  <span className="shrink-0 font-medium text-primary underline underline-offset-4">
                    {isAr ? "إصلاح" : "Fix"}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        readiness.readyToConfirm && (
          <p role="status" className="flex items-center gap-2 font-medium">
            <CheckCircle className="size-5 shrink-0 text-primary" aria-hidden />
            {isAr ? "طلبك مكتمل." : "Your application is complete."}
          </p>
        )
      )}

      <section
        id="declarations"
        tabIndex={-1}
        aria-labelledby="confirm"
        className="scroll-mt-28 space-y-4 rounded-xl border p-4"
      >
        <h2 id="confirm" className="font-semibold">
          {isAr ? "أكّد وقدّم" : "Confirm and submit"}
        </h2>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          {statements.map(([en, ar]) => (
            <li key={en}>{isAr ? ar : en}</li>
          ))}
          <li>
            {isAr ? "أقبل " : "I accept the "}
            <a
              className="underline underline-offset-2"
              href="/policy"
              target="_blank"
              rel="noopener noreferrer"
            >
              {isAr ? "سياسة المنصة" : "platform policy"}
            </a>
            .
          </li>
        </ul>
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            id="formal-declarations"
            type="checkbox"
            required
            autoComplete="off"
            className="mt-0.5 size-5 shrink-0 accent-primary"
            disabled={busy || !ready}
            checked={ready && declared === key}
            onChange={event => setDeclared(event.target.checked ? key : null)}
          />
          <span className="font-medium">
            {isAr ? "أؤكد جميع ما سبق." : "I confirm all of the above."}
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            id="formal-ai-consent"
            type="checkbox"
            required
            autoComplete="off"
            className="mt-0.5 size-5 shrink-0 accent-primary"
            disabled={busy || !ready}
            checked={ready && consented === key}
            onChange={event => setConsented(event.target.checked ? key : null)}
          />
          <span>
            {isAr
              ? "أوافق على أن يفحص مزوّد ذكاء اصطناعي خارجي نص هذه النسخة، وقد تتم المعالجة خارج السعودية. لا يتضمن النص أسماء مشاركين أو أرقام هوية أو معلومات سرية. لا تُرسل الملفات ولا بيانات التواصل."
              : "I agree that an external AI provider checks the text of this version. Processing may occur outside Saudi Arabia. The text has no participant names, ID numbers or confidential information. Files and contact details are not sent."}
          </span>
        </label>
        <p className="text-sm"><PrivacyNoticeLink /></p>
        {readiness.readyToConfirm && !key && !busy && (
          <p role="alert" className="text-sm">
            {isAr
              ? "تغيّرت النسخة المحفوظة. حدّث الصفحة وراجعها قبل التقديم."
              : "The saved version changed. Refresh the page and check it before you submit."}
          </p>
        )}
        <Button
          type="button"
          size="lg"
          className="w-full sm:w-auto"
          disabled={!confirmed || busy}
          onClick={() => void submit()}
        >
          {submitApp.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Send className="size-4 rtl:-scale-x-100" aria-hidden />
          )}
          {submitApp.isPending
            ? isAr
              ? "جارٍ التقديم…"
              : "Submitting…"
            : isAr
              ? "تقديم الطلب"
              : "Submit application"}
        </Button>
        <p className="text-sm text-muted-foreground">
          {isAr
            ? "تهدف اللجنة إلى الرد خلال 24 ساعة. لا تبدأ البحث قبل صدور الموافقة وأي إذن يطلبه موقع الدراسة. إذا صدرت الموافقة، يمكن لمن لديه رقمها التحقق منها."
            : "The committee aims to answer within 24 hours. Do not start before you have the approval and any permission your study site needs. If approved, anyone with the approval number can check it."}
        </p>
      </section>

      {quality && quality.items.some(item => item.status !== "pass") && (
        <details className="rounded-xl border p-4">
          <summary className="cursor-pointer font-medium">
            {isAr
              ? "اقتراحات لتقوية طلبك (اختيارية)"
              : "Ways to strengthen it (optional)"}
          </summary>
          <div className="pt-4">
            <SubmissionQualityPanel
              quality={quality}
              appId={appId}
              isAr={isAr}
            />
          </div>
        </details>
      )}
    </div>
  );
}
