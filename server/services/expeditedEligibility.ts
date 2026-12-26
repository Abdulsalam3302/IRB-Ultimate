import type { Application } from "../../drizzle/schema";
import { getRequiredFieldIssue } from "../../shared/applicationRequirements";
import { parseStudyProfile, studyProfileIssue } from "../../shared/studyProfile";

const requiredFields = [
  "researchTitle",
  "researchObjectives",
  "methodology",
  "sampleSize",
  "targetPopulation",
  "inclusionCriteria",
  "dataCollectionMethods",
  "informedConsentProcess",
  "riskAssessment",
  "confidentialityMeasures",
  "benefitAssessment",
] as const;

type Protocol = Pick<
  Application,
  | (typeof requiredFields)[number]
  | "researchType"
  | "irbCategory"
  | "clinicalTrialDetails"
  | "retrospectiveDataSource"
> & {studyProfileJson?: string | null};

function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}ـ]/gu, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\s\p{Pd}]+/gu, " ");
}

// These are grounds to defer to committee review, never evidence of eligibility.
// Keep exclusions independent of category, including when the filer chose expedited.
// See implementing regulations 10/19–23, https://www.uqn.gov.sa/details?p=19656
const concerns = [
  /\b(?:trial|trials|rct|intervention(?:s|al)?|placebo|randomi[sz](?:ed|ation)|treatment arm|experimental treatment)\b/,
  /(?:تجرب[هة]|تجارب|دراسة) (?:ال)?سريري|تدخل|تداخلي|علاج تجريبي|دواء وهمي|توزيع عشوائي/,
  /\b(?:new|novel|unlicensed|unapproved|experimental|investigational) (?:medical |study )?(?:drugs?|devices?|medications?|medicines?|vaccines?|treatments?|therap\w+|pharmaceuticals?)\b/,
  /(?:دواء|ادوية|عقار|اجهزة|جهاز|علاج|لقاح) (?:ال)?(?:طبي\S* )?(?:ال)?(?:جديد|تجريبي|غير مرخص)/,
  /\b(?:dos(?:e|es|age|ing)|invasive|biops\w*|venipuncture|blood (?:draw|sampl\w*)|injections?|surgery|surgical|x ray|radiation)\b/,
  /جرع|باضع|خزع|سحب (?:ال)?دم|عينات دم|حقن|جراح|اشعة سينية|اشعاع/,
  /\b(?:new|novel|unknown|emerging|unrecognized) (?:potential )?(?:risks?|hazards?|harms?)\b/,
  /(?:مخاطر|اخطار|خطر|اضرار) (?:ال)?(?:محتمل\S* )?(?:ال)?(?:جديد|غير معروف)/,
  /\b(?:greater than|more than|above|exceeds?|beyond|not|non) (?:a )?(?:minimal|low|negligible)\b/,
  /\b(?:high|moderate|significant|serious|elevated|substantial|uncertain|unknown) (?:\w+ ){0,2}(?:risks?|harm)\b/,
  /\brisks?[: ]+(?:\w+ ){0,3}(?:high|moderate|significant|serious|elevated|substantial|uncertain|unknown|not minimal)\b/,
  /(?:اكبر من|اكثر من|فوق|يتجاوز|تتجاوز|يفوق) (?:مستوى )?الحد الادنى|(?:خطر|مخاطر|اخطار|ضرر)[: ]+(?:\S+ ){0,2}(?:مرتفع|كبير|عال|متوسط|جسيم|غير محدد|غير معروف|غير منخفض)/,
  /\b(?:minors?|(?:school)?child(?:ren)?|pa?ediatric\w*|adolescen\w*|teen\w*|infants?|neonat\w*|pregnan\w*|prisoners?|detainees?|vulnerable|dementia|incapacitated|unable to consent|assent|guardian|refugees?)\b/,
  /طفل|اطفال|قاصر|القصر|مراهق|رضع|حديثي الولادة|حوامل|حامل|سجناء|سجين|معتقل|مستضعف|ناقص الاهلية|فاقد الاهلية|ولي الامر|وصي قانوني|لاجئ/,
  /(?:\b(?:under|below|younger than|less than)|دون|اقل من|اصغر من|<) ?18\b|(?:\baged?|\bages|عمر|اعمار|سن) (?:من )?(?:[0-9]|1[0-7])\b|\b(?:[0-9]|1[0-7]) (?:years? old|عاما|سنة)/,
  /\b(?:re identification|identifiable (?:data|records|information)|direct identifiers?|genetics?|genomics?|biobanks?|biometrics?|suicid\w*|sexual abuse|domestic violence)\b/,
  /اعادة تحديد الهوية|بيانات تعريفية|معلومات تعريفية|وراث[ية]|جين[ية]|بنك حيوي|بنوك حيوية|انتحار|اعتداء جنسي|عنف اسري/,
];

