import { describe, expect, it } from "vitest";
import { isGibberish, submissionBlockers, type BlockerInput } from "./submissionQuality";
import { testProtocol } from "./testProtocol";

const codes = (patch: BlockerInput = {}) => submissionBlockers({ ...testProtocol, ...patch }).map(item => `${item.code}:${item.field}`);
const records: BlockerInput = {
  researchType: "retrospective", methodology: "Retrospective chart review of adult admissions with regression analysis.",
  dataCollectionMethods: "Two researchers extract coded data from existing records.", retrospectiveDataSource: "Electronic records, with permission from the records department.",
  informedConsentProcess: "Waiver requested because the study only uses past records.",
};

// Short applications that a real committee could review. None may be blocked.
const real: [string, BlockerInput][] = [
  ["the shared test study", {}],
  ["a short anonymous survey", { researchTitle: "Burnout in Saudi residents", methodology: "Anonymous online survey analysed with SPSS.", dataCollectionMethods: "Google Form shared by programme directors.", confidentialityMeasures: "Anonymous. No names or emails are collected.", sampleSize: "All residents (about 300)." }],
  ["a census without a number", { sampleSize: "All eligible staff will be invited." }],
  ["saturation in interviews", { methodology: "Qualitative interviews with thematic analysis.", dataCollectionMethods: "Audio-recorded interviews of 30 minutes in a private room.", sampleSize: "Until saturation." }],
  ["sample size in words", { sampleSize: "Fifty nurses." }],
  ["same people in two fields", { targetPopulation: "Adults aged 18 or older attending the clinic.", inclusionCriteria: "Adults aged 18 or older attending the clinic." }],
  ["a one-word population", { targetPopulation: "Nurses", conflictOfInterest: "None", exclusionCriteria: "None" }],
  ["records with permission", records],
  ["records with a public source", { ...records, retrospectiveDataSource: "Publicly available national dataset." }],
  ["names removed before analysis", { ...records, confidentialityMeasures: "Names are removed before analysis, so the working file is anonymous." }],
  ["children in records with a waiver", { ...records, targetPopulation: "Children admitted with head injury." }],
  ["a child study with guardian consent", { targetPopulation: "Children aged 8 to 12 years.", informedConsentProcess: "Written guardian consent and child assent." }],
  ["pregnant women with free choice", { targetPopulation: "Pregnant women in antenatal clinics.", informedConsentProcess: "Written consent. Refusing will not affect care." }],
  ["a registered trial", { researchType: "clinical_trial", methodology: "Randomised trial of two doses with blinded assessment of pain.", clinicalTrialDetails: "Will be registered at ClinicalTrials.gov before enrolment." }],
  ["a trial with an SFDA plan", { researchType: "clinical_trial", methodology: "Open label trial of a new inhaler over eight weeks.", clinicalTrialDetails: "SFDA approval will be obtained first." }],
  ["a literature review without consent", { researchType: "other", researchTitle: "Systematic review of asthma apps", methodology: "Systematic review following PRISMA with narrative synthesis.", dataCollectionMethods: "Search of PubMed and Embase for published studies.", informedConsentProcess: "Not applicable.", sampleSize: "All eligible studies." }],
  ["a single case report", { researchType: "case_study", researchTitle: "Late diagnosis of appendicitis", methodology: "Descriptive report of one case from the written notes.", sampleSize: "Single patient" }],
  ["acronyms and lab terms", { methodology: "Cross-sectional HbA1c, LDL, HDL and TSH audit using SPSS, with ANOVA and chi-square tests.", researchObjectives: "Compare HbA1c and LDL between T2DM groups." }],
  ["a Google Form that hides emails", { dataCollectionMethods: "Google Form. Email collection is switched off and no names are requested.", confidentialityMeasures: "Responses are anonymous." }],
  ["a short Arabic survey", { researchTitle: "جودة النوم لدى الممرضين في الرياض", researchObjectives: "قياس متوسط ساعات النوم.", methodology: "دراسة مقطعية باستبيان إلكتروني وتحليل وصفي.", dataCollectionMethods: "استبيان إلكتروني مجهول الهوية من عشرين سؤالاً.", sampleSize: "٢٠٠ ممرض", targetPopulation: "الممرضون", inclusionCriteria: "على رأس العمل", exclusionCriteria: "لا يوجد", informedConsentProcess: "يوافق المشارك بعد قراءة المعلومات، والمشاركة طوعية.", riskAssessment: "مخاطر في حدها الأدنى", benefitAssessment: "تحسين جداول العمل", confidentialityMeasures: "لا نجمع الأسماء أو أرقام الهوية.", conflictOfInterest: "لا يوجد" }],
  ["an Arabic record review", { ...records, researchTitle: "أسباب إعادة التنويم خلال شهر", methodology: "دراسة استعادية لمراجعة ملفات المرضى البالغين.", dataCollectionMethods: "استخراج البيانات من الملفات الإلكترونية وترميزها.", sampleSize: "جميع الملفات خلال ثلاث سنوات", retrospectiveDataSource: "ملفات المستشفى بإذن من إدارة السجلات.", informedConsentProcess: "نطلب الإعفاء لأن البيانات سابقة." }],
];

