import { preparationEnabled } from "./intake";
import { parseStudyProfile, studyProfileIssue } from "../../shared/studyProfile";
import { canEditApplication } from "../../shared/applicationWorkflow";
import type { Application } from "../../drizzle/schema";

export { STAGE2_KEYS as STAGE2_FIELDS } from "../../shared/stage2Keys";
import { STAGE2_KEYS as STAGE2_FIELDS } from "../../shared/stage2Keys";

import { STAGE1_FIELDS, getRequiredFieldIssue } from "../../shared/applicationRequirements";
export { STAGE1_FIELDS, getRequiredFieldIssue, type RequiredFieldIssue } from "../../shared/applicationRequirements";

export function validateStageFieldIssues(data: Record<string, unknown>, fields: readonly string[]) {
  return fields.flatMap(field => {
    const reason = getRequiredFieldIssue(data[field]);
    return reason ? [{ field, reason }] : [];
  });
}

function isBlank(value: string | null | undefined): boolean {
  return getRequiredFieldIssue(value) !== null;
}

export function listMissingRequirements(app: Application): string[] {
  const missing: string[] = [];

  if (app.studyProfileJson != null) {
    const profile = parseStudyProfile(app.studyProfileJson);
    if (!profile || studyProfileIssue(profile, false)) missing.push("studyProfile");
  }

  if (!app.declarationHonesty) missing.push("declaration_honesty");
  if (!app.declarationNbceCertification) missing.push("declaration_nbce_certification");
  if (!app.declarationConsentTruth) missing.push("declaration_consent_truth");
  if (!app.declarationAcceptPolicy) missing.push("declaration_accept_policy");
  if (!app.declarationCompletedAt) missing.push("declaration_phase");

  for (const field of STAGE1_FIELDS) {
    // The platform assigns the review path, so applicants are never asked for it.
    if (field === "irbCategory") continue;
    const value = app[field];
    if (typeof value === "string" && isBlank(value)) missing.push(field);
    else if (value === null || value === undefined) missing.push(field);
  }

  if (app.researchType === "survey_questionnaire" && isBlank(app.questionnaireFileUrl)) {
    missing.push("questionnaire_file");
  }
  if (app.researchType === "retrospective" && isBlank(app.retrospectiveDataSource)) {
    missing.push("retrospective_data_source");
  }

  for (const field of STAGE2_FIELDS) {
    if (isBlank(app[field])) missing.push(field);
  }

  // Screening findings accompany the application; an outage or advisory score
  // must never prevent a complete protocol from reaching a human committee.

  return missing;
}

// A preparation receipt never records a training credential, participant
// consent or a formal submission. Keep full declarations mandatory for review.
export function listPreparationRequirements(app: Application) {
  return listMissingRequirements(app).filter(key => !key.startsWith("declaration_"));
}

/** Only the applicant-facing checklist can omit formal declarations. */
export function applicantChecklist(app: Application) {
  return preparationEnabled() ? listPreparationRequirements(app) : listMissingRequirements(app);
}

export function validateApplicationReadiness(app: Application): {
  readyToSubmit: boolean;
  missing: string[];
  status: Application["status"];
} {
  const missing = listMissingRequirements(app);
  const readyToSubmit =
    canEditApplication(app) &&
    missing.length === 0;
  return { readyToSubmit, missing, status: app.status };
}

export const IRB_REQUIREMENTS = {
  authority: "Use this checklist for the platform. Confirm the signed submission packet, supporting documents and any additional requirements with the responsible institution.",
  aiRole: "Draft assistance is optional. Each submission requires explicit consent to automatic external AI screening of that saved version. Processing may occur outside Saudi Arabia. Only authorized human review can grant ethics approval.",
  launchStatus: "Formal submissions may wait for reviewer assignment. Wait for documented approval and required site permissions before starting research.",
  studyTypes: [
    "clinical_trial",
    "observational",
    "retrospective",
    "survey_questionnaire",
    "case_study",
    "laboratory",
    "educational",
    "social_behavioral",
    "other",
  ] as const,
  irbCategories: ["full_board", "expedited", "exempt"] as const,
  // These are platform checks, not a substitute for the institution’s signed packet.
  requiredDocuments: [],
  conditionalDocuments: { survey_questionnaire: "questionnaire" },
  conditionalFields: { retrospective: "retrospectiveDataSource" },
  optionalDraftSteps: ["stage1_ai_review", "stage2_ai_review"],
  submissionSteps: [
    "stage1_basics",
    "stage2_protocol",
    "check_draft_and_fix_blockers",
    "confirm_declarations",
    "confirm_saved_revision_and_ai_screening_consent",
    "final_submit_to_committee",
  ],
};