const lowRisk =
  /\b(?:minimal|low|negligible|no) (?:additional )?risks?\b|\brisks? (?:is |are )?(?:minimal|low|negligible)\b|(?:مخاطر|خطر|اخطار) (?:ال)?(?:دنيا|ادنى|منخفض|ضئيل|محدود|بسيط)|لا توجد (?:اي )?مخاطر/;
const observational =
  /\b(?:observational|cross sectional|retrospective|chart review|records? review|existing data|questionnaire|survey)\b|رصدية|مقطعية|استعادية|اثر رجعي|مراجعة السجلات|استبيان|استبانة|مسحية/;
const adults =
  /\badults?\b|\b18(?:\+| (?:years? )?(?:or (?:older|above)|and (?:above|over|older)))|بالغين|بالغون|البالغات|18 (?:سنة |عاما )?فاكثر/;
const mixedAges =
  /\ball ages\b|جميع الاعمار|\b(?:[0-9]|1[0-7])(?:\+| (?:to |الى )?\d{1,2}\b| (?:years?|سنة|عام))/;

/** Suggest a route to an authorized human. This never records a decision or changes a category. */
export function canOfferExpedited(
  app: Protocol,
  route: string | undefined,
  rejections: number
): boolean {
  if (route !== "standard" || rejections !== 0) return false;
  return passesProtocolChecks(app, false);
}

/** A private chair assessment, never an automated change to the review category.
 * The units here are reports, so a declaration that every participant is an
 * adult would be misleading. Require evidence specific to unlinked records. */
export function canAssessAnonymousRecords(app: Protocol) {
  if (app.researchType !== "retrospective") return false;
  const source = normalize(app.retrospectiveDataSource ?? "");
  const consent = normalize(app.informedConsentProcess ?? "");
  const privacy = normalize(app.confidentialityMeasures ?? "");
  return (
    !/\b(?:not|never) (?:fully |completely )?(?:anonymous|anonymi[sz]ed|de identified)|\b(?:denied|refused|rejected)\b|غير مجهول|رفض/.test([privacy, source, consent].join(". ")) &&
    /\b(?:retrospective|historical|look back)\b|استعادي|باثر رجعي/.test(normalize(app.methodology ?? "")) &&
    /\b(?:records?|reports?|incidents?|entries|files)\b|سجلات|تقارير|بلاغات|حوادث/.test(normalize(app.targetPopulation ?? "")) &&
    /\b(?:pre ?existing|existing|previously (?:collected|recorded))\b|سابقا|موجودة مسبقا/.test(source) &&
    /\b(?:routine|non ?research)\b|روتيني|لغير اغراض البحث/.test(source) &&
    /\b(?:no|without) (?:any )?(?:direct )?(?:patient |participant |human )?contact\b|(?:دون|لا يوجد) (?:اي )?تواصل/.test([consent, source, normalize(app.dataCollectionMethods ?? "")].join(". ")) &&
    /\b(?:waiver|waive)\b|اعفاء/.test(consent) &&
    /\b(?:anonymous|anonymi[sz]ed|de identified) (?:at (?:the )?source|before (?:receipt|transfer|release|access))\b|مجهولة الهوية (?:عند المصدر|قبل النقل)|اخفاء الهوية عند المصدر/.test(privacy) &&
    /\b(?:no|without) (?:a |any )?(?:master )?(?:linking |linkage |reidentification )keys?\b|\bcannot be linked\b|لا يمكن ربط|لا يوجد مفتاح (?:لل)?ربط/.test(privacy) &&
    passesProtocolChecks(app, true)
  );
}

