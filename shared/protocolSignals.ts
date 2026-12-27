/**
 * Bilingual reading of what a protocol says it will do. Shared by the review
 * path rules and the checks before submission. No model call.
 *
 * Words only count when the study does the thing. "No blood samples will be
 * taken", "children were excluded", a topic such as "knowledge of clinical
 * trials", and labels such as "pre-intervention period" do not.
 */
export type ProtocolText = Partial<Record<
  | "researchType" | "researchTitle" | "researchObjectives" | "methodology" | "sampleSize" | "targetPopulation"
  | "inclusionCriteria" | "dataCollectionMethods" | "informedConsentProcess" | "riskAssessment"
  | "confidentialityMeasures" | "clinicalTrialDetails" | "retrospectiveDataSource",
  string | null | undefined
>>;

export function normalizeProtocolText(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}ـ]/gu, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\s\p{Pd}]+/gu, " ");
}

/** Sentences end at a full stop, semicolon, question mark or new line. */
export function protocolSentences(value: string | null | undefined) {
  return (value ?? "")
    .split(/[\n\r;؛!?؟]+|\.(?=\s|$)|[•▪]/)
    .map(normalizeProtocolText)
    .map(sentence => sentence.trim())
    .filter(Boolean);
}

// Words that never describe what happens to a participant.
const labels: RegExp[] = [
  /\b(?:pre|post|before|after)(?: and (?:pre|post|after))? (?:the )?interventions?\b(?= (?:period|phase|era|interval|group|year|data|cohort)|[ ,.)]|$)/g,
  /(?:قبل|بعد)(?: و ?بعد)? (?:ال)?تدخل/g,
  /\b(?:survey|questionnaire|interview) (?:totals|data ?sets?|data|results)\b/g,
  /\bnon ?(?:interventional|invasive|identifiable|clinical|vulnerable|pregnant)\b|غير (?:ال)?(?:تدخلي|تداخلي|باضع|جراحي)\S*/g,
  /\b(?:previous|prior|earlier|published|past|recent|existing) (?:\w+ ){0,3}(?:trials?|rcts?|interventions?)\b/g,
  /\b(?:systematic |scoping |literature )?(?:review|meta analysis|synthesis) of (?:\w+ ){0,4}(?:trials?|rcts?)\b/g,
  /\bchild ?bearing\b|\bearly childhood educat\w+|\bmedical schools?\b|\bnursing schools?\b/g,
  /\b(?:not|no) (?:less|younger|under) than 18\b|\bat least 18\b|لا (?:يقل|تقل) (?:\S+ ){0,2}(?:عن )?18/g,
  // Adults who speak about, teach or treat children are the participants.
  /\b(?:parents?|mothers?|fathers?|caregivers?|families|relatives) of (?:\w+ ){0,3}(?:children|infants|neonates|newborns|adolescents|toddlers|minors|patients)\b/g,
  /\b(?:caring for|care of|treating|working with|teaching|looking after|managing|who (?:care for|treat|teach)) (?:\w+ ){0,3}(?:children|infants|neonates|newborns|adolescents|toddlers|patients|prisoners|refugees)\b/g,
  /\bpa?ediatric(?:s)? (?:nurses?|residents?|physicians?|dentists?|surgeons?|staff|specialists?|consultants?|healthcare|health care|trainees)\b|\bpa?ediatricians?\b/g,
  /(?:اباء|امهات|والدي|اولياء امور|مقدمي الرعاية) (?:ل?ال)?(?:اطفال|رضع|مراهقين)|(?:اطباء|ممرضي|ممرضات|اخصائيي|استشاريي|معلمي|معلمات) (?:طب )?(?:ال)?اطفال/g,
];
const recordNames = /\b(?:biops(?:y|ies)|blood(?: test| tests| sample| samples| culture| cultures)?|x rays?|radiolog\w*|imaging|scans?|surg(?:ery|eries|ical)|operative|patholog\w*|laborator(?:y|ies)|medication|drug|prescription|dos(?:e|es|ing)|injection|procedure) (?:results?|reports?|records?|notes?|registr(?:y|ies)|logs?|values?|charts?|history|errors?|orders?|data|pressure|glucose|sugar|group|type)\b/g;
// A survey can be about a risky topic without exposing anybody to it.
const topics =
  /\b(?:knowledge|awareness|attitudes?|perceptions?|beliefs?|opinions?|views|understanding|satisfaction|acceptance|willingness|practices?|barriers|experiences?)(?:,? (?:and |or )?(?:knowledge|awareness|attitudes?|perceptions?|beliefs?|opinions?|views|practices?|barriers|experiences?))* (?:of|about|toward|towards|on|regarding|with|to|for|related to)\b(?:(?!\b(?:among|amongst|between)\b)[^,.()])*/g;
