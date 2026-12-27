import { draftOnly } from "./intake";
import { canEditApplication } from "../../shared/applicationWorkflow";
import type { Application } from "../../drizzle/schema";
import { STAGE2_FIELDS as FIELD_LABELS } from "../../shared/stage2Fields";
import {
  applicantChecklist,
  STAGE2_FIELDS,
  validateApplicationReadiness,
} from "./irb.validation";
import { assessSubmissionQuality, submissionBlockers } from "../../shared/submissionQuality";

const LABELS: Record<string, [string, string]> = {
  studyProfile: ["Study sites and data sources", "مواقع الدراسة ومصادر البيانات"],
  researchType: ["Study type", "نوع الدراسة"],
  researchTitle: ["Research title", "عنوان البحث"],
  principalInvestigator: ["Principal investigator", "الباحث الرئيس"],
  piEmail: ["Investigator email", "البريد الإلكتروني للباحث"],
  piInstitution: ["Institution", "المؤسسة"],
  piDepartment: ["Department", "القسم"],
  questionnaire_file: ["Questionnaire attachment", "مرفق الاستبيان"],
  retrospective_data_source: ["Data source", "مصدر البيانات"],
  declaration_honesty: ["Accuracy declaration", "إقرار صحة المعلومات"],
  declaration_nbce_certification: [
    "Bioethics training declaration",
    "إقرار التدريب على أخلاقيات البحث",
  ],
  declaration_consent_truth: ["Consent declaration", "إقرار الموافقة"],
  declaration_accept_policy: ["Policy acceptance", "قبول السياسة"],
  declaration_phase: ["Complete declarations", "استكمال الإقرارات"],
};
function reviewState(
  value: string | null,
  score: number | null
): "not_reviewed" | "completed" | "unavailable" {
  if (value?.includes("[AI_UNAVAILABLE]")) return "unavailable";
  try {
    if (value && JSON.parse(value).status === "unavailable")
      return "unavailable";
  } catch {
    /* Legacy prose. */
  }
  return score == null ? "not_reviewed" : "completed";
}
export function getSubmissionReadiness(app: Application) {
  const alreadySubmitted = Boolean(
    app.submittedAt &&
    [
      "submitted",
      "under_review",
      "pending_admin",
      "approved",
      "rejected",
      "permanently_rejected",
      "retracted",
      "hidden",
    ].includes(app.status)
  );
  const missingFields = applicantChecklist(app).map(field => {
    const protocolField = FIELD_LABELS.find(item => item.key === field);
    const labels = protocolField
      ? [protocolField.en, protocolField.ar]
      : LABELS[field] || [field, field];
    return {
      field,
      stage: (STAGE2_FIELDS.includes(field as (typeof STAGE2_FIELDS)[number])
        ? 2
        : 1) as 1 | 2,
      labelEn: labels[0],
      labelAr: labels[1],
    };
  });
  const paused = draftOnly();
  // Problems the server refuses at submission. Empty answers are in missingFields.
  const fixes = alreadySubmitted ? [] : submissionBlockers(app);
  const unanswered = missingFields.filter(item => !item.field.startsWith("declaration_"));
  return {
    canSubmit:
      !paused && !alreadySubmitted && validateApplicationReadiness(app).readyToSubmit && !fixes.length,
    /** Everything is in place except the declarations, which can be confirmed while submitting. */
    readyToConfirm:
      !paused && !alreadySubmitted && canEditApplication(app) && !unanswered.length && !fixes.length,
    missingFields,
    fixes,
    blockers: alreadySubmitted
      ? [
          {
            code: "ALREADY_SUBMITTED",
            messageEn: "This application has already been submitted.",
            messageAr: "تم تقديم هذا الطلب بالفعل.",
          },
        ]
      : paused ? [{
          code: "DRAFT_ONLY",
          messageEn: "Your draft is saved. Formal submission will open after committee authorization.",
          messageAr: "مسودتك محفوظة. سيتاح التقديم الرسمي بعد اعتماد اللجنة.",
        }] : [],
    ai: {
      stage1: reviewState(app.stage1AiFeedback, app.stage1AiScore),
      stage2: reviewState(app.stage2AiFeedback, app.stage2AiScore),
    },
    // Instant, deterministic guidance that helps applicants exceed the minimum; never blocks submission.
    // After submission the same checks feed confidential screening, so they are not returned to the applicant.
    ...(alreadySubmitted ? {} : { quality: assessSubmissionQuality(app) }),
    alreadySubmitted,
  };
}