describe("submission blockers leave real short studies alone", () => {
  it.each(real)("%s", (_, patch) => { expect(codes(patch)).toEqual([]); });
});

describe("submission blockers stop clear problems", () => {
  it.each([
    ["a placeholder", { benefitAssessment: "TBD" }, "placeholder:benefitAssessment"],
    ["an Arabic placeholder", { sampleSize: "يُحدد لاحقاً" }, "placeholder:sampleSize"],
    ["keyboard mashing", { methodology: "asdfasdf qwerty lkjh asdf qwer zxcv asdf zxcvb asdf qwer asdf" }, "not_an_answer:methodology"],
    ["Arabic keyboard mashing", { riskAssessment: "شسيبل ضصثقف شسيبلا" }, "not_an_answer:riskAssessment"],
    ["random letters", { researchObjectives: "Hgfkdl prtwqz bnmkts dfgrtk" }, "not_an_answer:researchObjectives"],
    ["one word repeated", { riskAssessment: "risk risk risk risk risk risk" }, "not_an_answer:riskAssessment"],
    ["filler words", { principalInvestigator: "test" }, "not_an_answer:principalInvestigator"],
    ["the same answer pasted", { riskAssessment: testProtocol.researchObjectives }, "pasted_text:riskAssessment"],
    ["a thin title", { researchTitle: "My study" }, "title_too_short:researchTitle"],
    ["thin methods", { methodology: "Survey.", dataCollectionMethods: "Online." }, "methods_too_short:methodology"],
    ["no sample size", { sampleSize: "Enough people" }, "sample_size:sampleSize"],
    ["children without a guardian", { targetPopulation: "School children aged 9 to 11." }, "minor_safeguards:informedConsentProcess"],
    ["prisoners without a safeguard", { targetPopulation: "Adult prisoners.", informedConsentProcess: "Written consent." }, "vulnerable_safeguards:informedConsentProcess"],
    ["no consent process", { informedConsentProcess: "Not needed." }, "consent_process:informedConsentProcess"],
    ["a trial without registration", { researchType: "clinical_trial", clinicalTrialDetails: "Two arms." }, "trial_registration:clinicalTrialDetails"],
    ["a trial that refuses registration", { researchType: "clinical_trial", clinicalTrialDetails: "No registration is planned." }, "trial_registration:clinicalTrialDetails"],
    ["records without permission", { ...records, retrospectiveDataSource: "Old paper charts." }, "data_access:retrospectiveDataSource"],
    ["anonymous but collects names", { dataCollectionMethods: "The questionnaire collects full names and national ID numbers.", confidentialityMeasures: "All data are anonymous." }, "not_anonymous:confidentialityMeasures"],
    ["Arabic anonymity contradiction", { dataCollectionMethods: "نسجل اسم المشارك ورقم الجوال في الاستبيان.", confidentialityMeasures: "البيانات مجهولة الهوية." }, "not_anonymous:confidentialityMeasures"],
  ] as [string, BlockerInput, string][])("%s", (_, patch, expected) => { expect(codes(patch)).toContain(expected); });

  it("gives every message in two languages with a field and a page", () => {
    const items = submissionBlockers({ ...testProtocol, researchTitle: "test", methodology: "asdf asdf", sampleSize: "some", informedConsentProcess: "none" });
    expect(items.length).toBeGreaterThanOrEqual(4);
    for (const item of items) {
      expect(item.messageEn).toMatch(/[a-z]/);
      expect(item.messageAr).toMatch(/[\u0600-\u06ff]/);
      expect(item.messageEn + item.messageAr).not.toContain("—");
      expect([1, 2]).toContain(item.stage);
    }
    expect(new Set(items.map(item => item.field)).size).toBe(items.length);
  });
  it("leaves empty fields to the list of missing answers", () => {
    expect(submissionBlockers({})).toEqual([]);
  });
  it.each(["Property tax and poverty", "Strengths of the programme", "رعاية المرضى في المنازل", "Dr. Khalid Al-Harbi", "KFSH&RC", "MBSC", "O'Neill"])("reads %s as real text", value => {
    expect(isGibberish(value)).toBe(false);
  });
});