const arabicTopics =
  /(?:معرفة|المعرفة|وعي|الوعي|اتجاهات|مواقف|اراء|تصورات|رضا|ممارسات)(?:(?!(?:لدى|بين|عند) )[^،,.()])*/g;

// Active: "we exclude X". Passive: "X will be excluded".
const excludeActive = /\b(?:exclud(?:e|es|ing)|excluded (?:groups?|participants?|patients?|were|are|criteria)|exclusions?|exclusion criteria|ineligible|except(?:ing)?(?: for)?|other than|rather than|instead of)\b|(?:نستبعد|يستبعد|تستبعد|سنستبعد|استبعاد|باستثناء|ما عدا)/;
const excludePassive = /\b(?:(?:will|shall|must|should) (?:all )?be|are|were|is|was|being|been) (?:\w+ )?(?:excluded|ineligible|omitted|left out|not eligible)\b|\bexcluded\b|(?:مستبعد|مستثن)\S*|سيتم استبعاد(?:هم|ها)/;
const includeVerb = /\b(?:includ\w+|enrol\w*|recruit\w*|eligible|invite[sd]?|participants (?:are|will be))\b|(?:تشمل|يشمل|ندرج|نجند|ادراج|المشاركون)/g;

function withoutExclusions(sentence: string) {
  let text = sentence;
  const passive = excludePassive.exec(text);
  if (passive) {
    const before = text.slice(0, passive.index);
    // Keep the part that says who is included.
    const lastInclude = Array.from(before.matchAll(includeVerb)).at(-1);
    let keep = "";
    if (lastInclude) {
      const rest = before.slice(lastInclude.index! + lastInclude[0].length);
      const turn = /,| but | while | whereas | and |،| و| لكن /.exec(rest);
      keep = turn ? before.slice(0, lastInclude.index! + lastInclude[0].length + turn.index) : before;
    }
    const after = text.slice(passive.index + passive[0].length);
    text = `${keep} | ${after}`;
  }
  const active = excludeActive.exec(text);
  if (active) {
    const after = text.slice(active.index + active[0].length);
    const turn = /\b(?:but|however) (?:we )?(?:will )?(?:includ|enrol|recruit)\w*|\band (?:we )?(?:will )?(?:includ|enrol|recruit)\w*|(?:لكن|و)(?:سوف )?(?:نشمل|ندرج)/.exec(after);
    text = `${text.slice(0, active.index)} | ${turn ? after.slice(turn.index) : ""}`;
  }
  return text;
}

