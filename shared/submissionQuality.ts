import { STAGE2_FIELDS } from "./stage2Fields";
import { STAGE1_FIELD_LABELS } from "./stage1Fields";
import { parseStudyProfile } from "./studyProfile";
import { affirmed, normalizeProtocolText, protocolSentences, protocolSignals } from "./protocolSignals";

/**
 * Two layers. `submissionBlockers` lists clear problems that stop a submission
 * until they are fixed. `assessSubmissionQuality` gives advice only.
 *
 * Deterministic, instant pre-submission quality guidance (no AI call, no cost).
 *
 * These checks look for the elements research ethics committees most often
 * return applications for — under the Saudi Law of Ethics of Research on
 * Living Creatures and its Implementing Regulations (NCBE), the Personal Data
 * Protection Law, and international guidance (Declaration of Helsinki, ICH E6
 * GCP, CIOMS). They are recommendations to help applicants submit above the
 * minimum standard and never replace human review.
 * Keyword matching is bilingual (English/Arabic) and intentionally lenient.
 */
export type QualityStatus = "pass" | "improve" | "attention";
export type QualityItem = {
  id: string;
  status: QualityStatus;
  field: string;
  stage: 1 | 2;
  titleEn: string;
  titleAr: string;
  tipEn: string;
  tipAr: string;
};
export type SubmissionQuality = {
  score: number;
  level: "excellent" | "good" | "needs_work";
  items: QualityItem[];
};

type QualityInput = Partial<Record<
  | "researchType" | "irbCategory" | "researchTitle" | "fundingSource" | "estimatedDuration"
  | "researchObjectives" | "methodology" | "sampleSize" | "targetPopulation" | "inclusionCriteria"
  | "exclusionCriteria" | "dataCollectionMethods" | "informedConsentProcess" | "riskAssessment"
  | "benefitAssessment" | "confidentialityMeasures" | "conflictOfInterest" | "clinicalTrialDetails"
  | "retrospectiveDataSource",
  string | null | undefined
>>;

const text = (value: string | null | undefined) => (typeof value === "string" ? value : "").trim();
const has = (value: string, pattern: RegExp) => pattern.test(value);

const PLACEHOLDER = /\[(?:MISSING|STILL MISSING|NEEDS APPLICANT|ASSUMPTION|BLOCKED)[^\]]*\]|\b(?:TBD|TODO|lorem ipsum|xxx+)\b|\?\?\?|يُحدد لاحقاً|سيتم تحديده لاحقاً/i;
const VULNERABLE = /\b(?:child(?:ren)?|minors?|paediatric|pediatric|adolescen\w*|infants?|neonat\w*|under\s*18|students?|employees?|staff members?|pregnan\w*|prisoners?|detainees?|dementia|cognitive(?:ly)? impair\w*|intellectual disabilit\w*|refugees?)\b|أطفال|الأطفال|طفل|قاصر|القصر|المراهقين|حديثي الولادة|طلاب|الطلاب|طالبات|موظف|الموظفين|حوامل|الحوامل|سجناء|الخرف|ضعف إدراكي|إعاقة ذهنية|لاجئين/i;
const VULNERABLE_SAFEGUARD = /\bassent\b|guardian|parent(?:al)? (?:consent|permission)|legally authori[sz]ed|\bLAR\b|without (?:any )?(?:coercion|pressure)|not (?:be )?coerc|no academic (?:penalty|consequence)|independent (?:person|recruiter)|will not affect (?:their|grades|employment|care)|ولي الأمر|أولياء الأمور|موافقة الطفل|الوصي|الممثل القانوني|دون إكراه|دون ضغط|لن يؤثر/i;

/** Checks whose failure always needs a reviewer's attention after submission. */
export const ATTENTION_CHECKS = {
  vulnerable_safeguards: ["Vulnerable participants without described safeguards", "فئات مستضعفة دون ضمانات موصوفة"],
  no_placeholders: ["Unresolved placeholders in the submitted text", "عناصر ناقصة غير محلولة في النص المقدم"],
  trial_registration: ["Clinical trial without registration or SFDA pathway", "تجربة سريرية دون خطة تسجيل أو مسار الهيئة العامة للغذاء والدواء"],
} as const;
export type AttentionCheck = keyof typeof ATTENTION_CHECKS;
export function isAttentionCheck(value: unknown): value is AttentionCheck {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ATTENTION_CHECKS, value);
}

