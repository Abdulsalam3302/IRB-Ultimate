import { useAuth } from "@/_core/hooks/useAuth";
import { Stage2ReviewResult } from "@/components/Stage2ReviewResult";
import { Button } from "@/components/ui/button";
import { reviewView } from "@/lib/aiReviewPresentation";
import { stage1FieldLabel, labelStage1Text } from "@shared/stage1Fields";
import { SWARM_DOMAINS, SWARM_PASSES, swarmDomains, swarmPasses, type SubmissionSwarm } from "@shared/submissionSwarm";
export type ScreeningView = {
  status: "pending" | "running" | "completed" | "escalated";
  outcome?: "ready_for_human_decision" | "human_review_required";
  stage1?: unknown;
  stage2?: unknown;
  swarm?: SubmissionSwarm;
  localChecksOnly?: boolean;
  /** Non-owners receive progress only. */
  audience?: "applicant";
  /** Deterministic checks for the owner. */
  attention?: { id: string; titleEn: string; titleAr: string }[];
};

export function isSwarm(value: unknown): value is SubmissionSwarm {
  if (!value || typeof value !== "object") return false;
  return swarmPasses.every(pass => {
    const panel = (value as SubmissionSwarm)[pass];
    if (panel === "unavailable") return true;
    return panel && swarmDomains.every(domain => {
      const item = panel[domain];
      return item && ["red_flag", "clarify", "clear"].includes(item.signal)
        && typeof item.finding === "string" && typeof item.action === "string";
    });
  });
}

export function screeningView(value: unknown): ScreeningView | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("status" in value) ||
    !["pending", "running", "completed", "escalated"].includes(
      String(value.status)
    )
  )
    return null;
  const source = value as Record<string, unknown>;
  if (source.audience === "applicant") {
    return {
      audience: "applicant",
      status: source.status === "pending" || source.status === "running" ? source.status : "completed",
    };
  }
  return {
    status: source.status as ScreeningView["status"],
    outcome:
      source.outcome === "ready_for_human_decision" ||
      source.outcome === "human_review_required"
        ? source.outcome
        : undefined,
    stage1: source.stage1,
    stage2: source.stage2,
    swarm: isSwarm(source.swarm) ? source.swarm : undefined,
    localChecksOnly: source.localChecksOnly === true,
    attention: Array.isArray(source.attention)
      ? source.attention.filter(
          (item): item is { id: string; titleEn: string; titleAr: string } =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof (item as Record<string, unknown>).id === "string" &&
            typeof (item as Record<string, unknown>).titleEn === "string" &&
            typeof (item as Record<string, unknown>).titleAr === "string"
        )
      : undefined,
  };
}

export function SwarmFindings({ swarm, isAr }: { swarm: SubmissionSwarm; isAr: boolean }) {
  const language = isAr ? 1 : 0;
  const items = swarmPasses.flatMap(pass => {
    const panel = swarm[pass];
    if (panel === "unavailable") return [];
    return swarmDomains.map(domain => ({ ...panel[domain], pass, domain }));
  });
  const urgent = items.filter(item => item.signal === "red_flag");
  const clarify = items.filter(item => item.signal === "clarify");
  const clear = items.filter(item => item.signal === "clear");
  function rows(list: typeof items) {
    return list.map(({ pass, domain, finding, action, signal }) => (
      <div key={pass + domain} className="space-y-1 border-t py-3 text-sm break-words">
        <p className="font-medium">
          {signal === "red_flag" && <span className="text-destructive">{isAr ? "تنبيه مهم · " : "Red flag · "}</span>}
          {signal === "clarify" && (isAr ? "استيضاح · " : "Clarify · ")}
          {SWARM_DOMAINS[domain][language]} · {SWARM_PASSES[pass][language]}
        </p>
        <p dir="auto">{finding}</p>
        {action && <p dir="auto" className="font-medium">{action}</p>}
      </div>
    ));
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <h3 className="font-semibold">{isAr ? "الفحص الآلي لمجالات الأخلاقيات" : "Automatic ethics checks"}</h3>
      <p className="text-xs text-muted-foreground">
        {isAr
          ? "قراءتان آليتان لنص البروتوكول. راجع المرفقات والأدلة الأصلية قبل مشاركة الملاحظات."
          : "Two AI assessments of the protocol text. Check the original evidence and attachments before sharing feedback."}
      </p>
      {swarmPasses.map(pass => swarm[pass] === "unavailable" && (
        <p key={pass} className="text-sm font-medium">
          {SWARM_PASSES[pass][language]} · {isAr ? "الفحص غير متاح، راجع يدوياً." : "Assessment unavailable. Review manually."}
        </p>
      ))}
      {rows(urgent)}
      {rows(clarify)}
      {clear.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            {isAr ? "نتائج بلا ملاحظات" : "Findings without concerns"} ({clear.length})
          </summary>
          {rows(clear)}
        </details>
      )}
    </div>
  );
}