const doing = "(?:involve|include|enrol|enroll|recruit|collect|take|perform|use|administer|require|receive|undergo|draw|study|target|record|obtain|ask for|request|store|keep|gather|give|offer|provide|approach|invite)";
// "No A, B or C": every item in the list stays negated until a new clause starts.
const negatedBefore = new RegExp(
  `(?:\\b(?:no|without|free of|neither|nor|zero|never|avoids?|avoiding|(?:do|does|did|will|would|shall|is|are|was|were|has|have|can|need|must) not|not|cannot|n't)(?: (?:be )?${doing}(?:s|d|ed|ing|n|ment)?)?)((?:(?!\\b(?:but|however|although|though|because|since|while|whereas|then|are|is|will|was|were|has|have|to|for|from|that|who|which|by|only|on)\\b|\\|)[^|:]){0,140})$`
);
const negatedBeforeArabic = /(?:(?:^|[ (])(?:و|ف)?(?:لا|لن|لم|بدون|دون|من دون|بلا|غير|عدم|ليس|ليست|خالي\S* من)(?: (?:يوجد|توجد|تشمل|يشمل|تتضمن|يتضمن|تجمع|يجمع|نجمع|تؤخذ|يؤخذ|ناخذ|يتم|تستخدم|يستخدم|نستخدم|نطلب|يطلب|تسجل|يسجل|نسجل|اي|اية|جمع|اخذ|سحب|اجراء|استخدام|تسجيل|ادراج|مشاركة|تدخل|من المشاركين|الدراسة|البحث|الاستبيان|هذه))*)((?:(?!(?:^| )(?:لكن|ولكن|الا|ثم|حيث|لان|بل|على|عند|سيتم|وسوف|وس(?:[يتن]\S{2,})?|لدى|بين)(?: |$)|\|)[^|:]){0,70})$/;
const negatedAfter = /^(?:(?!\b(?:but|and|because|who|whose|that)\b)[^,|]){0,60}?\b(?:(?:will|are|were|is|was|do|does|did|would|shall|have|has|can|should) not|will never|never|cannot) (?:be )?(?:\w+ )?(?:includ|enrol|recruit|involv|eligible|tak(?:e|en)|collect|perform|us(?:e|ed)\b|done|obtain|administ|drawn|requir|appl(?:y|icable)|part\b|participa|approach|sampl|stud(?:y|ied)|stor|record|retain|access|ask|request|invit|relevant|planned|gather|given|kept|linked|needed)|^(?: \S+){0,3} (?:لن|لا|لم|غير) (?:يتم |تتم )?(?:ت|ي)?(?:شمل|شارك|درج|ادراج|جمع|ؤخذ|سجل|ستخدم|طلب|مشمول|مطلوب|حفظ|خزن|نطبق|جند)/;

/** True when the words around a match say it does not happen. */
export function isNegated(sentence: string, start: number, end: number) {
  // A denial sits close to what it denies. This also bounds the work per match.
  const before = sentence.slice(Math.max(0, start - 220), start);
  const after = sentence.slice(end, end + 120);
  if (negatedAfter.test(after)) return true;
  const arabic = negatedBeforeArabic.exec(before);
  if (arabic && arabic[1].split(" ").filter(Boolean).length <= 8) return true;
  const plain = before.match(negatedBefore);
  if (!plain) return false;
  // "not" on its own only negates the very next words.
  if (/^(?:not|\S+ not)$/.test(plain[0].trim()) ) return true;
  const verbless = /^(?:(?:do|does|did|will|would|shall|is|are|was|were|has|have|can|need|must) )?not\b/.test(plain[0].trim()) &&
    !new RegExp(`not (?:be )?${doing}`).test(plain[0]);
  if (verbless) return plain[1].trim().split(" ").length <= 3;
  return plain[1].split(" ").filter(Boolean).length <= 18;
}

/** First place where the text says the study does this. */
export function affirmed(sentences: string[], pattern: RegExp) {
  const search = new RegExp(pattern.source, "g");
  for (const sentence of sentences) {
    search.lastIndex = 0;
    for (let match = search.exec(sentence); match; match = search.exec(sentence)) {
      if (!isNegated(sentence, match.index, match.index + match[0].length)) return true;
      // A denied phrase can overlap one the study really does.
      search.lastIndex = match.index + 1;
    }
  }
  return false;
}

const strip = (sentence: string, patterns: RegExp[]) =>
  patterns.reduce((text, pattern) => text.replace(pattern, " "), sentence).replace(/ {2,}/g, " ");

export function readProtocol(app: ProtocolText) {
  const read = (keys: (keyof ProtocolText)[], topic = true) =>
    keys.flatMap(key => protocolSentences(app[key]))
      .map(sentence => strip(withoutExclusions(sentence), [...labels, ...(topic ? [topics, arabicTopics] : [])]));
  const participants = read(["targetPopulation", "inclusionCriteria"], false);
  const design = read(["researchTitle", "methodology", "dataCollectionMethods", "clinicalTrialDetails"]);
  return {
    design,
    sources: read(["researchTitle", "dataCollectionMethods", "retrospectiveDataSource", "targetPopulation"]),
    people: [
      ...participants,
      // A title such as "How teachers support pupils" names a topic when the
      // participants themselves are described as adults.
      ...read([...(exact(participants, adultPeople) ? [] : ["researchTitle" as const]), "methodology", "dataCollectionMethods", "sampleSize"]),
    ],
    procedures: [...design, ...read(["researchObjectives", "informedConsentProcess", "riskAssessment"])],
    risk: read(["riskAssessment"], false),
    data: read(["dataCollectionMethods", "methodology", "confidentialityMeasures", "informedConsentProcess", "retrospectiveDataSource"]),
  };
}

export type RiskSignal =
  | "clinical_trial" | "new_product" | "invasive" | "minors" | "vulnerable" | "above_minimal_risk" | "genetics"
  | "identifiers" | "contact" | "intervention";

const trialWords = /\b(?:clinical trials?|rct|placebo|sham (?:procedure|treatment|control)|randomi[sz](?:ed|ation|e|ing)(?! (?:sampl|select))|treatment arms?|(?:intervention|experimental|treatment) (?:group|arm)s?|crossover (?:trial|study|design)|(?:phase (?:i{1,3}|iv|[1-4])) (?:trial|study)|(?:double|single) blind\w*)\b|تجرب[هة] (?:ال)?سريري\S*|(?:ال)?تجارب (?:ال)?سريري\S*|دواء وهمي|علاج وهمي|(?:ال)?توزيع (?:ال)?عشوائي|(?:توزيع|تقسيم) (?:ال)?(?:مشاركين|مرضى) عشوائيا|مجموعة (?:ال)?(?:تدخل|علاج|تجريبية)/;
const newProduct = /\b(?:new|novel|unlicensed|unapproved|unregistered|experimental|investigational|off label) (?:\w+ )?(?:drugs?|devices?|medications?|medicines?|vaccines?|treatments?|therap(?:y|ies)|formulations?|implants?|prototypes?)\b|(?:دواء|ادوية|عقار|اجهزة|جهاز|علاج|لقاح|زرعة)(?: طبي\S*)? (?:ال)?(?:جديد|تجريبي|غير مرخص|غير مسجل)\S*/;
const givesDrug = /\b(?:will|shall|to) (?:be )?(?:receive|given|administered|take|injected with|treated with|started on|vaccinated)\b[^,|]{0,60}\b(?:mg|mcg|drugs?|tablets?|capsules?|doses?|injections?|infusions?|medications?|supplements?|vaccines?|insulin|antibiotics?|therapy|treatment)\b|\b(?:administer\w*|dosing)\b[^,|]{0,40}\b(?:drugs?|mg|doses?|medications?|vaccines?|tablets?)\b|(?:سيتلقى|سيعطى|تعطى|يعطى|سنعطي|اعطاء) [^،,|]{0,60}(?:دواء|جرعة|جرعات|حقن|حبوب|اقراص|لقاح|علاج|ملغ|مجم)/;
const invasive = /\b(?:venipuncture|phlebotomy|lumbar punctures?|cannulation|catheteri[sz]ation|endoscop(?:y|ies)|invasive (?:procedures?|tests?|sampling|monitoring))\b|\bblood (?:draws?|sampling|samples?|specimens?|collection|tests?)\b|\bdraw(?:ing|n)? (?:of )?(?:\w+ ){0,3}blood\b|\b(?:blood|serum) (?:will be|is|are) (?:drawn|collected|taken)\b|\bbiops(?:y|ies)\b|\b(?:tissue|bone marrow|csf|cerebrospinal fluid) samples?\b|\b(?:will|shall) (?:\w+ )?(?:undergo|have|receive|be given|be exposed to) (?:\w+ ){0,5}(?:surgery|surgical|operation|injections?|x rays?|ct scans?|radiation|an(?:a)?esthesia|sedation|block)\b|(?:سحب|اخذ|جمع|تؤخذ|ستؤخذ|سنسحب|يسحب|تسحب) (?:[^\s،,]+ ){0,3}(?:ال)?(?:دم|خزع\S*|انسجة|نخاع)(?=[ ،,.)|]|$)|عين(?:ة|ات) (?:من )?(?:ال)?(?:دم|انسجة|نخاع)(?=[ ،,.)|]|$)|خزع[ةه]|بزل قطني|اجراء جراحي|(?:سيخضع|يخضع) (?:[^\s،,]+ ){0,3}(?:ل?جراح\S*|لعملي\S*|لاشعة|لتخدير)|حقن (?:ال)?(?:مشاركين|مرضى)|وخز/;
const minors = /\b(?:minors?|(?:pre ?)?(?:school)?child(?:ren)?|school (?:pupils?|students?|girls?|boys?)|(?:primary|elementary|intermediate|middle|secondary|high) school(?! (?:teachers?|staff|principals?))|pupils|pa?ediatrics?|adolescen(?:ts?|ce)|teen(?:s|agers?|aged)|infants?|toddlers?|newborns?|neonat\w*|bab(?:y|ies)|juveniles?|under ?age)\b|(?:^|[ (و])(?:ال|لل|بال)?(?:طفل|اطفال|قاصر|قاصرين|قصر|مراهق|مراهقين|مراهقات|رضع|مواليد|يافعين)(?=[ ،,.)|]|$)|حديثي (?:ال)?ولادة|(?:طلاب|طالبات|تلاميذ|طلبة) (?:ال)?(?:مدارس|مرحلة (?:ال)?(?:ابتدائية|متوسطة|ثانوية)|ابتدائي\S*|متوسط\S*|ثانوي\S*)/;
const allAges = /\ball ages\b|\bany age\b|\b(?:under|below|younger than|less than) (?:the age of )?18\b|< ?18\b|جميع الاعمار|كل الاعمار|(?:اقل|اصغر) من 18|دون (?:سن )?(?:ال)?(?:ثامنة عشر|18)/;
const age = /(?:\baged?|\bages|\bage range|اعمار\S*|عمر\S*|(?:^| )سن)(?:\W{0,3}(?:from|between|of|is|are|above|over|older than|greater than|at least|or|the|from|بين|من|فوق|اكبر من|عن|تتراوح|يتراوح|بين|فما فوق|≥|>=|>|=)){0,4}\W{0,3}(\d{1,2})(?! ?(?:months? of|%|\d))/g;
const plainAge = /\b(\d{1,2})(?: ?(?:to|and|or|الى|-) ?(\d{1,2}))? (?:years? old|years? of age|yrs? old)\b/g;
const vulnerable = /\b(?:pregnan(?:t|cy)|f(?:o)?etus(?:es)?|prisoners?|inmates?|detainees?|refugees?|asylum seekers?|dementia|alzheimer\w*|cognitive(?:ly)? impair\w*|intellectual(?:ly)? disab\w*|mentally incapacitated|incapacitated|comatose|unconscious|unable to (?:give )?consent|lack(?:ing)? capacity|vulnerable (?:groups?|people|participants?|populations?|patients?|adults?)|orphans?|terminally ill|homeless)\b|(?:^|[ (و])(?:ال|لل)?(?:حوامل|حامل|سجناء|سجين\S*|معتقلين|نزلاء|لاجئين|لاجئ|ايتام)(?=[ ،,.)|]|$)|(?:ال)?فئات (?:ال)?(?:مستضعف|هش)\S*|(?:ناقصي|فاقدي) (?:ال)?اهلية|(?:مرضى )?(?:ال)?(?:خرف|زهايمر)|اعاقة ذهنية|ضعف ادراكي/;
const genetics = /\b(?:genetic|genomic|dna|exome|genome) (?:\w+ )?(?:tests?|testing|analys[ei]s|sequencing|samples?|data|material|profil\w+|screening|variants?|information)\b|\b(?:whole )?(?:genome|exome) sequencing\b|\b(?:will be )?genotyp(?:ed|ing)\b|\bbiobank\w*\b|\bdna (?:will be|is) \w+|(?:ال)?تحليل (?:ال)?(?:جيني|وراثي|جينات)|(?:بيانات|عينات|فحوص|اختبارات|معلومات) (?:ال)?(?:وراثية|جينية)|(?:ال)?تسلسل (?:ال)?(?:جيني|جينوم)|(?:ال)?حمض (?:ال)?نووي|بنك حيوي|بنوك حيوية/;
const highRisk = /\b(?:greater than|more than|above|exceeds?|beyond) (?:a )?(?:the )?(?:minimal|low|negligible)(?: risk)?\b|\b(?:not|non) (?:a )?(?:minimal|low|negligible) risk\b|\b(?:high|moderate|significant|serious|elevated|substantial|severe|considerable) (?:\w+ )?(?:risks?|harms?|complications?|adverse events?)\b|\brisks? (?:is|are|include[s]?|of) (?:\w+ )?(?:high|moderate|significant|serious|severe|substantial|death|bleeding|haemorrhage|hemorrhage|infection|anaphyla\w+|overdose|suicid\w+)\b|(?:اكبر|اكثر|اعلى) من (?:مستوى )?(?:ال)?(?:حد (?:ال)?ادنى|خطر الادنى)|(?:يتجاوز|تتجاوز|يفوق|تفوق) (?:مستوى )?الحد الادنى|(?:خطر|مخاطر|اخطار|ضرر) (?:\S+ )?(?:مرتفع|كبير|عالي|جسيم|متوسط|شديد|خطير)\S*/;
const sensitive = /\b(?:suicid(?:e|al)|self harm|sexual (?:abuse|assault|violence)|domestic (?:violence|abuse)|child abuse|torture)\b|انتحار|ايذاء النفس|اعتداء جنسي|تحرش جنسي|عنف (?:اسري|منزلي)/;
const gather = "(?:collect|record|ask|enter|gather|obtain|register|write|capture|provide|store|request|note|includ|keep|retain|link|contain)\\w*";
const identity = "(?:full names?|names?|(?:phone|mobile|telephone|contact) (?:numbers?|details)|national ids?(?: numbers?)?|iqama(?: numbers?)?|id numbers?|medical record numbers?|mrns?|file numbers?|e ?mail address(?:es)?|emails?|home address(?:es)?|date of birth|dates of birth|photographs?|identifiable (?:data|information|records)|identifiers|personal data)";
const collectsIdentity = new RegExp(
  `\\b${gather}\\b(?:(?!\\b(?:no|not|never|without|off|disabled|excluding)\\b)[^|]){0,70}\\b${identity}\\b|\\b${identity}\\b(?:(?!\\b(?:no|not|never|without)\\b)[^|]){0,50}\\b(?:will be|are|is) (?:\\w+ )?(?:collected|recorded|obtained|asked|entered|registered|stored|kept|retained|linked)\\b|(?:نجمع|سنجمع|جمع|يجمع|تجمع|تسجيل|نسجل|سنسجل|يسجل|تسجل|كتابة|يكتب|نطلب|يطلب|طلب|ادخال) (?:[^\\s،,]+ ){0,5}(?:ال)?(?:اسم|اسماء|اسماءهم|رقم (?:ال)?(?:هوية|جوال|هاتف|ملف|سجل)|ارقام (?:ال)?(?:هوية|جوال|هواتف|هاتف|ملفات)|بريد|عنوان|بيانات تعريفية|معلومات شخصية|بيانات شخصية)`);
