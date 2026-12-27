import { PrivacyNoticeLink } from "@/components/PrivacyNoticeLink";
import { useCallback, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { TRPCClientError } from "@trpc/client";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { Link, useLocation, useParams } from "wouter";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { Navbar } from "@/components/Navbar";
import { ArrowLeft, Send, Loader2, FileText, Printer } from "lucide-react";
import {
  AdvisoryStatus,
  AdvisorySubmission,
} from "@/components/AdvisorySubmission";
import { SubmissionQualityPanel } from "@/components/SubmissionQualityPanel";
import { CommitteeChoice } from "@/components/CommitteeChoice";
import { institutionProblem, isInstitutionProblem } from "@shared/institutions";
import { StudyProfileEditor, StudyProfileSummary } from "@/components/StudyProfileSummary";
import { canEditApplication } from "@shared/applicationWorkflow";
import { parseStudyProfile, studyProfileIssue } from "@shared/studyProfile";
import { requirementPath } from "@shared/applicationRequirements";
import { STAGE2_FIELDS } from "@shared/stage2Fields";
import {
  researchTypeLabel,
  reviewCategoryLabel,
} from "@shared/applicationLabels";

type Preparation = NonNullable<
  inferRouterOutputs<AppRouter>["application"]["getSubmissionReadiness"]["preparation"]
>;

type PrintTarget = "private-draft-receipt" | "private-advisory-receipt";

// Keep protocol text, contact details and team feedback out of both printouts.
function PrivateReceipt({
  receipt,
  isAr,
  advisory = false,
  print,
}: {
  receipt: NonNullable<Preparation["receipt"]>;
  isAr: boolean;
  advisory?: boolean;
  print: (target: PrintTarget) => void;
}) {
  const target = advisory
    ? "private-advisory-receipt"
    : "private-draft-receipt";
  const heading = advisory
    ? isAr
      ? "إيصال طلب المراجعة الاستشارية"
      : "Advisory submission receipt"
    : isAr
      ? "إيصال التسجيل الأولي للمسودة"
      : "Draft pre-registration receipt";
  const content = (screen: boolean) => (
    <>
      <h2 className="font-semibold text-lg">{heading}</h2>
      <p
        id={screen && advisory ? "advisory-reference" : undefined}
        dir="ltr"
        className="font-mono break-all"
      >
        {receipt.reference}
      </p>
      <p>
        {new Intl.DateTimeFormat(isAr ? "ar-SA-u-ca-gregory" : "en-GB", {
          dateStyle: "long",
          timeStyle: "short",
          timeZone: "Asia/Riyadh",
        }).format(new Date(receipt.createdAt))}
        {isAr ? " بتوقيت الرياض" : " Riyadh time"}
      </p>
      <p className="font-medium">
        {advisory
          ? isAr
            ? "هذا إيصال خاص باستلام هذه النسخة للاستشارة فقط. لا يُعدّ شهادة أو موافقة أخلاقية ولا يجيز بدء البحث."
            : "This private receipt confirms delivery of this version for advice only. It grants no ethics approval, certificate or permission to start research."
          : isAr
            ? "يؤكد الإيصال تسجيل هذه النسخة فقط. لا يبدأ التسجيل الأولي مراجعة أخلاقية ولا يجيز بدء البحث."
            : "This receipt records this draft version only. Pre-registration does not request ethics review or authorize research."}
      </p>
    </>
  );
  return (
    <section
      role="status"
      id={advisory ? "advisory-receipt" : undefined}
      className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-4"
    >
      {content(true)}
      <Button
        id={advisory ? "advisory-print" : "preparation-print"}
        type="button"
        variant="outline"
        onClick={() => print(target)}
      >
        <Printer aria-hidden className="me-2 h-4 w-4" />
        {advisory
          ? isAr
            ? "طباعة إيصال الاستشارة"
            : "Print advisory receipt"
          : isAr
            ? "طباعة الإيصال"
            : "Print receipt"}
      </Button>
      {createPortal(
        <article
          id={target}
          dir={isAr ? "rtl" : "ltr"}
          className="hidden space-y-4"
        >
          <p dir="ltr">irb-sa.org</p>
          {content(false)}
        </article>,
        document.body
      )}
    </section>
  );
}

export default function SubmitApplication() {
  const { id } = useParams<{ id: string }>();
  const appId = /^\d+$/.test(id || "") ? Number(id) : 0;
  const [, setLocation] = useLocation();
  const { user, loading } = useAuth();
  const { lang } = useT();
  const isAr = lang === "ar";
  const enabled = Boolean(user && Number.isSafeInteger(appId) && appId > 0);
  const appQuery = trpc.application.getById.useQuery(
    { id: appId },
    { enabled, refetchOnMount: "always", gcTime: 0 }
  );
  const readinessQuery = trpc.application.getSubmissionReadiness.useQuery(
    { id: appId },
    { enabled, refetchOnMount: "always" }
  );
  const submitApp = trpc.application.submit.useMutation();
  const submitAdvisory = trpc.application.submitAdvisory.useMutation({
    retry: false,
  });
  const [printTarget, setPrintTarget] = useState<PrintTarget>(
    "private-draft-receipt"
  );
  const print = (target: PrintTarget) => {
    flushSync(() => setPrintTarget(target));
    window.print();
  };
  const registerDraft = trpc.application.registerPreparation.useMutation();
  const [acknowledgement, setAcknowledgement] = useState<string | null>(null);
  const [aiConsent, setAiConsent] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const submitting = useRef(false);
  const utils = trpc.useUtils();
  const readiness = readinessQuery.data;
  const app = appQuery.data;
  const formalRevision = readiness?.submissionRevision;
  const aiConsentKey =
    formalRevision && app?.submissionRevision === formalRevision
      ? `${user?.id}/${appId}/${formalRevision}`
      : null;
  const authorized = aiConsentKey !== null && aiConsent === aiConsentKey;
  const preparation = readiness?.preparation;
  const isPreparation =
    Boolean(preparation) ||
    import.meta.env.VITE_IRB_INTAKE_MODE === "preparation";
  const receipt = preparation?.receipt;
  const advisoryEnabled = Boolean(
    preparation && readiness?.advisoryEnabled === true
  );
  const request = advisoryEnabled ? readiness?.advisory : null;
  const { refetch: checkStatus } = readinessQuery;
  const { refetch: reloadAnswers } = appQuery;
  const revision = preparation?.revision;
  const refreshAdvisory = useCallback(async () => {
    const next = await checkStatus();
    // Another tab can supersede this version while we wait. Only fetch
    // protocol answers again if the version actually changed.
    if (next.data?.preparation?.revision !== revision) await reloadAnswers();
  }, [checkStatus, reloadAnswers, revision]);
  const printId =
    request?.current &&
    (!receipt?.current || printTarget === "private-advisory-receipt")
      ? "private-advisory-receipt"
      : "private-draft-receipt";
  const confirmationKey =
    preparation && `${user?.id}/${appId}/${preparation.revision}`;
  const acknowledged = Boolean(
    confirmationKey && acknowledgement === confirmationKey
  );
  const studyProfile = parseStudyProfile(app?.studyProfileJson);
  const profileIncomplete = !!app?.studyProfileJson && (!studyProfile || !!studyProfileIssue(studyProfile, isAr));
  const refreshing =
    appQuery.isFetching ||
    readinessQuery.isFetching ||
    submitApp.isPending ||
    registerDraft.isPending ||
    submitAdvisory.isPending;
  const busy = refreshing || editingProfile || profileIncomplete;
  const sendAdvisory = async (allowAiScreening: true) => {
    if (
      !advisoryEnabled ||
      !preparation?.eligible ||
      request?.current ||
      busy ||
      submitting.current
    )
      return;
    submitting.current = true;
    try {
      await submitAdvisory.mutateAsync({
        id: appId,
        revision: preparation.revision,
        acknowledge: true,
        allowAiScreening,
      });
      toast.success(
        isAr ? "تم استلام طلبك الاستشاري." : "Advisory request received."
      );
    } catch (error) {
      const code = error instanceof TRPCClientError ? error.data?.code : null;
      toast.error(
        code === "TOO_MANY_REQUESTS"
          ? isAr
            ? "بلغت الحد المسموح للطلبات الاستشارية. مسودتك محفوظة. حاول لاحقًا."
            : "Advisory request limit reached. Your draft is saved. Try again later."
          : isAr
            ? "تعذّر تأكيد الطلب الاستشاري. راجع النسخة المحفوظة وحالة الطلب قبل إعادة المحاولة."
            : "We could not confirm your request. Check the saved version and request status before retrying."
      );
    } finally {
      await Promise.allSettled([appQuery.refetch(), readinessQuery.refetch()]);
      submitting.current = false;
      window.scrollTo(0, 0);
    }
  };
  const register = async () => {
    if (
      busy ||
      submitting.current ||
      !preparation?.eligible ||
      receipt?.current ||
      !acknowledged
    )
      return;
    submitting.current = true;
    try {
      await registerDraft.mutateAsync({
        id: appId,
        revision: preparation.revision,
        acknowledge: true,
      });
      toast.success(
        isAr
          ? "تم تسجيل المسودة أوليًا. إيصالك متاح أعلى الصفحة."
          : "Draft pre-registered. Your receipt is at the top of this page."
      );
    } catch {
      toast.error(
        isAr
          ? "تعذر تأكيد التسجيل الأولي. تحقق من النسخة المحفوظة وحالة الإيصال قبل إعادة المحاولة."
          : "Pre-registration could not be confirmed. Check the saved version and receipt status before retrying."
      );
    } finally {
      setAcknowledgement(null);
      await Promise.allSettled([appQuery.refetch(), readinessQuery.refetch()]);
      submitting.current = false;
      window.scrollTo(0, 0);
    }
  };
  const submit = async () => {
    if (
      isPreparation ||
      busy ||
      submitting.current ||
      !readiness?.canSubmit ||
      !formalRevision ||
      !authorized
    )
      return;
    submitting.current = true;
    try {
      const response = await submitApp.mutateAsync({
        id: appId,
        revision: formalRevision,
        allowAiScreening: true,
      });
      toast.success(
        response.assignedMembers > 0
          ? isAr
            ? "تم تقديم الطلب وإحالته إلى المراجعين المعيّنين."
            : "Application submitted and assigned to appointed reviewers."
          : isAr
            ? "تم تقديم الطلب وأُضيف إلى قائمة انتظار المراجعة البشرية."
            : "Application submitted and queued for human review."
      );
      void utils.application.getById.invalidate({ id: appId });
      void utils.application.myApplications.invalidate();
      void utils.chatApplication.history.invalidate({ applicationId: appId });
      setLocation(`/application/${appId}`);
    } catch (error) {
      const closed = error instanceof TRPCClientError && isInstitutionProblem(error, "committeeInactive");
      if (closed) void utils.institution.options.invalidate();
      toast.error(
        closed ? institutionProblem(error, isAr) : isAr
          ? "لم يكتمل تأكيد التقديم. حدّثنا حالة الطلب؛ تحقق منها قبل إعادة المحاولة."
          : "Submission could not be confirmed. We refreshed the application status; check it before retrying."
      );
      await Promise.allSettled([appQuery.refetch(), readinessQuery.refetch()]);
    } finally {
      setAiConsent(null);
      submitting.current = false;
    }
  };
  const loadingPage =
    loading ||
    (enabled &&
      (appQuery.isLoading ||
        readinessQuery.isLoading ||
        (!appQuery.isFetchedAfterMount && appQuery.isFetching) ||
        (!readinessQuery.isFetchedAfterMount && readinessQuery.isFetching)));
  const readyToDisplay =
    app &&
    user &&
    app.applicantId === user.id &&
    readiness &&
    !appQuery.isError &&
    !readinessQuery.isError;
  const reviewLabel = (state: "completed" | "unavailable" | "not_reviewed") =>
    state === "completed"
      ? isAr
        ? "مراجعة استرشادية متوفرة"
        : "Advisory review available"
      : state === "unavailable"
        ? isAr
          ? "غير متاحة حالياً؛ لا توجد درجة جديدة"
          : "Currently unavailable; no new score"
        : isAr
          ? "لم تُطلب مراجعة آلية"
          : "AI review not requested";
  return (
    <div className="min-h-screen bg-background">
      {isPreparation && (
        <style>{`@media print {
          body > :not(#${printId}) { display: none !important; }
          #${printId} { display: block !important; color: black; }
        }`}</style>
      )}
      <Navbar />
      <main className="container max-w-2xl py-8">
        {loadingPage ? (
          <p role="status" className="flex items-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            {isAr
              ? "جارٍ التحقق من جاهزية الطلب…"
              : "Checking application readiness…"}
          </p>
        ) : !readyToDisplay ? (
          <Card>
            <CardContent className="p-6 space-y-4">
              <h1 className="text-xl font-semibold">
                {isAr
                  ? "تعذر التحقق من الطلب"
                  : "Application readiness could not be checked"}
              </h1>
              <p>
                {isAr
                  ? "تحقق من تسجيل الدخول ثم حدّث الحالة قبل تكرار أي طلب."
                  : "Check that you are signed in and refresh the status before repeating any request."}
              </p>
              {enabled && (
                <Button
                  onClick={() => {
                    void appQuery.refetch();
                    void readinessQuery.refetch();
                  }}
                >
                  {isAr ? "إعادة المحاولة" : "Retry"}
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>
                <h1 className="text-2xl">
                  {advisoryEnabled
                    ? isAr
                      ? "المراجعة الاستشارية والإيصالات"
                      : "Advisory review and receipts"
                    : isPreparation
                      ? isAr
                        ? "التسجيل الأولي للمسودة"
                        : "Draft pre-registration"
                      : isAr
                        ? "تقديم الطلب للمراجعة البشرية"
                        : "Submit for human review"}
                </h1>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex gap-3 rounded-lg bg-muted/50 p-4">
                <FileText
                  className="h-5 w-5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div className="min-w-0">
                  <p className="font-medium break-words">{app.researchTitle}</p>
                  <p className="text-sm text-muted-foreground break-words">
                    {app.principalInvestigator} · {app.piInstitution}
                  </p>
                  {app.researchType && app.irbCategory && (
                    <p className="text-sm text-muted-foreground">
                      {researchTypeLabel(app.researchType, isAr)} ·{" "}
                      {reviewCategoryLabel(app.irbCategory, isAr)}
                    </p>
                  )}
                </div>
              </div>
              {!isPreparation && !readiness.alreadySubmitted && canEditApplication(app) && (
                <CommitteeChoice applicationId={appId} value={app.institutionId} disabled={busy} onSaved={() => setAiConsent(null)} />
              )}
              {!readiness.alreadySubmitted && canEditApplication(app) ? (
                <StudyProfileEditor
                  key={appId}
                  appId={appId}
                  json={app.studyProfileJson}
                  piInstitution={app.piInstitution}
                  ar={isAr}
                  disabled={refreshing}
                  onEditingChange={setEditingProfile}
                  onSaved={() => {
                    setAiConsent(null);
                    setAcknowledgement(null);
                  }}
                />
              ) : app.studyProfileJson && (
                <StudyProfileSummary json={app.studyProfileJson} ar={isAr} />
              )}
              {readiness.alreadySubmitted ? (
                <div role="status" className="space-y-3">
                  <h2 className="font-semibold">
                    {isAr
                      ? "تم تقديم هذا الطلب بالفعل"
                      : "This application has already been submitted"}
                  </h2>
                  <Button onClick={() => setLocation(`/application/${appId}`)}>
                    {isAr ? "متابعة حالة الطلب" : "View application status"}
                  </Button>
                </div>
              ) : (
                <>
                  {request && (
                    <div className="space-y-3">
                      {request.current && (
                        <PrivateReceipt
                          receipt={request}
                          isAr={isAr}
                          advisory
                          print={print}
                        />
                      )}
                      <AdvisoryStatus
                        key={request.reference}
                        request={request}
                        isAr={isAr}
                        busy={busy}
                        refresh={refreshAdvisory}
                      />
                    </div>
                  )}
                  {receipt &&
                    (receipt.current ? (
                      <PrivateReceipt
                        receipt={receipt}
                        isAr={isAr}
                        print={print}
                      />
                    ) : (
                      <div
                        role="status"
                        className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 space-y-1"
                      >
                        <h2 className="font-semibold">
                          {isAr
                            ? "الإيصال السابق لم يعد ساريًا"
                            : "Receipt superseded"}
                        </h2>
                        <p dir="ltr" className="font-mono text-sm break-all">
                          {receipt.reference}
                        </p>
                        <p className="text-sm">
                          {isAr
                            ? "تغيّرت المسودة. راجع النسخة المحدّثة وأكّد تسجيلها من جديد للحصول على إيصال جديد."
                            : "The draft changed. Check the updated version and confirm pre-registration again for a new receipt."}
                        </p>
                      </div>
                    ))}
                  <section aria-labelledby="submission-readiness">
                    <h2
                      id="submission-readiness"
                      className="font-semibold mb-2"
                    >
                      {advisoryEnabled && readiness.missingFields.length
                        ? isAr
                          ? "أكمل هذه الحقول قبل طلب الاستشارة"
                          : "Complete these items before requesting advice"
                        : isPreparation
                          ? readiness.missingFields.length
                            ? isAr
                              ? "أكمل هذه المتطلبات للتسجيل الأولي"
                              : "Complete these items for pre-registration"
                            : isAr
                              ? "حالة المسودة"
                              : "Draft status"
                          : readiness.blockers.some(
                                item => item.code === "DRAFT_ONLY"
                              )
                            ? isAr
                              ? "إعداد المسودة"
                              : "Draft preparation"
                            : readiness.canSubmit
                              ? isAr
                                ? "المعلومات والإقرارات المطلوبة مكتملة"
                                : "Required information and declarations are complete"
                              : isAr
                                ? "أكمل المطلوب قبل التقديم"
                                : "Complete these requirements before submitting"}
                    </h2>
                    {readiness.missingFields.length > 0 && (
                      <ul className="space-y-2 list-disc ps-5">
                        {readiness.missingFields.map(item => (
                          <li key={item.field}>
                            <a
                              className="text-primary underline"
                              href={item.field === "studyProfile" ? "#studyProfile" : requirementPath(
                                appId,
                                item.field,
                                item.stage
                              )}
                            >
                              {isAr ? item.labelAr : item.labelEn}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                    {readiness.blockers
                      .filter(
                        blocker => !preparation || blocker.code !== "DRAFT_ONLY"
                      )
                      .map(blocker => (
                        <p key={blocker.code} className="text-sm mt-2">
                          {isAr ? blocker.messageAr : blocker.messageEn}
                        </p>
                      ))}
                    {isPreparation && !readiness.missingFields.length && (
                      <p className="text-sm mt-2">
                        {advisoryEnabled && preparation?.eligible
                          ? isAr
                            ? "اكتملت الحقول المطلوبة. أي تعديل على المسودة يستلزم طلبًا جديدًا."
                            : "All required fields are complete. If you edit the draft, submit a new request to have the changes checked."
                          : receipt?.current
                            ? isAr
                              ? "هذه النسخة مسجلة أوليًا. يتطلب تعديلها تأكيدًا جديدًا."
                              : "This version is pre-registered. Changes require fresh confirmation."
                            : preparation?.eligible
                              ? isAr
                                ? "المعلومات والإقرارات المطلوبة مكتملة."
                                : "Required information and declarations are complete."
                              : isAr
                                ? "التسجيل الأولي غير متاح لهذه المسودة حاليًا."
                                : "Pre-registration is currently unavailable for this draft."}
                      </p>
                    )}
                    {!isPreparation &&
                      !readiness.canSubmit &&
                      !readiness.missingFields.length &&
                      !readiness.blockers.length && (
                        <p>
                          {isAr
                            ? "الطلب غير جاهز في حالته الحالية. راجع تفاصيله أو حدّث الحالة."
                            : "The application is not ready in its current state. Review its details or refresh its status."}
                        </p>
                      )}
                  </section>
                  <details className="rounded-lg border p-4">
                    <summary className="cursor-pointer font-medium">
                      {isAr
                        ? "مراجعة الإجابات المحفوظة"
                        : "Check saved answers"}
                    </summary>
                    <p className="mt-3 text-sm text-muted-foreground">
                      {isAr
                        ? "تحقق من دقة كل حقل، بما فيه ما صاغه المساعد."
                        : "Check each response for accuracy, including any AI edits."}
                    </p>
                    <dl className="mt-3 space-y-4 text-sm">
                      {STAGE2_FIELDS.map(field => (
                        <div key={field.key}>
                          <dt className="font-medium">
                            <a
                              className="underline text-primary"
                              href={requirementPath(appId, field.key, 2)}
                            >
                              {isAr ? field.ar : field.en}
                            </a>
                          </dt>
                          <dd
                            dir="auto"
                            className="mt-1 whitespace-pre-wrap break-words"
                          >
                            {app[field.key] ||
                              (isAr ? "لا توجد إجابة" : "No answer")}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                  {advisoryEnabled &&
                    preparation?.eligible &&
                    !request?.current && (
                      <AdvisorySubmission
                        key={confirmationKey}
                        isAr={isAr}
                        busy={busy}
                        pending={submitAdvisory.isPending}
                        submit={sendAdvisory}
                      />
                    )}
                  {readiness.quality && !request?.current && (
                    <SubmissionQualityPanel
                      quality={readiness.quality}
                      appId={appId}
                      isAr={isAr}
                    />
                  )}
                  <details className="rounded-lg border p-4">
                    <summary className="cursor-pointer font-medium">
                      {isAr ? "فحوص المسودة السابقة" : "Earlier draft checks"}
                    </summary>
                    <ul className="mt-3 space-y-2 text-sm">
                      <li>
                        {isAr ? "المرحلة الأولى: " : "Stage 1: "}
                        {reviewLabel(readiness.ai.stage1)}
                      </li>
                      <li>
                        {isAr ? "المرحلة الثانية: " : "Stage 2: "}
                        {reviewLabel(readiness.ai.stage2)}
                      </li>
                    </ul>
                    <p className="mt-3 text-sm text-muted-foreground">
                      {isAr
                        ? "يمكنك التقديم دون درجة للمسودة. يبدأ الفحص الآلي عند التقديم، وتتطلب الموافقة الأخلاقية قراراً بشرياً مخوّلاً."
                        : "You can submit without a draft score. Automatic screening starts at submission. Only an authorized human decision can grant ethics approval."}
                    </p>
                  </details>
                  {isPreparation ? (
                    <section className="space-y-3 text-sm">
                      <h2 className="font-semibold text-base">
                        {advisoryEnabled
                          ? isAr
                            ? "خيار مستقل · إيصال تسجيل المسودة"
                            : "Separate option · Draft receipt"
                          : isAr
                            ? "ماذا يعني التسجيل الأولي؟"
                            : "What does pre-registration do?"}
                      </h2>
                      <p>
                        {isAr
                          ? "يسجّل الإيصال الخاص هذه النسخة مع تاريخها فقط دون طلب مراجعة أو حجز أولوية. يلزم تقديم طلب منفصل عند فتح التقديم الرسمي."
                          : "A private, dated receipt records this version without requesting review or reserving priority. You must submit separately when formal intake opens."}
                      </p>
                      {preparation?.eligible && !receipt?.current && (
                        <label className="flex items-start gap-3 rounded-lg border p-4 cursor-pointer">
                          <input
                            id="preparation-acknowledge"
                            className="mt-0.5 size-4 shrink-0 accent-primary"
                            type="checkbox"
                            disabled={busy}
                            checked={acknowledged}
                            onChange={event =>
                              setAcknowledgement(
                                event.target.checked
                                  ? (confirmationKey ?? null)
                                  : null
                              )
                            }
                          />
                          <span>
                            {isAr
                              ? "أؤكد أن المسودة ومرفقاتها غير سرية ولا تتضمن بيانات للمشاركين. أفهم أن التسجيل الأولي لا يمنح موافقة أخلاقية ولا يرسل الطلب تلقائيًا للمراجعة."
                              : "I confirm the draft and attachments are non-confidential and contain no participant data. I understand that pre-registration gives no ethics approval and will never submit this draft automatically."}
                          </span>
                        </label>
                      )}
                    </section>
                  ) : (
                    <section className="space-y-3 text-sm">
                      <aside className="space-y-2 rounded-xl border p-4">
                        <h2 className="font-semibold text-base">{isAr ? "ملف المراجعة" : "Review packet"}</h2>
                        <p>{isAr
                          ? "تأكد من تزويد اللجنة بمقترح البحث وسير ذاتية حديثة مؤرخة وموقّعة لجميع الباحثين وإثبات التدريب الساري، ومواد الاستقطاب ونماذج الموافقة الفارغة حسب الاقتضاء. لا يفحص النظام الآلي محتوى المرفقات."
                          : "Supply the committee with the proposal, current signed and dated CVs for all investigators, valid training evidence and, where applicable, recruitment materials and blank consent forms. Automated screening does not assess attachment contents."}</p>
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          <Link className="underline" href={`/apply/${appId}/declaration`}>{isAr ? "إثبات التدريب" : "Training evidence"}</Link>
                          <Link className="underline" href={`/apply/${appId}/stage1`}>{isAr ? "مراجعة المرفقات" : "Review attachments"}</Link>
                        </div>
                      </aside>
                      {readiness.signerAvailable === false && <p role="status" className="rounded-lg border p-3 font-medium">
                        {isAr ? "لا يوجد حاليًا موقّع مخوّل متاح لهذا الطلب على المنصة. يمكنك حفظ المسودة أو التقديم للانتظار. لا يمكن إصدار قرار حتى يتاح موقّع مخوّل."
                          : "No appointed signer is currently available for this application on the platform. You can keep your draft or submit to the waiting queue. A decision must wait for an authorized signer."}
                      </p>}
                      <h2 className="font-semibold text-base">
                        {isAr ? "بعد التقديم" : "After submission"}
                      </h2>
                      <p>
                        {isAr
                          ? "يُضاف الطلب إلى قائمة انتظار المراجعة البشرية، ويُحال إلى مراجعين مؤهلين ومعيّنين بحسب توفرهم. قد تُطلب منك توضيحات أو تعديلات."
                          : "Your application enters the human review queue and is assigned to qualified, appointed reviewers as they become available. You may be asked for clarification or revisions."}
                      </p>
                      <p>
                        {isAr
                          ? "تبدأ الفحوص الآلية عند التقديم. انتظر الموافقة الموثقة من اللجنة المختصة وأي أذونات لازمة من مواقع الدراسة قبل بدء البحث."
                          : "Automatic checks start when you submit. Wait for the authorized committee’s documented approval and any required site permissions before starting research."}
                      </p>
                      {readiness.canSubmit && !aiConsentKey && !busy && (
                        <p role="alert">
                          {isAr
                            ? "تغيّرت النسخة. حدّث الصفحة لمراجعتها قبل التقديم."
                            : "The saved version changed. Refresh and review it before submitting."}
                        </p>
                      )}
                      <p>
                        {isAr
                          ? "عند إصدار الموافقة، يمكن لمن لديه رقمها التحقق من الحالة والتواريخ المسجّلة. راجع إشعار الخصوصية لمعرفة ما قد يظهر في السجل العام إذا فُعّل."
                          : "If approved, anyone with the approval number can check the status and recorded dates. See what the separate public registry may show if enabled."}{" "}
                        <PrivacyNoticeLink />
                      </p>
                      <p id="submission-scope">
                        {isAr
                          ? "قبل التقديم، تحقّق مع مؤسستك وكل موقع للدراسة من صلاحية اللجنة لمراجعة دراستك ومن السماح بفحص البروتوكول لدى مزوّد خارجي. قد تحتاج إلى موافقة محلية منفصلة في كل بلد."
                          : "Before submitting, check with your institution and each study site that this committee can review your study and that you may share the protocol for external AI screening. Each country may require a separate local approval."}
                      </p>
                      <label className="flex items-start gap-3 rounded-lg border p-4 cursor-pointer">
                        <input
                          id="formal-ai-consent"
                          aria-describedby="submission-scope"
                          type="checkbox"
                          required
                          autoComplete="off"
                          className="mt-0.5 size-4 shrink-0 accent-primary"
                          disabled={
                            busy || !readiness.canSubmit || !aiConsentKey
                          }
                          checked={authorized}
                          onChange={event =>
                            setAiConsent(
                              event.target.checked ? aiConsentKey : null
                            )
                          }
                        />
                        <span>
                          {isAr
                            ? "أوافق على أن يفحص مزوّد خارجي نص بروتوكول هذه النسخة تلقائياً بالذكاء الاصطناعي وأن يجري فحوص متابعة عند الحاجة. قد تتم المعالجة خارج السعودية. أؤكد خلو النص من البيانات السرية ومعرّفات المشاركين. تُستبعد المرفقات وحقول التواصل والمحادثة. يطّلع مالك المنصة وحده على النتائج التفصيلية. يمكنني حفظ مسودتي دون تقديمها."
                            : "I authorize an external AI provider to screen this version’s protocol text automatically and perform follow-up checks. Processing may occur outside Saudi Arabia. I confirm the text contains no confidential information or participant identifiers. Contact fields, attachments and chat are excluded. Only the platform owner sees the detailed findings. I can keep my saved draft without submitting."}
                        </span>
                      </label>
                      <p className="text-muted-foreground">
                        {isAr
                          ? "راجع إجاباتك قبل التقديم. تُحفظ نسخة للمراجعة، وتتاح التعديلات اللاحقة عند إعادة الطلب إليك."
                          : "Check your answers before submitting. A review record is retained, and subsequent edits are available when the application is returned to you."}
                      </p>
                    </section>
                  )}
                  <div className="flex flex-wrap gap-3 justify-between border-t pt-4">
                    {(editingProfile || profileIncomplete) && (
                      <a className="w-full text-sm text-primary underline" href="#studyProfile">
                        {editingProfile
                          ? isAr ? "احفظ تعديلات المواقع أو تجاهلها للمتابعة." : "Save or discard your study details to continue."
                          : isAr ? "أكمل بيانات المواقع للمتابعة." : "Complete the study details to continue."}
                      </a>
                    )}
                    {request?.current && !receipt?.current && (
                      <Button onClick={() => setLocation("/dashboard")}>
                        {isAr ? "العودة إلى طلباتي" : "Back to my applications"}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      disabled={
                        editingProfile ||
                        submitApp.isPending ||
                        registerDraft.isPending ||
                        submitAdvisory.isPending
                      }
                      onClick={() => setLocation(`/apply/${appId}/stage2`)}
                    >
                      <ArrowLeft className="h-4 w-4 me-1" />
                      {isAr ? "تعديل البروتوكول" : "Edit protocol"}
                    </Button>
                    {isPreparation ? (
                      receipt?.current ? (
                        <Button onClick={() => setLocation("/dashboard")}>
                          {isAr
                            ? "العودة إلى طلباتي"
                            : "Back to my applications"}
                        </Button>
                      ) : (
                        <Button
                          id="preparation-register"
                          variant={advisoryEnabled ? "outline" : "default"}
                          onClick={() => void register()}
                          disabled={
                            !preparation?.eligible || !acknowledged || busy
                          }
                        >
                          {registerDraft.isPending && (
                            <Loader2 className="me-2 h-4 w-4 animate-spin" />
                          )}
                          {isAr ? "تسجيل المسودة أوليًا" : "Pre-register draft"}
                        </Button>
                      )
                    ) : (
                      <Button
                        onClick={() => void submit()}
                        disabled={!readiness.canSubmit || !authorized || busy}
                      >
                        {submitApp.isPending ? (
                          <Loader2 className="h-4 w-4 me-2 animate-spin" />
                        ) : (
                          <Send className="h-4 w-4 me-2" />
                        )}
                        {submitApp.isPending
                          ? isAr
                            ? "جارٍ التقديم…"
                            : "Submitting…"
                          : isAr
                            ? "تقديم الطلب للمراجعة"
                            : "Submit application for review"}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