function item(id: string, ok: boolean, field: string, stage: 1 | 2, titleEn: string, titleAr: string, tipEn: string, tipAr: string, severe = false): QualityItem {
  return { id, status: ok ? "pass" : severe ? "attention" : "improve", field, stage, titleEn, titleAr, tipEn, tipAr };
}

export function assessSubmissionQuality(app: QualityInput): SubmissionQuality {
  const f = {
    type: text(app.researchType),
    objectives: text(app.researchObjectives),
    methodology: text(app.methodology),
    sample: text(app.sampleSize),
    population: `${text(app.targetPopulation)} ${text(app.inclusionCriteria)}`,
    inclusion: text(app.inclusionCriteria),
    consent: text(app.informedConsentProcess),
    risk: text(app.riskAssessment),
    confidentiality: text(app.confidentialityMeasures),
    coi: text(app.conflictOfInterest),
    trial: `${text(app.clinicalTrialDetails)} ${text(app.methodology)} ${text(app.dataCollectionMethods)}`,
  };
  const items: QualityItem[] = [];
  const retrospective = f.type === "retrospective" || /retrospective|chart review|medical records|existing data|بأثر رجعي|السجلات الطبية|بيانات موجودة/i.test(`${f.methodology} ${text(app.retrospectiveDataSource)}`);
  const caseStudy = f.type === "case_study";

  items.push(item("primary_objective", has(f.objectives, /primary|main (?:aim|objective)|aim(?:s)? (?:is|are|to)|specific objectives?|hypothes|الهدف الرئيس|الهدف الأساسي|الهدف العام|الأهداف الخاصة|يهدف|فرضية/i), "researchObjectives", 2,
    "Clear primary objective", "هدف رئيس واضح",
    "State one primary objective and how it will be measured, then list secondary objectives.", "اذكر هدفاً رئيساً واحداً وكيف سيُقاس، ثم الأهداف الثانوية."));

  items.push(item("design_detail", f.methodology.length >= 120 && has(f.methodology, /design|cohort|cross-sectional|randomi[sz]ed|case-control|qualitative|survey|interview|retrospective|prospective|analysis|statistic|تصميم|مقطعية|أترابية|عشوائية|نوعية|استبانة|مقابلات|تحليل|إحصائي/i), "methodology", 2,
    "Study design and analysis plan", "تصميم الدراسة وخطة التحليل",
    "Name the design, setting, procedures, timeline and the analysis plan (statistical or qualitative).", "حدّد التصميم ومكان الدراسة والإجراءات والجدول الزمني وخطة التحليل الإحصائي أو النوعي."));

  if (!caseStudy) items.push(item("sample_justification", has(f.sample, /\d/) && has(f.sample, /power|confidence|margin of error|precision|effect size|formula|calculat|saturation|census|all (?:eligible|available)|feasib|previous stud|pilot|قوة|مستوى الثقة|هامش الخطأ|حجم الأثر|معادلة|حساب|التشبع|حصر|جميع|المتاح|الجدوى|دراسات سابقة/i), "sampleSize", 2,
    "Justified sample size", "حجم عينة مبرر",
    "Give the planned number and how it was derived (power calculation, precision, saturation or a defined census).", "اذكر العدد المخطط وطريقة اشتقاقه (حساب القوة الإحصائية أو الدقة أو التشبع أو الحصر الشامل)."));

  items.push(item("eligibility", f.inclusion.length >= 40 && text(app.exclusionCriteria).length >= 15, "inclusionCriteria", 2,
    "Operational eligibility criteria", "معايير أهلية قابلة للتطبيق",
    "List concrete inclusion and exclusion criteria (age range, diagnosis, setting, time window).", "اذكر معايير إدراج واستبعاد محددة (الفئة العمرية، التشخيص، المكان، الفترة الزمنية)."));

  if (retrospective) {
    const waiver = has(f.consent, /waiv|exempt|not (?:be )?(?:feasible|practicable)|impracticab|إعفاء|تنازل|غير عملي|تعذر/i);
    items.push(item("consent_waiver", waiver && has(f.consent, /minimal risk|de-?identif|anonym|impracticab|not (?:be )?(?:feasible|practicable)|no contact|الحد الأدنى|منزوعة|إخفاء الهوية|غير عملي|تعذر التواصل/i), "informedConsentProcess", 2,
      "Consent waiver rationale", "مبررات الإعفاء من الموافقة",
      "If you request a consent waiver, explain why consent is impracticable, why risk is minimal and how identities are protected. The committee decides.", "إذا طلبت الإعفاء من الموافقة فوضّح سبب تعذرها وأن المخاطر في حدها الأدنى وكيف تُحمى الهويات. القرار للجنة."));
  } else {
    const elements = [/voluntar|طوع|اختيار/i, /withdraw|انسحاب|الانسحاب/i, /risk|discomfort|مخاطر|مخاطرة|إزعاج/i, /confidential|privacy|سرية|خصوصية/i];
    items.push(item("consent_elements", f.consent.length >= 80 && elements.every(pattern => has(f.consent, pattern)), "informedConsentProcess", 2,
      "Complete informed consent", "موافقة مستنيرة مكتملة",
      "Cover voluntary participation, the right to withdraw without penalty, risks, confidentiality, who obtains consent and a contact for questions.", "غطِّ طوعية المشاركة وحق الانسحاب دون عقوبة والمخاطر والسرية ومن يحصل على الموافقة وجهة التواصل للاستفسار."));
  }

  if (has(f.population, VULNERABLE)) {
    items.push(item("vulnerable_safeguards", has(`${f.consent} ${f.risk} ${f.population}`, VULNERABLE_SAFEGUARD), "targetPopulation", 2,
      "Safeguards for vulnerable participants", "ضمانات للمشاركين من الفئات المستضعفة",
      "Your population includes groups needing extra protection. Describe guardian consent and child assent, or how students/employees are protected from pressure.", "تشمل الفئة المستهدفة مجموعات تحتاج حماية إضافية. صف موافقة ولي الأمر وموافقة الطفل، أو كيف يُحمى الطلاب/الموظفون من أي ضغط.", true));
  }

  const dataParts = [/de-?identif|anonymi|pseudonym|coded|coding|code numbers?|إخفاء الهوية|منزوعة الهوية|ترميز|رموز/i, /encrypt|password|access (?:is )?(?:restricted|limited|control)|authori[sz]ed (?:personnel|staff)|secure|تشفير|كلمة مرور|صلاحي|مقصور|آمن/i, /retain|retention|\d+\s*(?:years?|سنوات|سنة)|destroy|destruction|delet|dispos|الاحتفاظ|إتلاف|حذف/i];
  const missingData = dataParts.filter(pattern => !has(f.confidentiality, pattern)).length;
  items.push(item("data_protection", missingData === 0, "confidentialityMeasures", 2,
    "Data protection plan (PDPL)", "خطة حماية البيانات (نظام حماية البيانات الشخصية)",
    "Describe de-identification/coding, who can access data and how it is secured, and the retention period and disposal. Mention any transfer outside Saudi Arabia.", "صف إخفاء الهوية أو الترميز، ومن يصل إلى البيانات وكيف تُؤمَّن، ومدة الاحتفاظ وطريقة الإتلاف، وأي نقل للبيانات خارج المملكة."));

  items.push(item("risk_mitigation", f.risk.length >= 40 && has(f.risk, /mitigat|minimi[sz]|reduc|safeguard|protect|monitor|refer|تقليل|تخفيف|حماية|مراقبة|إحالة|إجراءات/i), "riskAssessment", 2,
    "Risks with mitigation", "المخاطر وإجراءات التخفيف",
    "Name the realistic risks (including privacy and psychological) and the specific step that reduces each one.", "اذكر المخاطر الواقعية (بما فيها الخصوصية والنفسية) والإجراء المحدد الذي يقلل كل منها."));

  items.push(item("conflict_of_interest", f.coi.length >= 4, "conflictOfInterest", 2,
    "Conflict of interest statement", "إفصاح عن تعارض المصالح",
    "State any financial or non-financial interests, or write clearly that there are none.", "اذكر أي مصالح مالية أو غير مالية، أو صرّح بوضوح بعدم وجودها."));

  if (f.type === "clinical_trial") {
    items.push(item("trial_registration", has(f.trial, /SCTR|Saudi Clinical Trials? Registry|clinicaltrials\.gov|NCT\d{8}|registr|SFDA|السجل السعودي للتجارب|تسجيل التجربة|الهيئة العامة للغذاء والدواء/i), "clinicalTrialDetails", 1,
      "Trial registration and SFDA pathway", "تسجيل التجربة ومسار الهيئة العامة للغذاء والدواء",
      "Clinical trials should state registry plans (Saudi Clinical Trials Registry or ClinicalTrials.gov) and any SFDA authorization needed for drugs or devices.", "ينبغي أن توضح التجارب السريرية خطة التسجيل (السجل السعودي للتجارب السريرية أو ClinicalTrials.gov) وأي موافقة مطلوبة من الهيئة العامة للغذاء والدواء للأدوية أو الأجهزة.", true));
  }

  items.push(item("timeline_funding", text(app.estimatedDuration).length > 0 && text(app.fundingSource).length > 0, "estimatedDuration", 1,
    "Timeline and funding", "المدة والتمويل",
    "Add the expected duration and the funding source (or 'self-funded').", "أضف المدة المتوقعة ومصدر التمويل (أو «تمويل ذاتي»)."));

  const applicantText: Array<keyof QualityInput> = ["researchTitle", "fundingSource", "estimatedDuration", "researchObjectives", "methodology", "sampleSize", "targetPopulation", "inclusionCriteria", "exclusionCriteria", "dataCollectionMethods", "informedConsentProcess", "riskAssessment", "benefitAssessment", "confidentialityMeasures", "conflictOfInterest", "clinicalTrialDetails", "retrospectiveDataSource"];
  // Only applicant-authored fields; AI feedback may legitimately quote placeholder markers.
  const unresolved = applicantText.some(key => PLACEHOLDER.test(text(app[key])));
  items.push(item("no_placeholders", !unresolved, "researchObjectives", 2,
    "No unresolved placeholders", "لا توجد عناصر ناقصة معلّمة",
    "Replace every [MISSING…], [ASSUMPTION…], TBD or TODO marker with confirmed facts before submitting.", "استبدل كل علامة [MISSING…] أو [ASSUMPTION…] أو «يُحدد لاحقاً» بمعلومات مؤكدة قبل التقديم.", true));

  const weights: Record<QualityStatus, number> = { pass: 1, improve: 0, attention: 0 };
  const score = items.length ? Math.round((items.reduce((sum, row) => sum + weights[row.status], 0) / items.length) * 100) : 0;
  const attention = items.some(row => row.status === "attention");
  return { score, level: score >= 90 && !attention ? "excellent" : score >= 70 && !attention ? "good" : "needs_work", items };
}