// Coding, removing or keeping names apart is a safeguard, not a contradiction.
const removesIdentity = /\b(?:remov|delet|replac|cod(?:e|ed|es|ing)\b|separat|strip|omit|destroy|mask|redact|de ?identif|pseudonym|before (?:release|transfer|analysis|receipt)|consent forms?)\w*|حذف|ازالة|استبدال|ترميز|رموز|منفصل|قبل (?:ال)?(?:استلام|تسليم|تحليل|نقل)|نماذج الموافقة/;
const coded = /\b(?:coded|pseudonymi[sz]\w*|linkage key|linking key|key file|code (?:list|key|numbers?)|re ?identif\w+)\b|ترميز|مرمزة|مرمز|رموز|مفتاح (?:ال)?ربط/;
const contact = /\b(?:interview\w*|focus groups?|audio ?record\w*|video ?record\w*|recorded sessions?|telephone|phone calls?|follow up (?:calls?|visits?)|face to face|in person)\b|مقابل[ةه]|مقابلات|مجموعات? (?:ال)?(?:تركيز|بؤرية|نقاش)|تسجيل (?:صوتي|مرئي)|مكالم\S+|زيارات متابعة|وجها لوجه/;
const lowIntervention = /\b(?:interventions?|training (?:program(?:me)?|session)|workshops?|educational (?:session|program(?:me)?)|exercise program(?:me)?|physiotherapy|counsell?ing sessions?|assigned to)\b|تدخل|برنامج (?:تدريبي|تعليمي|رياضي)|ورش[ةه]|ورش عمل|جلسات/;

