export const STAGE1_FIELDS = [
  "researchType",
  "irbCategory",
  "researchTitle",
  "principalInvestigator",
  "piEmail",
  "piInstitution",
  "piDepartment",
] as const;

export type RequiredFieldIssue = "empty" | "unresolved_placeholder";
/** Content presence is independent of scientific quality; short answers are not empty. */
export function getRequiredFieldIssue(value: unknown): RequiredFieldIssue | null {
  if (typeof value !== "string" || !value.replace(/[\u200B-\u200D\uFEFF]/g, "").trim()) return "empty";
  return /\[(?:STILL\s+MISSING|MISSING|NEEDS\s+APPLICANT|ASSUMPTION|TEMPLATE|BLOCKED)\b[^\]]*\]/i.test(value)
    ? "unresolved_placeholder" : null;
}

/** Map API check identifiers to the corresponding form controls. */
export function requirementPath(id: number, key: string, stage: 1 | 2) {
  if (key.startsWith("declaration_")) return `/apply/${id}/submit#declarations`;
  const control = key === "questionnaire_file" ? "questionnaireFileUrl"
    : key === "retrospective_data_source" ? "retrospectiveDataSource" : key;
  return `/apply/${id}/stage${stage}#${encodeURIComponent(control)}`;
}
