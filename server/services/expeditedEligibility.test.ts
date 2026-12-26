import { describe, expect, it } from "vitest";
import { emptyStudyProfile, emptyStudySite } from "../../shared/studyProfile";
import { canAssessAnonymousRecords, canOfferExpedited } from "./expeditedEligibility";

type Protocol = Parameters<typeof canOfferExpedited>[0];
const application: Protocol = {
  irbCategory: "full_board",
  researchType: "observational",
  researchTitle: "Work patterns in the community",
  researchObjectives: "Estimate the prevalence of remote work.",
  methodology: "Cross-sectional, non-interventional study.",
  sampleSize: "120 volunteers",
  targetPopulation: "Adult community members",
  inclusionCriteria: "Residents aged 18+.",
  dataCollectionMethods: "Anonymous online form.",
  informedConsentProcess:
    "Voluntary opt-in after reading the information sheet.",
  riskAssessment: "Minimal risk of disclosure.",
  confidentialityMeasures: "No names or contact details are collected.",
  benefitAssessment: "Aggregate data for community planning.",
  clinicalTrialDetails: null,
  retrospectiveDataSource: null,
};
const eligible = (patch: Partial<Protocol>) =>
  canOfferExpedited({ ...application, ...patch }, "standard", 0);

describe("expedited review suggestions for human confirmation", () => {
  it.each([
    ["Medicine", "Hospital records", true],
    ["Surgery", "Hospital records", false],
    ["Genetics", "Registry or database", false],
    ["الوراثة", "Survey or interview", false],
    ["Pediatrics", "Hospital records", false],
    ["Medicine", "Laboratory or biobank", false],
    ["Medicine", "Genomics", false],
    ["Medicine", "بنك حيوي", false],
  ] as const)("checks the saved specialty and source for %s / %s", (specialty, source, expected) => {
    const studyProfileJson = JSON.stringify({
      ...emptyStudyProfile(), sector: "Healthcare", specialty,
      sites: [{ ...emptyStudySite(), name: "Test site", region: "Riyadh", source, access: "authorized" }],
    });
    expect(eligible({ studyProfileJson })).toBe(expected);
  });
  it("recognizes a provisional category without altering the application", () => {
    expect(canOfferExpedited(Object.freeze(application), "standard", 0)).toBe(
      true
    );
    expect(application.irbCategory).toBe("full_board");
  });
  it("recognizes an adult questionnaire and an existing records review", () => {
    expect(
      eligible({
        researchType: "survey_questionnaire",
        methodology: "Survey with no intervention",
      })
    ).toBe(true);
    expect(
      eligible({
        researchType: "retrospective",
        methodology: "Retrospective records review.",
        retrospectiveDataSource: "De-identified records",
        riskAssessment: "Risk is low.",
      })
    ).toBe(true);
  });
  it("recognizes Arabic evidence, diacritics and numerals", () => {
    expect(
      eligible({
        methodology: "دراسة مقطعية غير تدخلية",
        dataCollectionMethods: "استبيان إلكتروني",
        targetPopulation: "سكان المدينة",
        inclusionCriteria: "العمر ١٨ سنة فأكثر",
        riskAssessment: "مخاطر مُنخفضة جداً",
      })
    ).toBe(true);
  });
  it("does not accept a self-selected expedited category without affirmative evidence", () => {
    expect(
      eligible({
        irbCategory: "expedited",
        riskAssessment: "Safeguards detailed in protocol.",
      })
    ).toBe(false);
  });
  it.each([undefined, "pending", "attention", "failed", "unknown"])(
    "does not proceed on %s screening",
    route => {
      expect(canOfferExpedited(application, route, 0)).toBe(false);
    }
  );
  it.each([1, -1, NaN])(
    "requires an unambiguous absence of objections (%s)",
    rejections => {
      expect(canOfferExpedited(application, "standard", rejections)).toBe(
        false
      );
    }
  );
  it.each([
    { riskAssessment: "Anonymous responses" },
    { methodology: "Details in attachment" },
    { targetPopulation: "All visitors", inclusionCriteria: "All ages" },
    { irbCategory: "exempt" },
    { irbCategory: null },
  ] as const)(
    "does not infer eligibility from a provisional category or an exemption request (%#)",
    patch => {
      expect(eligible(patch)).toBe(false);
    }
  );
  describe.each(["expedited", "full_board"] as const)(
    "when filed under %s",
    irbCategory => {
      it.each([
        { researchType: "clinical_trial" },
        { researchType: "laboratory" },
        { researchType: null },
        { researchType: "retrospective" },
        { clinicalTrialDetails: "Phase 2 trial" },
        { informedConsentProcess: " " },
        { methodology: "[MISSING]" },
        { riskAssessment: null },
        { methodology: "Randomised controlled trial" },
        { researchTitle: "Testing a new medical device" },
        { researchObjectives: "Identify new potential risks" },
        { researchObjectives: "Test an investigational drug" },
        { dataCollectionMethods: "Increase the dose" },
        { methodology: "Observational study followed by an intervention" },
        { dataCollectionMethods: "Conduct invasive testing" },
        { riskAssessment: "Greater than minimal risk" },
        {
          riskAssessment:
            "Minimal risk overall, but high psychological risk for some.",
        },
        { riskAssessment: "Risks will be moderate. Low risk for a few." },
        { riskAssessment: "This is not a low-risk study." },
        { targetPopulation: "Adults and minors" },
        { inclusionCriteria: "Aged 16 to 22" },
        { targetPopulation: "Residents 16–35" },
        { targetPopulation: "Residents of all ages" },
        { targetPopulation: "Pregnant adults" },
        { dataCollectionMethods: "Collect identifiable information." },
        { researchTitle: "إجراء تجربة سريرية" },
        { riskAssessment: "مخاطر عالية" },
        { targetPopulation: "البالغون والأطفال" },
        { inclusionCriteria: "العمر أقل من ١٨" },
        { inclusionCriteria: "الفئة من ١٥ إلى ٢٤" },
        { riskAssessment: "المخاطر: متوسطة" },
        { researchObjectives: "اختبار جهاز طبي جديد" },
        { researchObjectives: "إضافة دواء جديد" },
        { researchObjectives: "دراسة أخطار جديدة محتملة" },
        { dataCollectionMethods: "سحب الدم" },
        { methodology: "دراسة تدخلية" },
        { methodology: "زيادة جرعة الدواء" },
      ] as const)(
        "keeps incomplete or concerning protocols off the shortcut (%#)",
        patch => {
          expect(eligible({ ...patch, irbCategory })).toBe(false);
        }
      );
    }
  );
});