export type SubmissionBlocker = {
  code: string;
  field: string;
  stage: 1 | 2;
  messageEn: string;
  messageAr: string;
};
export type BlockerInput = QualityInput & {
  principalInvestigator?: string | null;
  piInstitution?: string | null;
  piDepartment?: string | null;
  studyProfileJson?: string | null;
};

const protocolKeys = STAGE2_FIELDS.map(field => field.key);
const basicsKeys = ["researchTitle", "principalInvestigator", "piInstitution", "piDepartment", "fundingSource", "estimatedDuration", "retrospectiveDataSource", "clinicalTrialDetails"] as const;
type BlockerKey = (typeof protocolKeys)[number] | (typeof basicsKeys)[number];
const label = (key: BlockerKey): [string, string] => {
  const field = STAGE2_FIELDS.find(item => item.key === key);
  return field ? [field.en, field.ar] : STAGE1_FIELD_LABELS[key];
};

const wordsIn = (value: string) => value.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu) ?? [];
// Straight runs along a keyboard row, in either direction, four keys or more.
const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "ضصثقفغعهخحجد", "شسيبلاتنمكط", "ئءؤرلاىةوزظ"];
const reversed = (value: string) => Array.from(value).reverse().join("");
// The whole word must be the run, because real words contain short ones ("property").
const onRow = (part: string) => rows.some(row => row.includes(part) || row.includes(reversed(part)));
const mash = (word: string) => {
  const least = /[a-z]/.test(word) ? 4 : 5;
  const unit = /^(.{3,}?)\1+/.exec(word)?.[1];
  return (word.length >= least && onRow(word)) || (!!unit && onRow(unit));
};
const fillerText = /^(?:(?:this is )?(?:a )?(?:test|tests|testing|sample|example|demo|dummy|text|abc|abcd|xyz|xxx|blah|hello|hi|ok|okay|nothing|something|anything|random|lorem|ipsum)[\s.,]*)+$|^(?:(?:تجربة|تجريبي|اختبار|نص|مثال|كلام|اي شيء|مرحبا)[\s.,،]*)+$/i;