function passesProtocolChecks(app: Protocol, records: boolean) {
  const profile = parseStudyProfile(app.studyProfileJson);
  if (app.studyProfileJson != null && (!profile || studyProfileIssue(profile, false))) return false;
  if (app.irbCategory !== "expedited" && app.irbCategory !== "full_board")
    return false;
  if (
    app.researchType !== "observational" &&
    app.researchType !== "retrospective" &&
    app.researchType !== "survey_questionnaire"
  )
    return false;
  if (
    app.clinicalTrialDetails?.trim() ||
    requiredFields.some(field => getRequiredFieldIssue(app[field]))
  )
    return false;
  if (
    app.researchType === "retrospective" &&
    getRequiredFieldIssue(app.retrospectiveDataSource)
  )
    return false;

  // Consider only the included population. Exclusion criteria often explicitly list minors.
  let protocol = normalize(
    [
      ...requiredFields.map(field => app[field]),
      app.retrospectiveDataSource,
      profile?.sector,
      profile?.specialty,
      profile?.sites.map(site => site.source).join(". "),
    ].join(". ")
  ).replace(
    /\bnon (?:interventional|invasive|identifiable)\b|\b(?:no|without) interventions?\b|غير (?:تدخلي|تداخلي|باضع)ة?|بدون تدخل|دون تدخل/g,
    ""
  );
  const population = normalize(
    [app.targetPopulation, app.inclusionCriteria].join(". ")
  );
  if (records) {
    if (profile?.sites.some(site => site.access === "pending")) return false;
    // Historical period labels in a records comparison do not themselves
    // describe an intervention assigned by the researchers.
    protocol = protocol.replace(/\b(?:pre|post) intervention(?=[.,;:)\s]|$)/g, "");
    if (/\b(?:we|researchers|investigators|research team|study team) (?:will )?(?:introduc|implement|deliver|perform|start|contact)|\b(?:contact|enrol|call|follow up with) (?:the )?(?:staff|patients|participants|individuals)|\b(?:can be linked|not anonymi[sz]ed|will be contacted|retain\w* (?:a |the )?(?:key|names?|identifiers?))\b/.test(protocol)) return false;
    if (/\b(?:recruit\w*|prospective|interviews?|surveys?|questionnaires?|assign\w*|administer\w*|recontact\w*|reidentify|reidentification|pseudonym\w*|coded records?|linkable|uncensored|unredacted|unmasked|record linkage)\b|تجنيد|مستقبلي|مقابلات|استبيان|تخصيص|اعادة التعرف/.test(protocol)) return false;
  }
  if (
    mixedAges.test(population) ||
    concerns.some(pattern => pattern.test(protocol))
  )
    return false;

  // All requests need affirmative, field-specific evidence before
  // the signer can consider a different pathway. Anonymity alone is insufficient.
  const risk = normalize(app.riskAssessment ?? "");
  return (
    (lowRisk.test(risk) || (records && /\bno foreseeable (?:(?:(?:and |or )?(?:physical|psychological|privacy|social|emotional|financial),? ){0,6})risks?\b/.test(risk))) &&
    observational.test(
      normalize(
        [
          app.methodology,
          app.dataCollectionMethods,
          app.retrospectiveDataSource,
        ].join(" ")
      )
    ) &&
    (records || adults.test(population))
  );
}