function ApplicantProgress({
  screening,
  isAr,
  refresh,
  refreshing,
}: {
  screening: ScreeningView;
  isAr: boolean;
  refresh: () => void;
  refreshing: boolean;
}) {
  const active =
    screening.status === "pending" || screening.status === "running";
  return (
    <section
      aria-labelledby="submission-progress-title"
      className="mb-6 rounded-xl border bg-card p-4 sm:p-5 space-y-3"
    >
      <h2 id="submission-progress-title" className="font-semibold">
        {isAr ? "حالة طلبك" : "Your application status"}
      </h2>
      <p role="status" className="font-medium">
        {active
          ? isAr
            ? "تم استلام طلبك — الفحوص الأولية جارية"
            : "Application received — initial checks in progress"
          : isAr
            ? "تم تسجيل الطلب"
            : "Application recorded"}
      </p>
      <p className="text-sm text-muted-foreground">
        {isAr
          ? "قد يبقى الطلب في قائمة الانتظار بعد الفحص الأولي حتى يُكلَّف مراجع مؤهل. تابع حالة الطلب هنا للاطلاع على أي تعديلات مطلوبة أو قرار موثّق. لا يجيز الفحص بدء البحث."
          : "After initial checks, an application may wait for reviewer assignment. Check the application status here for revision requests or a recorded decision. Screening does not authorize research."}
      </p>
      {active && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={refresh}
        >
          {isAr ? "تحديث الحالة" : "Refresh status"}
        </Button>
      )}
    </section>
  );
}
export function SubmissionScreeningPanel({
  screening,
  isAr,
  refresh,
  refreshing,
}: {
  screening: ScreeningView;
  isAr: boolean;
  refresh: () => void;
  refreshing: boolean;
}) {
  const { user, loading, error } = useAuth();
  if (screening.audience === "applicant" || loading || error || user?.role !== "admin" || user.isOwner !== true)
    return (
      <ApplicantProgress
        screening={screening}
        isAr={isAr}
        refresh={refresh}
        refreshing={refreshing}
      />
    );
  const active =
    screening.status === "pending" || screening.status === "running";
  const status =
    screening.status === "pending"
      ? isAr
        ? "بانتظار الفحص الاسترشادي"
        : "Advisory screening queued"
      : screening.status === "running"
        ? isAr
          ? "الفحص الاسترشادي جارٍ"
          : "Advisory screening in progress"
        : screening.status === "escalated" ||
            screening.outcome === "human_review_required"
          ? isAr
            ? "مطلوب متابعة المراجعة البشرية"
            : "Human review follow-up required"
          : isAr
            ? "اكتمل الفحص الاسترشادي"
            : "Advisory screening complete";
  return (
    <section
      aria-labelledby="submission-screening-title"
      className="mb-6 rounded-xl border bg-card p-4 sm:p-5 space-y-3"
    >
      <h2 id="submission-screening-title" className="font-semibold">
        {isAr ? "حالة فحص الطلب المقدّم" : "Submitted application screening"}
      </h2>
      <p role="status" className="font-medium">
        {status}
      </p>
      <p className="text-sm text-muted-foreground">
        {active
          ? isAr
            ? "حُفظ الطلب للتقديم، ويجري الفحص في الخلفية. يمكنك مغادرة الصفحة والعودة لاحقاً؛ لا حاجة إلى إعادة التقديم."
            : "Your submission is recorded and screening runs in the background. You can leave and return later; there is no need to submit again."
          : isAr
            ? "نتائج الفحص مساعدة للمراجعين. لا تُعد موافقة أخلاقية ولا تجيز بدء البحث؛ يلزم القرار البشري المخول."
            : "Screening supports reviewers. It is not ethics approval and does not authorize research to begin; an authorized human decision is still required."}
      </p>
      {screening.attention && screening.attention.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">
            {isAr ? "عناصر تتطلب انتباه المراجع" : "Items needing reviewer attention"}
          </p>
          <ul className="mt-1 list-disc ps-5">
            {screening.attention.map(item => (
              <li key={item.id}>{isAr ? item.titleAr : item.titleEn}</li>
            ))}
          </ul>
        </div>
      )}
      {screening.localChecksOnly && <p className="text-sm">{isAr
        ? "لم يُصرح بالفحص الخارجي. أُجريت الفحوص المحلية ويستمر الطلب في مسار المراجعة البشرية."
        : "External screening was not authorized. Local checks ran and the submission remains with human reviewers."}</p>}
      {!screening.localChecksOnly && screening.swarm && <SwarmFindings swarm={screening.swarm} isAr={isAr} />}
      {!screening.localChecksOnly && [1, 2].map(stage => {
        const result = stage === 1 ? screening.stage1 : screening.stage2;
        return result ? (
          <details key={stage}>
            <summary className="cursor-pointer text-sm font-medium">
              {isAr ? `ملاحظات المرحلة ${stage}` : `Stage ${stage} feedback`}
            </summary>
            <div className="mt-3">
              <Stage2ReviewResult
                idPrefix={`submitted-stage${stage}`}
                result={reviewView(result)}
                isAr={isAr}
                fieldLabel={
                  stage === 1 ? key => stage1FieldLabel(key, isAr) : undefined
                }
                formatText={
                  stage === 1 ? text => labelStage1Text(text, isAr) : undefined
                }
                submitted
              />
            </div>
          </details>
        ) : null;
      })}
      {active && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={refresh}
        >
          {isAr ? "تحديث الحالة" : "Refresh status"}
        </Button>
      )}
    </section>
  );
}
