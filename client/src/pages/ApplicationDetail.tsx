import { useEffect } from "react";
import { toast } from "sonner";
import { ApplicantAppeal, DecisionPanel } from "@/components/Governance";
import { SeniorActionNotice, CommitteeWork, VerificationLink, useCommitteeRefresh } from "@/components/CommitteeWork";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { canEditApplication } from "@shared/applicationWorkflow";
import {
  applicationStatusLabel,
  researchTypeLabel,
  reviewCategoryLabel,
} from "@shared/applicationLabels";
import {
  SubmissionScreeningPanel,
  screeningView,
} from "@/components/SubmissionScreeningPanel";
import { storedReview } from "@/lib/aiReviewPresentation";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { useLocation, useParams } from "wouter";
import { useT } from "@/contexts/LanguageContext";
import { Navbar } from "@/components/Navbar";
import {
  Loader2,
  Download,
  Clock,
  CheckCircle,
  XCircle,
  History,
} from "lucide-react";
import { STATUS_COLORS } from "@shared/types";
import type {
  ApplicationStatus,
  ResearchType,
  IrbCategory,
} from "@shared/types";
import RelatedLiterature from "@/components/RelatedLiterature";
import { StudyLifecycle } from "@/components/StudyLifecycle";
import { StudyProfileSummary } from "@/components/StudyProfileSummary";

