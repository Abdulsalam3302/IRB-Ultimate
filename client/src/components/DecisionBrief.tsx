import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { researchTypeLabel } from "@shared/applicationLabels";
import { labelStage1Text, stage1FieldLabel } from "@shared/stage1Fields";
import { labelStage2Text, stage2FieldLabel } from "@shared/stage2Fields";
import { parseStudyProfile, studyLabel } from "@shared/studyProfile";
import { swarmDomains, swarmPasses } from "@shared/submissionSwarm";
import { reviewView } from "@/lib/aiReviewPresentation";
import { StudyProfileSummary } from "./StudyProfileSummary";
import { screeningView, SwarmFindings } from "./SubmissionScreeningPanel";

type Application = inferRouterOutputs<AppRouter>["application"]["getById"];

// Read only the current submission. Never copy evidence or model text into the decision form.
export function DecisionBrief({ app, ar, owner }: { app: Application; ar: boolean; owner: boolean }) {
  const profile = parseStudyProfile(app.studyProfileJson);
  const pending = profile?.sites.filter(site => site.access === "pending").length ?? 0;
  const fields = [
    "researchObjectives", "methodology", "targetPopulation", "sampleSize",
    ...(app.researchType === "retrospective" ? ["retrospectiveDataSource" as const] : []),
    ...(app.researchType === "clinical_trial" ? ["clinicalTrialDetails" as const] : []),
    "dataCollectionMethods", "informedConsentProcess", "riskAssessment", "confidentialityMeasures",
  ] as const;
  return (
    <div className="min-w-0 divide-y rounded-lg border text-sm [overflow-wrap:anywhere] print:hidden">
      <details>
        <summary className="cursor-pointer px-3 py-2.5 font-medium">
          {ar ? "ملخص البروتوكول" : "Protocol brief"}
          {app.researchType && <> · {researchTypeLabel(app.researchType, ar)}</>}
          {profile?.specialty && <> · <bdi>{studyLabel("specialty", profile.specialty, ar)}</bdi></>}
          {profile && <> · {ar ? "المواقع" : "Sites"} {profile.sites.length}</>}
          {pending > 0 && <span className="text-amber-800 dark:text-amber-300">
            {" · "}{ar ? "أذونات معلقة" : "Permissions pending"} {pending}
          </span>}
        </summary>
        <dl className="space-y-2 px-3 pb-3">
          {fields.map(key => (
            <div key={key}>
              <dt className="text-xs font-medium text-muted-foreground">
                {key === "retrospectiveDataSource" || key === "clinicalTrialDetails"
                  ? stage1FieldLabel(key, ar) : stage2FieldLabel(key, ar)}
              </dt>
              <dd dir="auto" className="whitespace-pre-wrap">{app[key]?.trim() || (ar ? "غير مذكور" : "Not provided")}</dd>
            </div>
          ))}
        </dl>
        <div className="border-t p-3"><StudyProfileSummary json={app.studyProfileJson} ar={ar} /></div>
      </details>
      {owner && (app.decisionRoute === "standard" || app.decisionRoute === "attention") &&
        <OwnerFindings value={app.screening} ar={ar} />}
    </div>
  );
}

function OwnerFindings({ value, ar }: { value: Application["screening"]; ar: boolean }) {
  const result = screeningView(value);
  if (!result || result.audience || !["completed", "escalated"].includes(result.status)) return null;
  const { attention = [], swarm } = result;
  const stages = [reviewView(result.stage1), reviewView(result.stage2)];
  const signals = swarmPasses.flatMap(pass => {
    const panel = swarm?.[pass];
    return !panel || panel === "unavailable" ? [] : swarmDomains.map(domain => panel[domain].signal);
  });
  const red = signals.filter(signal => signal === "red_flag").length;
  const clarify = signals.filter(signal => signal === "clarify").length;
  const partial = !swarm || swarmPasses.some(pass => swarm[pass] === "unavailable")
    || stages.some(stage => stage.status !== "completed");
  return (
    <details>
      <summary className="cursor-pointer px-3 py-2.5 font-medium">
        {ar ? "نتائج الفحص الخاصة بالمالك" : "Owner-only screening findings"}
        {attention.length > 0 && <> · {ar ? "تنبيهات" : "Alerts"} {attention.length}</>}
        {!result.localChecksOnly && <>
          {red > 0 && <span className="text-destructive"> · {ar ? "مخاطر محتملة" : "Red flags"} {red}</span>}
          {clarify > 0 && <> · {ar ? "استيضاحات" : "Clarifications"} {clarify}</>}
          {partial && <> · {ar ? "الفحص غير مكتمل" : "Screening incomplete"}</>}
        </>}
      </summary>
      <div className="space-y-2 px-3 pb-3">
        {attention.length > 0 && <ul className="list-disc ps-5">
          {attention.map(item => <li key={item.id}>{ar ? item.titleAr : item.titleEn}</li>)}
        </ul>}
        {result.localChecksOnly ? (ar ? "فحوص محلية فقط" : "Local checks only") : <>
          {swarm && <SwarmFindings swarm={swarm} isAr={ar} />}
          {stages.map((stage, index) => (
            <div key={index}>
              <p className="font-medium">{ar ? "المرحلة" : "Stage"} {index + 1}</p>
              <p dir="auto">{stage.feedback
                ? (index ? labelStage2Text : labelStage1Text)(stage.feedback, ar)
                : (ar ? "لا توجد ملاحظات مسجلة" : "No feedback recorded")}</p>
            </div>
          ))}
        </>}
      </div>
    </details>
  );
}