/** Text that cannot be an answer: keyboard mashing, one word repeated, or random letters. */
export function isGibberish(value: string): boolean {
  const text = normalizeProtocolText(value).trim();
  if (!text) return false;
  if (fillerText.test(text)) return true;
  const words = wordsIn(text);
  if (!words.length) return true;
  if (/([\p{L}])\1{4,}/u.test(text)) return true;
  if (words.some(mash)) return true;
  if (words.length >= 5 && new Set(words).size / words.length <= 0.35 && words.length <= 60) return true;
  // The same phrase pasted over and over.
  if (words.length >= 12) {
    const phrases = words.slice(0, -2).map((_, i) => words.slice(i, i + 3).join(" "));
    if (new Set(phrases).size / phrases.length < 0.4) return true;
  }
  // Latin words without vowels, or with five consonants in a row. Short acronyms are normal.
  const latin = value.match(/[A-Za-z]{5,}/g)?.filter(word => word !== word.toUpperCase()) ?? [];
  const noise = latin.filter(word => !/[aeiouy]/i.test(word) || /[^aeiouy]{6,}/i.test(word) || /(.)\1{3,}/i.test(word));
  return latin.length > 0 && noise.length / words.length >= 0.4;
}

// A field that repeats another answer is not an answer. These pairs often match in real studies.
const mayMatch = [
  ["targetPopulation", "inclusionCriteria"],
  ["methodology", "dataCollectionMethods"],
  ["dataCollectionMethods", "retrospectiveDataSource"],
].map(pair => pair.join());
function pastedFields(app: BlockerInput) {
  const seen = new Map<string, BlockerKey[]>();
  for (const key of [...protocolKeys, "retrospectiveDataSource" as const]) {
    const value = normalizeProtocolText(text(app[key])).replace(/[\s.,،;:!]+/g, " ").trim();
    if (value.length < 25) continue;
    seen.set(value, [...(seen.get(value) ?? []), key]);
  }
  return Array.from(seen.values()).filter(keys => keys.length > 2 || (keys.length === 2 && !mayMatch.includes(keys.join())));
}