function RetractionPanel({ id, senior }: { id: number; senior: boolean }) {
  const ar = useT().lang === "ar";
  const refresh = useCommitteeRefresh();
  const retract = trpc.admin.retractApplication.useMutation({
    onSuccess: result => {
      void refresh(id);
      if (result.retractionCertificateUrl) {
        toast.success(ar ? "سُحبت الموافقة وأُصدر مستند السحب." : "Approval retracted and document generated.");
      } else {
        toast.warning(ar
          ? "سُحبت الموافقة. تعذّر تجهيز المستند. لا تكرر السحب."
          : "Retraction recorded. The document needs a retry. Do not retract again.");
      }
    },
    onError: error => {
      toast.error(error.message);
      if (error.data?.code === "CONFLICT" || error.data?.code === "FORBIDDEN") void refresh(id);
    },
  });
  const confirmation = `RETRACT-${id}`;
  return (
    <Card id="committee-retract" tabIndex={-1} className="scroll-mt-32 border-destructive/40">
      <CardHeader>
        <CardTitle className="text-lg">{ar ? "سحب الموافقة" : "Retract approval"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 text-sm"
          onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            if (retract.isPending || retract.isSuccess || !data.has("verified") || data.get("confirm") !== confirmation) return;
            const reason = String(data.get("reason") ?? "").trim();
            const minutesReference = String(data.get("minutes") ?? "").trim();
            if (reason.length < 10 || minutesReference.length < 5) {
              toast.error(ar ? "تحقق من سبب السحب ومرجع القرار." : "Check the retraction reason and decision reference.");
              return;
            }
            retract.mutate({ applicationId: id, reason, minutesReference, independent: true });
          }}
        >
          {senior && <SeniorActionNotice />}
          <p className="text-destructive">
            {ar
              ? "يلغي السحب سريان الموافقة ويُحفظ في سجل الطلب. لا يمكن التراجع عن هذا الإجراء."
              : "Retraction ends this approval and becomes part of the case record. This cannot be undone."}
          </p>
          <label>
            {ar ? "السبب المرسل إلى الباحث (١٠ أحرف على الأقل)" : "Reason shared with the applicant (10 characters minimum)"}
            <Textarea name="reason" required dir="auto" minLength={10} maxLength={2000} />
          </label>
          <label>
            {ar ? "مرجع قرار السحب" : "Retraction decision reference"}
            <Input name="minutes" required dir="auto" autoComplete="off" minLength={5} maxLength={200} />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" name="verified" required />
            {ar
              ? "تحققت من قرار اللجنة بسحب الموافقة ولا يوجد لديّ تعارض مصالح."
              : "I verified the committee’s decision to retract approval and have no conflict of interest."}
          </label>
          <label>
            {ar ? "لتأكيد السحب اكتب" : "To confirm retraction type"} <bdi>{confirmation}</bdi>
            <Input name="confirm" required pattern={confirmation} autoComplete="off" dir="ltr" />
          </label>
          <Button type="submit" variant="destructive" disabled={retract.isPending || retract.isSuccess}>
            {ar ? "تأكيد سحب الموافقة" : "Confirm retraction"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function ApplicationDetail() {
  const { id } = useParams<{ id: string }>();
  const appId = parseInt(id || "0");
  const [, setLocation] = useLocation();
  const { isAuthenticated, user } = useAuth();
  const { lang } = useT();
  const isAr = lang === "ar";
  const {
    data: app,
    error: applicationError,
    isLoading,
    refetch,
    isFetching,
  } = trpc.application.getById.useQuery(
    { id: appId },
    {
      enabled: isAuthenticated && appId > 0,
      gcTime: 0,
      retry: (count, error) => count < 1 && !["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(error.data?.code ?? ""),
      refetchInterval: query => {
        const data = query.state.data;
        const screening = screeningView(
          data && "screening" in data ? data.screening : null
        );
        return data?.decisionRoute === "pending" || (screening && ["pending", "running"].includes(screening.status))
          ? 15_000
          : false;
      },
      refetchIntervalInBackground: false,
    }
  );
  const authors = app?.authors;
  const staffView = !!app && !!user && app.applicantId !== user.id;
  const { data: reviews } = trpc.review.getByApplication.useQuery(
    { applicationId: appId },
    { enabled: staffView && !applicationError, retry: false, gcTime: 0 }
  );
  const profile = trpc.governance.profile.useQuery(undefined, {
    enabled: staffView,
    retry: false,
  });
  const senior = profile.data?.level === "senior";
  const editor = staffView && !applicationError && !profile.isError && (profile.data?.level === "admin" || senior);
  const active = editor && ["pending_admin", "under_review"].includes(app.status);
  const retractable = editor && profile.data?.appointed && app.status === "approved" &&
    !!app.approvedAt && !!app.irbNumber && !app.retractedAt && !!app.humanDecisionAt && app.decisionVerified;
  const backTo = user?.role === "admin" ? "/admin" : staffView ? "/reviews" : "/dashboard";
  const backLabel = user?.role === "admin"
    ? isAr ? "لوحة الإدارة" : "Admin panel"
    : staffView ? isAr ? "قائمة اللجنة" : "Committee queue"
    : isAr ? "لوحة التحكم" : "Dashboard";

  // A deep link can arrive before the permission and application queries finish.
  useEffect(() => {
    if (!active && !retractable) return;
    const focusPanel = () => {
      const hash = window.location.hash;
      if (hash !== "#committee-decision" && hash !== "#committee-retract") return;
      const target = document.getElementById(hash.slice(1));
      target?.scrollIntoView({ block: "start" });
      target?.focus({ preventScroll: true });
    };
    const frame = requestAnimationFrame(focusPanel);
    window.addEventListener("hashchange", focusPanel);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", focusPanel);
    };
  }, [appId, active, retractable]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // After a rejection or revision request, an editor can immediately lose
  // access. A failed refetch must not leave the cached protocol on screen.
  if (!isAuthenticated || !app || applicationError) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center">
            <p className="text-muted-foreground">
              {isAr ? "هذا الطلب غير متاح لك حالياً." : "This application is no longer available to you."}
            </p>
            <Button className="mt-4" onClick={() => setLocation(backTo)}>
              {backLabel}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const screening = screeningView("screening" in app ? app.screening : null);
  const stage1Review = storedReview(
    app.stage1AiFeedback,
    app.stage1AiScore,
    app.stage1Passed
  );
  const stage2Review = storedReview(
    app.stage2AiFeedback,
    app.stage2AiScore,
    app.stage2Passed
  );
  const reviewLabel = (review: typeof stage1Review) =>
    review?.status === "completed"
      ? `${review.score}/100`
      : review?.status === "unavailable"
        ? isAr
          ? "غير متاحة"
          : "Unavailable"
        : isAr
          ? "لا توجد درجة"
          : "No score";
  const infoRow = (label: string, value: string | null | undefined) => (
    <div className="flex justify-between py-2 border-b last:border-0">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-medium text-end max-w-[60%]">
        {value || "—"}
      </span>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo={backTo} backLabel={backLabel} />
      <div className="container py-8 max-w-4xl mx-auto">
        <div className="flex flex-wrap gap-4 items-start justify-between mb-6">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h1 className="text-2xl font-bold">
              {app.researchTitle ||
                `${isAr ? "طلب" : "Application"} #${app.id}`}
            </h1>
            <div className="flex flex-wrap items-center gap-3 mt-2">
              <Badge
                className={
                  STATUS_COLORS[app.status as ApplicationStatus] ||
                  "bg-gray-100 text-gray-700"
                }
              >
                {applicationStatusLabel(app.status as ApplicationStatus, isAr)}
              </Badge>
              {app.decisionVerified && app.humanDecisionAt &&
                (app.status === "approved" || app.status === "retracted") && (
                  <VerificationLink number={app.irbNumber} ar={isAr} />
                )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {app.applicantId === user?.id && canEditApplication(app) && (
              <Button variant="outline" size="sm" onClick={() => setLocation(`/apply/${app.id}/stage2`)}>
                {isAr ? "متابعة تحرير الطلب" : "Continue editing"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation(`/application/${app.id}/versions`)}
            >
              <History className="h-4 w-4 me-1" />{" "}
              {isAr ? "سجل الإصدارات" : "Version History"}
            </Button>
            {["approved", "rejected", "permanently_rejected", "retracted"].includes(app.status) &&
              (user?.id===app.applicantId || user?.role==="admin") &&
              (app.status!=="retracted" || !!app.retractedAt) &&
              app.decisionVerified &&
              app.humanDecisionAt && (
                <Button
                  onClick={() =>
                    window.open(
                      `/api/export/certificate/${app.id}`,
                      "_blank",
                      "noopener,noreferrer"
                    )
                  }
                >
                  <Download className="h-4 w-4 me-2" />{" "}
                  {isAr ? "تحميل الشهادة (PDF)" : "Download Certificate (PDF)"}
                </Button>
              )}
          </div>
        </div>

        {["approved", "rejected", "permanently_rejected", "retracted"].includes(
          app.status
        ) &&
          (!app.decisionVerified || !app.humanDecisionAt) && (
            <div
              role="status"
              className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
            >
              {isAr
                ? "هذا سجل قرار سابق دون توثيق للقرار البشري المخول. يتطلب إعادة تحقق من المؤسسة قبل إصدار أو تنزيل شهادة أو الاعتماد عليه للموافقة الأخلاقية."
                : "This historical decision has no recorded authorized human decision provenance. Institutional revalidation is required before a certificate can be issued or downloaded, or the record relied on as ethics approval."}
            </div>
          )}
        {active && <div className="mb-6"><CommitteeWork applicationId={app.id} /></div>}
        {app.applicantId === user?.id && app.status === "resubmission_required" && !app.humanDecisionAt && (
          <Card className="mb-6">
            <CardHeader>
              <CardTitle>{isAr ? "طلب تعديل" : "Revision requested"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {app.rejectionReason && <p dir="auto" className="whitespace-pre-wrap break-words">{app.rejectionReason}</p>}
              <Button onClick={() => setLocation(`/apply/${app.id}/stage1`)}>
                {isAr ? "تعديل الطلب وإعادة تقديمه" : "Revise and resubmit"}
              </Button>
            </CardContent>
          </Card>
        )}
        {app.applicantId === user?.id && !!app.humanDecisionAt &&
          (app.status === "resubmission_required" ||
            (["rejected", "permanently_rejected"].includes(app.status) && !!app.decisionVerified)) &&
          <ApplicantAppeal app={app} key={app.id} />}
        {screening && (
          <SubmissionScreeningPanel
            screening={screening}
            isAr={isAr}
            refresh={() => void refetch()}
            refreshing={isFetching}
          />
        )}
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  {isAr ? "المعلومات الأساسية" : "Basic Information"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {infoRow(
                  isAr ? "نوع البحث" : "Research Type",
                  researchTypeLabel(app.researchType as ResearchType, isAr)
                )}
                {infoRow(
                  isAr ? "فئة IRB" : "IRB Category",
                  reviewCategoryLabel(app.irbCategory as IrbCategory, isAr)
                )}
                {infoRow(
                  isAr ? "الباحث الرئيسي" : "Principal Investigator",
                  app.principalInvestigator
                )}
                {infoRow(isAr ? "البريد الإلكتروني" : "Email", app.piEmail)}
                {infoRow(isAr ? "المؤسسة" : "Institution", app.piInstitution)}
                {infoRow(isAr ? "القسم" : "Department", app.piDepartment)}
                {infoRow(
                  isAr ? "مصدر التمويل" : "Funding Source",
                  app.fundingSource
                )}
                {infoRow(
                  isAr ? "المدة المتوقعة" : "Duration",
                  app.estimatedDuration
                )}
              </CardContent>
            </Card>

            {app.studyProfileJson && (
              <Card className="print:hidden">
                <CardHeader>
                  <CardTitle className="text-lg">{isAr ? "تفاصيل الدراسة ومواقعها" : "Study details and sites"}</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {isAr ? "بيانات خاصة أدخلها الباحث. تحقق من الأذونات المطلوبة لكل موقع."
                      : "Private applicant report. Check the permissions required for each site."}
                  </p>
                </CardHeader>
                <CardContent>
                  <StudyProfileSummary json={app.studyProfileJson} ar={isAr} />
                </CardContent>
              </Card>
            )}

            {/* Research-type-specific info */}
            {(app.questionnaireFileUrl ||
              app.retrospectiveDataSource ||
              app.clinicalTrialDetails ||
              app.labHeadName) && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    {isAr
                      ? "معلومات خاصة بنوع البحث"
                      : "Research-Type Specific Information"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {app.questionnaireFileUrl && (
                    <div>
                      <p className="text-sm font-medium mb-1">
                        {isAr ? "ملف الاستبيان" : "Questionnaire File"}
                      </p>
                      <a
                        href={app.questionnaireFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-primary hover:underline"
                      >
                        {isAr ? "تحميل الملف" : "Download File"}
                      </a>
                    </div>
                  )}
                  {app.retrospectiveDataSource && (
                    <div>
                      <p className="text-sm font-medium mb-1">
                        {isAr ? "مصدر البيانات" : "Data Source"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {app.retrospectiveDataSource}
                      </p>
                    </div>
                  )}
                  {app.clinicalTrialDetails && (
                    <div>
                      <p className="text-sm font-medium mb-1">
                        {isAr
                          ? "تفاصيل التجربة السريرية"
                          : "Clinical Trial Details"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {app.clinicalTrialDetails}
                      </p>
                    </div>
                  )}
                  {app.labHeadName && (
                    <div>
                      <p className="text-sm font-medium mb-1">
                        {isAr ? "رئيس المختبر" : "Lab Head"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {app.labHeadName} — {app.labHeadEmail} —{" "}
                        {app.labHeadPhone}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Authors */}
            {authors && authors.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    {isAr ? "المؤلفون" : "Research Authors"}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {authors.map((a: any, i: number) => (
                      <div
                        key={a.id}
                        className="flex items-start gap-3 p-3 rounded-lg bg-muted/50"
                      >
                        <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center text-sm font-bold text-primary">
                          {i + 1}
                        </div>
                        <div>
                          <p className="text-sm font-medium">{a.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {a.email} • {a.institution} • {a.department}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {a.country} {a.phone ? `• ${a.phone}` : ""}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {app.researchObjectives && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    {isAr ? "تفاصيل البحث" : "Research Details"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {[
                    {
                      label: isAr ? "الأهداف" : "Objectives",
                      value: app.researchObjectives,
                    },
                    {
                      label: isAr ? "المنهجية" : "Methodology",
                      value: app.methodology,
                    },
                    {
                      label: isAr ? "حجم العينة" : "Sample Size",
                      value: app.sampleSize,
                    },
                    {
                      label: isAr ? "السكان المستهدفون" : "Target Population",
                      value: app.targetPopulation,
                    },
                    {
                      label: isAr ? "معايير الإدراج" : "Inclusion Criteria",
                      value: app.inclusionCriteria,
                    },
                    {
                      label: isAr ? "معايير الاستبعاد" : "Exclusion Criteria",
                      value: app.exclusionCriteria,
                    },
                    {
                      label: isAr ? "جمع البيانات" : "Data Collection",
                      value: app.dataCollectionMethods,
                    },
                    {
                      label: isAr ? "الموافقة المستنيرة" : "Informed Consent",
                      value: app.informedConsentProcess,
                    },
                    {
                      label: isAr ? "تقييم المخاطر" : "Risk Assessment",
                      value: app.riskAssessment,
                    },
                    {
                      label: isAr ? "تقييم الفوائد" : "Benefit Assessment",
                      value: app.benefitAssessment,
                    },
                    {
                      label: isAr ? "السرية" : "Confidentiality",
                      value: app.confidentialityMeasures,
                    },
                    {
                      label: isAr ? "تضارب المصالح" : "Conflict of Interest",
                      value: app.conflictOfInterest,
                    },
                  ]
                    .filter(f => f.value)
                    .map((f, i) => (
                      <div key={i}>
                        <p className="text-sm font-medium mb-1">{f.label}</p>
                        <p className="text-sm text-muted-foreground">
                          {f.value}
                        </p>
                      </div>
                    ))}
                </CardContent>
              </Card>
            )}

            {/* NCBE post-submission lifecycle: adverse events + amendments.
                Applicant and admins only — the byApplication queries are
                FORBIDDEN for assigned reviewers, so don't render for them. */}
            {app.submittedAt &&
              (user?.role === "admin" || app.applicantId === user?.id) && (
                <StudyLifecycle
                  applicationId={app.id}
                  canReport={
                    app.status === "approved" || user?.role === "admin"
                  }
                />
              )}
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  {isAr
                    ? "المراجعات الآلية الاسترشادية"
                    : "Advisory AI reviews"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm">
                    {isAr ? "المرحلة 1 (التصنيف)" : "Stage 1 (Classification)"}
                  </span>
                  <Badge variant="outline">{reviewLabel(stage1Review)}</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm">
                    {isAr ? "المرحلة 2 (الأخلاقيات)" : "Stage 2 (Ethics)"}
                  </span>
                  <Badge variant="outline">{reviewLabel(stage2Review)}</Badge>
                </div>
              </CardContent>
            </Card>

            {reviews && reviews.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    {isAr ? "مراجعات اللجنة" : "Committee Reviews"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {reviews.map((r: any) => (
                    <div
                      key={r.id}
                      className="flex items-start gap-3 p-3 rounded-lg bg-muted/50"
                    >
                      <div className="mt-0.5">
                        {r.status === "approved" ? (
                          <CheckCircle className="h-4 w-4 text-emerald-600" />
                        ) : r.status === "rejected" ? (
                          <XCircle className="h-4 w-4 text-red-600" />
                        ) : r.status === "expired" ? (
                          <Clock className="h-4 w-4 text-gray-400" />
                        ) : (
                          <Clock className="h-4 w-4 text-yellow-600" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">
                            {r.memberName}
                          </span>
                          <Badge
                            variant="outline"
                            className="text-xs capitalize"
                          >
                            {r.status}
                          </Badge>
                        </div>
                        {r.comments && (
                          <p className="text-xs text-muted-foreground mt-1">
                            {r.comments}
                          </p>
                        )}
                        {r.respondedAt && (
                          <p className="text-xs text-muted-foreground mt-1">
                            {isAr ? "الرد:" : "Responded:"}{" "}
                            {new Date(r.respondedAt).toLocaleString()}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {app.rejectionReason && (app.applicantId!==user?.id||!app.decisionVerified||!app.humanDecisionAt) && app.status!=="resubmission_required" && (
              <Card className="border-red-200">
                <CardHeader>
                  <CardTitle className="text-lg text-red-700">
                    {isAr ? "سبب الرفض" : "Rejection Reason"}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-red-600">{app.rejectionReason}</p>
                </CardContent>
              </Card>
            )}

            <RelatedLiterature key={`literature-${app.id}`} />

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  {isAr ? "الجدول الزمني" : "Timeline"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {infoRow(
                  isAr ? "تاريخ الإنشاء" : "Created",
                  new Date(app.createdAt).toLocaleString()
                )}
                {app.submittedAt &&
                  infoRow(
                    isAr ? "تاريخ التقديم" : "Submitted",
                    new Date(app.submittedAt).toLocaleString()
                  )}
                {app.approvedAt &&
                  infoRow(
                    isAr ? "تاريخ الموافقة" : "Approved",
                    new Date(app.approvedAt).toLocaleString()
                  )}
                {infoRow(
                  isAr ? "رقم التقديم" : "Submission #",
                  String(app.submissionCount)
                )}
              </CardContent>
            </Card>
          </div>
        </div>
        <div className="mt-6">
          {active && <DecisionPanel app={app} key={`${app.id}-${app.submissionCount}-${app.decisionRoute}`} />}
          {retractable && <RetractionPanel id={app.id} key={app.id} senior={senior} />}
        </div>
      </div>
    </div>
  );
}
