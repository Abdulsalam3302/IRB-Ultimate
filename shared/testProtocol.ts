/** A short, complete and fictional study. Tests that submit an application use
 * it, because a submission must pass the same checks as a real one. */
export const testProtocol = {
  researchType: "observational" as const,
  researchTitle: "Synthetic study of sleep in office staff",
  principalInvestigator: "Synthetic Investigator",
  piInstitution: "Synthetic test institution",
  piDepartment: "Synthetic department",
  researchObjectives: "Primary objective: estimate average sleep hours in office staff.",
  methodology: "Cross-sectional observational study. Participants fill in one online questionnaire. Analysis uses descriptive statistics.",
  sampleSize: "100 synthetic participants, enough for a 10% margin of error.",
  targetPopulation: "Adult office staff.",
  inclusionCriteria: "Adults aged 18 or older who work in an office.",
  exclusionCriteria: "Incomplete questionnaires.",
  dataCollectionMethods: "Online questionnaire with a study number for each participant.",
  informedConsentProcess: "Participants read an information sheet and agree before starting. Taking part is voluntary.",
  riskAssessment: "Minimal risk. Participants may skip any question.",
  benefitAssessment: "No direct benefit. Results may improve working hours.",
  confidentialityMeasures: "Data are coded, encrypted and deleted after five years.",
  conflictOfInterest: "No conflict of interest.",
};