const numberWords = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen)\b|(?:واحد|اثنان|ثلاث|اربع|خمس|ست[ةه]|سبع|ثمان|تسع|عشر|مئ[ةه]|مائ[ةه]|الف)/;
const wholeSet = /\b(?:census|saturation|all|every|entire|whole|total|complete)\b|حصر|تشبع|جميع|كل |كامل|كافة|المتاح/;
const consentWords = /\bconsent\w*|\bagree\w*|\bvoluntar\w*|\binform(?:ed|ation)\b|\bpermission\b|\baccept\w*|\bopt(?:s|ed)?[ -](?:in|out)\b|\bassent\b|\bwaive\w*|\bexempt\w*|موافق|طوع|يوافق|اقرار|اذن|اعفاء|ورقة المعلومات/;
const noConsent = /^(?:(?:no|none|nil|n ?\/? ?a|not (?:needed|required|necessary|applicable|available|obtained|taken)|no (?:need|consent(?: (?:is |will be )?(?:needed|required|taken|obtained|necessary))?)|consent (?:is )?not (?:needed|required|necessary|applicable))|لا يوجد|لا ينطبق|غير مطلوب[ةه]?|لا (?:يلزم|تلزم|حاجة)(?: موافقة)?|بدون موافقة)[\s.!،,]*$/;
const access = /\b(?:permission|permit\w*|approv\w*|authori[sz]\w*|access|granted|custodian|agreement|public(?:ly)?|open data|provide[sd]?|suppl(?:y|ied|ies)|release[sd]?|sends?|shared? by|from the \w+ (?:department|office|unit|committee))\b|اذن|موافق|تصريح|صلاحي|يسلم|يزود|يوفر|متاح|اتاح|ادارة|قسم/;
const registration = /\b(?:sctr|sfda|nct ?\d+|isrctn|clinicaltrials\.?gov|clinical trials? registr\w*|regist(?:er|ered|ration|ry)|saudi food and drug)\b|السجل|تسجيل|يسجل|مسجل|سيسجل|الغذاء والدواء/;
const minorSafeguard = /\b(?:assent|guardians?|parent(?:s|al)?|legally authori[sz]ed|lar)\b|ولي|اولياء|والدي|موافقة (?:ال)?(?:طفل|ام|اب)|وصي/;
const careSafeguard = /\b(?:guardians?|legally authori[sz]ed|lar|capacity|surrogate|next of kin|relatives?|famil(?:y|ies)|voluntar\w*|withdraw\w*|refus\w*|coerc\w*|pressure|support|counsel\w*|refer\w*|independent|will not affect|midwi\w*|private|stop at any time|declin\w*)\b|ولي|وصي|طوع|انسحاب|ينسحب|رفض|اكراه|ضغط|دعم|احال|اهلية|لن يؤثر|لن تتاثر|خصوصية/;
const recordSafeguard = /\b(?:waive\w*|coded?|anonym\w*|de ?identif\w*|identifiers?|no contact)\b|اعفاء|ترميز|مرمز|رمز|هوية/;