// Anonymity stated by the applicant. "Not anonymous" is caught as a negation.
const anonymous = /\b(?:anonymous(?:ly)?|anonymi[sz](?:ed|ation)|fully de ?identified|de ?identified (?:at source|before|dataset|data ?set|data|records?)|unlinked|cannot be (?:traced|linked)|(?:not|never) (?:collect|ask|ask for|record|request|include|store)(?: any)? (?:names?|identif\w+|personal (?:data|information|details))|no (?:names?|identif\w+|personal (?:data|information|details))|without (?:any )?(?:names?|identif\w+|personal (?:data|information|details)))\b|مجهول\S*(?: (?:ال)?(?:هوية|مصدر))?|(?:دون|بدون|لا) (?:[^\s،,]+ ){0,3}(?:ال)?(?:اسماء|اسم|هويات|هوية|بيانات (?:شخصية|تعريفية)|معلومات (?:شخصية|تعريفية))|اخفاء (?:ال)?هوي\S+|منزوعة (?:ال)?هوية/;
const anonymousAtSource = /\b(?:(?:fully )?(?:anonymi[sz]ed|anonymous|de ?identified|unlinked)(?: \w+){0,6} (?:at (?:the )?source|before (?:receipt|release|transfer|access|we receive|it is (?:shared|released)|they are (?:shared|released)|being shared|export|extraction|sharing|delivery))|anonymous (?:data ?set|extract|records?|incident reports?)|(?:de ?identif(?:y|ies)|anonymi[sz]es?|strips?)(?: \w+){0,4} before|(?:release|provide|export|share|supply|send|give)s?\w* (?:only )?(?:\w+ ){0,4}(?:anonymous|anonymi[sz]ed|de ?identified)|(?:irreversibly|permanently|already) (?:anonymi[sz]ed|de ?identified)|anonymi[sz]ed by the \w+|(?:names?|identifiers?|personal details)(?: \w+){0,4} (?:removed|deleted|stripped)(?: \w+){0,3} before)\b|(?:مجهولة|مجهول|منزوعة) (?:ال)?(?:هوية|مصدر) (?:[^\s،,]+ ){0,3}(?:من|عند|في|قبل) (?:ال)?(?:مصدر|استلام|تسليم|نقل|حصول)\S*|(?:اخفاء|ازالة|حذف) (?:ال)?(?:هوية|هويات|اسماء|بيانات (?:ال)?تعريفية|معرفات) (?:[^\s،,]+ ){0,3}(?:من|عند|في|قبل) (?:ال)?(?:مصدر|استلام|تسليم|نقل|حصول)\S*|بيانات مجهولة|سجلات مجهولة/;
const publicData = /\b(?:public(?:ly)? (?:available|accessible|use|data ?sets?|data|databases?)|open (?:access )?data ?sets?|published (?:literature|articles?|studies|papers|trials?)|(?:systematic|scoping|literature|umbrella) review|meta analysis|bibliometric)\b|بيانات (?:عامة|منشورة|مفتوحة)|متاحة للعامة|(?:مراجعة|مراجعه) (?:منهجية|ادبيات|الادبيات|استطلاعية)|(?:دراسات|ابحاث|مقالات) منشورة|تحليل بعدي/;
const recordsWork = /\b(?:retrospective\w*|chart reviews?|(?:medical |patient |hospital |health |electronic )?records? reviews?|review(?:ing)? (?:of )?(?:\w+ ){0,4}(?:records|charts|files|reports)|existing (?:\w+ )?(?:data|records|dataset|reports)|secondary (?:data )?analysis|registry data|previously (?:collected|recorded))\b|استعادي\S*|(?:ب|ال)?اثر رجعي|بيانات موجودة|(?:مراجعة|تحليل) (?:ال)?(?:سجلات|ملفات|تقارير)|سجلات (?:موجودة|سابقة)|بيانات ثانوية/;
const surveyWork = /\b(?:surveys?|questionnaires?|poll|online form|likert|interviews?|focus groups?)\b|استبيان\S*|استبان[ةه]|(?:دراسة )?مسحية|مقابل[ةه]|مقابلات/;
const observationalWork = /\b(?:observational|cross sectional|cohort|case control|qualitative|prospective|observ(?:e|ed|ing|ation))\b|رصدية|مقطعية|اترابية|نوعية|ملاحظة/;
const adultPeople = /\badults?\b|\b18(?:\+| ?(?:years?|yrs?)?(?: old)?(?: of age)? ?(?:to|and|or|and above|or above|or older|and older|and over|-) ?)|\b(?:1[89]|[2-7]\d) (?:to|and|-) \d{2}\b|\b(?:nurses?|physicians?|doctors?|staff|employees?|workers?|teachers?|faculty|residents|interns?|pharmacists?|dentists?|professionals?|practitioners?|managers?|parents?|mothers?|fathers?|caregivers?|(?:university|college|medical|nursing|undergraduate|postgraduate|graduate|dental|pharmacy) students?|undergraduates?|academics?|drivers?|consumers?|customers?|graduates?)\b|(?:ال)?بالغ(?:ين|ون|ات)?|18 (?:سنة|عاما|عام)?|(?:ال)?(?:ممرضين|ممرضات|تمريض|اطباء|موظف\S*|معلم\S*|عاملين|صيادلة|طلاب (?:ال)?جامع\S*|طالبات (?:ال)?جامع\S*|طلبة (?:ال)?(?:جامع\S*|طب)|امهات|اباء|ممارسين)/;