describe("chair assessment of routine historical records", () => {
  const reports: Protocol = {
    ...application,
    researchType: "retrospective",
    retrospectiveDataSource: "Pre-existing routine operational records.",
    methodology: "Retrospective comparison of pre-intervention and post-intervention years.",
    targetPopulation: "Archive of annual service reports",
    inclusionCriteria: "Complete reports in both periods.",
    sampleSize: "Census of reports",
    dataCollectionMethods: "Secondary analysis. No patient contact.",
    informedConsentProcess: "A waiver of consent is requested.",
    riskAssessment: "No foreseeable physical or privacy risks.",
    confidentialityMeasures: "Anonymized at the source. No linking key exists.",
  };
  it("permits a human assessment without asserting adult ages or clearing the screening", () => {
    expect(canAssessAnonymousRecords(reports)).toBe(true);
    expect(canOfferExpedited(reports, "attention", 0)).toBe(false);
    expect(canOfferExpedited(reports, "standard", 0)).toBe(false);
  });
  it("supports an Arabic records protocol", () => {
    expect(canAssessAnonymousRecords({
      ...reports, retrospectiveDataSource: "تقارير روتينية جمعت سابقا",
      methodology: "دراسة استعادية", targetPopulation: "سجلات سابقة",
      informedConsentProcess: "طلب إعفاء دون تواصل مباشر",
      riskAssessment: "مخاطر منخفضة", dataCollectionMethods: "تحليل السجلات فقط",
      confidentialityMeasures: "إخفاء الهوية عند المصدر ولا يمكن ربط البيانات بالأفراد",
    })).toBe(true);
  });
  it.each([
    { researchType: "observational" },
    { clinicalTrialDetails: "Investigational treatment" },
    { methodology: "Retrospective review of a trial" },
    { methodology: "Retrospective analysis with a new intervention." },
    { methodology: "Retrospective review. We will implement a new program." },
    { methodology: "Retrospective review to identify new potential risks." },
    { inclusionCriteria: "Pediatric reports only." },
    { researchObjectives: "Linkable records for interviews with staff" },
    { dataCollectionMethods: "Contact patients for additional data" },
    { confidentialityMeasures: "Anonymized at source, linkage key retained." },
    { confidentialityMeasures: "Not anonymized at source. No linking key." },
    { informedConsentProcess: "Consent waiver denied" },
    { riskAssessment: "Minimal physical risk and high risk of disclosure" },
    { riskAssessment: "Risk unknown" },
    { retrospectiveDataSource: "Previous research study." },
    { targetPopulation: "People visiting the service." },
    { studyProfileJson: JSON.stringify({
      ...emptyStudyProfile(), sector: "Healthcare", specialty: "Medicine",
      sites: [{ ...emptyStudySite(), name: "Test site", region: "Riyadh", source: "Hospital records", access: "pending" }],
    }) },
  ] satisfies Partial<Protocol>[])("does not offer the assessment for %o", patch => {
    expect(canAssessAnonymousRecords({ ...reports, ...patch })).toBe(false);
  });
});