/** Clear problems only. Every one names the field and how to fix it. */
export function submissionBlockers(app: BlockerInput): SubmissionBlocker[] {
  const found: SubmissionBlocker[] = [];
  const add = (code: string, field: BlockerKey, messageEn: string, messageAr: string) => {
    // One problem per field is enough to act on.
    if (found.some(item => item.field === field)) return;
    found.push({ code, field, stage: (protocolKeys as readonly string[]).includes(field) ? 2 : 1, messageEn, messageAr });
  };
  const value = (key: BlockerKey) => text(app[key]);
  const plain = (key: BlockerKey) => normalizeProtocolText(value(key));

  for (const key of [...basicsKeys, ...protocolKeys]) {
    if (!value(key)) continue; // Empty fields are listed separately.
    const [en, ar] = label(key);
    if (PLACEHOLDER.test(value(key))) add("placeholder", key,
      `${en}: replace the placeholder with the real answer.`, `${ar}: استبدل النص المؤقت بالإجابة الفعلية.`);
    else if (isGibberish(value(key))) add("not_an_answer", key,
      `${en}: this text cannot be read. Write a real answer.`, `${ar}: النص غير مفهوم. اكتب إجابة فعلية.`);
  }
  for (const keys of pastedFields(app)) {
    const last = keys[keys.length - 1];
    add("pasted_text", last, `${keys.map(key => label(key)[0]).join(", ")}: these have the same text. Give each one its own answer.`,
      `${keys.map(key => label(key)[1]).join("، ")}: النص نفسه مكرر. اكتب إجابة خاصة بكل حقل.`);
  }
  if (value("researchTitle") && (wordsIn(value("researchTitle")).length < 3 || value("researchTitle").length < 10)) add("title_too_short", "researchTitle",
    "Research title: say what you study and in whom. Example: Sleep quality of nurses in Riyadh.", "عنوان البحث: اذكر ما تدرسه ولدى من. مثال: جودة النوم لدى الممرضين في الرياض.");
  const methods = wordsIn(`${value("methodology")} ${value("dataCollectionMethods")}`).length;
  if (value("methodology") && (wordsIn(value("methodology")).length < 4 || methods < 10)) add("methods_too_short", "methodology",
    "Methodology: add the study design, what participants or researchers will do, and how you will analyse the data.", "المنهجية: أضف تصميم الدراسة وما سيفعله المشاركون أو الباحثون وطريقة تحليل البيانات.");

  const read = protocolSignals(app);
  const type = text(app.researchType);
  const people = !read.records && !read.publicData && type !== "case_study";
  if (value("sampleSize") && type !== "case_study" && !numberWords.test(plain("sampleSize")) && !wholeSet.test(plain("sampleSize"))) add("sample_size", "sampleSize",
    "Sample size: give a number, or say that you will include all eligible people or records.", "حجم العينة: اذكر عدداً، أو وضّح أنك ستشمل جميع المشاركين أو السجلات المؤهلة.");

  const protection = normalizeProtocolText([value("informedConsentProcess"), value("riskAssessment"), value("methodology"), value("targetPopulation"), value("inclusionCriteria"),
    ...(read.records ? [value("confidentialityMeasures"), value("dataCollectionMethods")] : [])].join(". "));
  const protectedBy = (pattern: RegExp) => pattern.test(protection) || (read.records && recordSafeguard.test(protection));
  if (read.signals.includes("minors") && value("informedConsentProcess") && !protectedBy(minorSafeguard)) add("minor_safeguards", "informedConsentProcess",
    "Your study includes people under 18. Say how a parent or guardian gives permission and how the child agrees.", "تشمل دراستك من هم دون 18 سنة. وضّح كيف يوافق ولي الأمر وكيف يوافق الطفل.");
  else if (read.signals.includes("vulnerable") && value("informedConsentProcess") && !protectedBy(careSafeguard)) add("vulnerable_safeguards", "informedConsentProcess",
    "Your study includes people who need extra protection. Say how they can refuse freely and who supports them.", "تشمل دراستك أشخاصاً يحتاجون إلى حماية إضافية. وضّح كيف يمكنهم الرفض بحرية ومن يدعمهم.");
  if (people && value("informedConsentProcess") && (noConsent.test(plain("informedConsentProcess")) || !consentWords.test(plain("informedConsentProcess")))) add("consent_process", "informedConsentProcess",
    "Informed consent: say how people learn about the study and agree to take part, or why you ask for a waiver.", "الموافقة المستنيرة: وضّح كيف يعرف المشاركون بالدراسة ويوافقون، أو سبب طلب الإعفاء.");
  if (type === "clinical_trial" && !affirmed(protocolSentences([value("clinicalTrialDetails"), value("methodology"), value("dataCollectionMethods")].join("\n")), registration)) add("trial_registration", "clinicalTrialDetails",
    "Trial details: say where the trial is or will be registered, or which SFDA approval applies.", "تفاصيل التجربة: اذكر مكان تسجيل التجربة أو موافقة الهيئة العامة للغذاء والدواء اللازمة.");
  if (type === "retrospective" && value("retrospectiveDataSource")) {
    const granted = parseStudyProfile(app.studyProfileJson)?.sites.some(site => site.name && site.role !== "conduct");
    const sources = (["retrospectiveDataSource", "dataCollectionMethods", "confidentialityMeasures", "informedConsentProcess", "methodology"] as const).map(plain).join(". ");
    if (!granted && !access.test(sources)) add("data_access", "retrospectiveDataSource",
      "Data source: say where the records come from and who gives permission to use them.", "مصدر البيانات: اذكر مصدر السجلات ومن يأذن باستخدامها.");
  }
  if (read.contradictsAnonymity) add("not_anonymous", "confidentialityMeasures",
    "You say the data are anonymous, but the study collects names, contacts or ID numbers. Remove them, or say the data are coded.", "ذكرت أن البيانات مجهولة الهوية لكن الدراسة تجمع أسماء أو بيانات تواصل أو أرقام هوية. احذفها أو وضّح أن البيانات مرمّزة.");
  return found;
}