const exact = (sentences: string[], pattern: RegExp) => sentences.some(sentence => new RegExp(pattern.source).test(sentence));

function mentionsMinorAge(sentences: string[]) {
  return sentences.some(sentence =>
    [...sentence.matchAll(age), ...sentence.matchAll(plainAge)].some(match => {
      const value = Number(match[1]);
      const months = /^ ?(?:months?|days?|weeks?|اشهر|شهر)/.test(sentence.slice(match.index! + match[0].length));
      return (value < 18 || months) && value >= 0 && !isNegated(sentence, match.index!, match.index! + match[0].length);
    }));
}

export type ProtocolReading = {
  signals: RiskSignal[];
  anonymous: boolean;
  anonymousAtSource: boolean;
  publicData: boolean;
  records: boolean;
  survey: boolean;
  observational: boolean;
  adults: boolean;
  /** Says it is anonymous and also says it collects names, IDs or contacts. */
  contradictsAnonymity: boolean;
};

/** What the protocol says it does, after removing denials and exclusions. */
export function protocolSignals(app: ProtocolText): ProtocolReading {
  const text = readProtocol(app);
  const type = app.researchType ?? "";
  const everything = [...text.design, ...text.data];
  const asksPeople = affirmed(text.design, surveyWork) || affirmed(text.design, contact);
  const records = type === "retrospective" || (!asksPeople && affirmed(everything, recordsWork) &&
    !affirmed(text.design, /\bprospective|will be (?:recruited|enrolled|invited)|مستقبلية/));
  // Plans to publish results are not a data source, so ignore the other fields.
  const publicOnly = !asksPeople && affirmed(text.sources, publicData);
  // Past care described in existing records is not something the study does to anyone.
  const future = /\b(?:will|shall|plan to|going to)\b|(?:^| )(?:س[يتن]\S+|سوف)/;
  const acts = text.procedures
    .map(sentence => sentence.replace(recordNames, " "))
    .filter(sentence => !records || (future.test(sentence) && !/\b(?:records?|charts?|files|reports?|extract\w*|database|registry)\b|سجل|ملفات|تقارير/.test(sentence)));
  const signals = new Set<RiskSignal>();
  if (type === "clinical_trial" || affirmed(records || publicOnly ? acts : text.procedures, trialWords)) signals.add("clinical_trial");
  if (affirmed(acts, newProduct) || affirmed(acts, givesDrug)) signals.add("new_product");
  if (affirmed(acts, invasive)) signals.add("invasive");
  // Published studies and public data have no participants of their own.
  if (!publicOnly && (affirmed(text.people, minors) || affirmed(text.people, allAges) || mentionsMinorAge(text.people))) signals.add("minors");
  if (!publicOnly && affirmed(text.people, vulnerable)) signals.add("vulnerable");
  if (affirmed([...text.design, ...text.data], genetics)) signals.add("genetics");
  const risk = text.risk.map(sentence => sentence
    .replace(/\brisk factors?\b|عوامل (?:ال)?خطر/g, " ")
    .replace(/\b(?:no|not|never|nor) (?:\w+ ){0,2}(?:greater|more|higher|exceed\w*|above|beyond) (?:than )?(?:the )?(?:minimal|low|negligible)(?: risk)?\b|(?:لا|لن) (?:ي|ت)?(?:تجاوز|تتجاوز|يتجاوز|تفوق|يفوق|تزيد|يزيد) (?:عن )?(?:[^\s،,]+ ){0,2}(?:ال)?(?:حد (?:ال)?ادنى|خطر الادنى)/g, " "));
  if (affirmed(risk, highRisk) || (!records && affirmed([...text.people, ...text.design], sensitive))) signals.add("above_minimal_risk");
  const saysAnonymous = everything.some(sentence => {
    const match = new RegExp(anonymous.source).exec(sentence);
    return !!match && (/^(?:no|not|never|cannot|without|دون|بدون|لا) /.test(match[0]) || !isNegated(sentence, match.index, match.index + match[0].length));
  });
  const names = text.data.some(sentence => !removesIdentity.test(sentence) && affirmed([sentence], collectsIdentity));
  if (names || affirmed(text.data, coded)) signals.add("identifiers");
  if (!publicOnly && affirmed(records ? text.design.filter(sentence => future.test(sentence)) : text.design, contact)) signals.add("contact");
  if (!records && !publicOnly && affirmed(text.procedures, lowIntervention)) signals.add("intervention");
  return {
    signals: Array.from(signals),
    anonymous: saysAnonymous,
    anonymousAtSource: affirmed(text.data, anonymousAtSource),
    publicData: publicOnly,
    records,
    survey: type === "survey_questionnaire" || affirmed(text.design, surveyWork),
    observational: type === "observational" || affirmed(text.design, observationalWork),
    adults: exact(text.people, adultPeople),
    contradictsAnonymity: saysAnonymous && names,
  };
}
