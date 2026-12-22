import type { ApplicationScreeningJob } from "../../drizzle/screeningSchema";
import { stage1FieldLabel } from "../../shared/stage1Fields";
import { STAGE2_FIELDS, type Stage2Field } from "../../shared/stage2Fields";
import type { AttentionCheck } from "../../shared/submissionQuality";
import {
  swarmDomains,
  swarmPasses,
  type SwarmDomain,
} from "../../shared/submissionSwarm";
import { decodeSubmissionScreening } from "./submissionScreening";

type Copy = readonly [string, string];

const attentionRequests: Record<AttentionCheck, Copy> = {
  vulnerable_safeguards: [
    "If anyone may be especially vulnerable, explain why their inclusion is necessary and how their rights and choices will be protected.",
    "إذا شملت الدراسة فئات مستضعفة، فبرّر إشراكها وبيّن كيف ستحمي حقوق أفرادها وحرية اختيارهم.",
  ],
  trial_registration: [
    "If this is a clinical trial, describe the applicable registration and regulatory steps and their current status.",
    "إذا كانت الدراسة تجربة سريرية، فاذكر إجراءات التسجيل والموافقات التنظيمية المنطبقة وحالتها الحالية.",
  ],
  no_placeholders: [
    "Replace any template text or assumptions with verified details. Identify anything still undecided.",
    "استبدل نصوص القالب أو الافتراضات بمعلومات موثّقة، وحدد ما لم يُحسم بعد.",
  ],
};

const stage1Requests = new Map<string, Copy>([
  [
    "researchTitle",
    [
      "Align the title with the study design and population.",
      "طابق العنوان مع تصميم الدراسة والفئة المستهدفة.",
    ],
  ],
  [
    "researchType",
    [
      "Identify the design used in the methods.",
      "حدّد تصميم الدراسة وفقاً للمنهجية.",
    ],
  ],
  [
    "irbCategory",
    [
      "Explain why the requested review category fits the proposed procedures and risks.",
      "برّر اختيار فئة المراجعة في ضوء الإجراءات والمخاطر المقترحة.",
    ],
  ],
  [
    "principalInvestigator",
    [
      "Confirm who is responsible for conducting the study.",
      "حدّد الباحث المسؤول عن تنفيذ الدراسة.",
    ],
  ],
  [
    "piEmail",
    [
      "Check the investigator’s contact email in the application.",
      "راجع البريد الإلكتروني للباحث في الطلب.",
    ],
  ],
  [
    "piInstitution",
    [
      "Confirm the investigator’s institutional affiliation.",
      "تحقّق من الجهة التي ينتمي إليها الباحث.",
    ],
  ],
  [
    "piDepartment",
    [
      "Confirm the department responsible for the study.",
      "حدّد القسم المسؤول عن الدراسة.",
    ],
  ],
  [
    "fundingSource",
    [
      "Describe the funding source and sponsor’s role, or state if the study is unfunded.",
      "بيّن مصدر التمويل ودور المموّل أو اذكر إن كانت الدراسة دون تمويل.",
    ],
  ],
  [
    "estimatedDuration",
    [
      "Give a realistic timeline for the proposed procedures.",
      "حدّد جدولاً زمنياً واقعياً للإجراءات المقترحة.",
    ],
  ],
]);

// Untrusted suggestions may select only predefined requests in their own field
// or domain. Never interpolate model prose, identifiers, scores or findings.
type Topic = {
  domain: SwarmDomain;
  pattern: RegExp;
} & ({ field: Stage2Field; request?: Copy } | { check: AttentionCheck });
const topics: Topic[] = [
  {
    domain: "privacy",
    field: "confidentialityMeasures",
    pattern:
      /retention|retain|delet|destroy|destruct|احتفاظ|إتلاف|حذف|مدة الحفظ/i,
    request: [
      "Specify the retention period, who will delete the data and how.",
      "حدّد مدة الاحتفاظ بالبيانات ومن يتولى إتلافها وكيفية ذلك.",
    ],
  },
  {
    domain: "privacy",
    field: "confidentialityMeasures",
    pattern: /transfer|shar(e|ing)|cross.border|نقل البيانات|مشاركة البيانات/i,
    request: [
      "If data will be shared, identify the recipients, purpose and transfer safeguards.",
      "إن كنت ستشارك البيانات، فحدّد المستلمين والغرض وضمانات النقل.",
    ],
  },
  {
    domain: "privacy",
    field: "confidentialityMeasures",
    pattern: /access|encrypt|storage|صلاحيات|وصول|تشفير|تخزين/i,
    request: [
      "Describe where data will be stored, who can access them and how access is restricted.",
      "حدّد مكان تخزين البيانات ومن يمكنه الاطلاع عليها وكيفية تقييد الوصول إليها.",
    ],
  },
  {
    domain: "privacy",
    field: "confidentialityMeasures",
    pattern: /identif|pseudonym|anonym|minimi[sz]|معرّ?فات|الهوية|ترميز/i,
    request: [
      "Explain which identifiers are necessary and how you will separate them from research data.",
      "وضّح المعرّفات الضرورية وكيفية فصلها عن بيانات البحث.",
    ],
  },
  {
    domain: "ethics",
    field: "informedConsentProcess",
    pattern: /withdraw|انسحاب/i,
    request: [
      "Explain how participants can withdraw and what happens to data already collected.",
      "اشرح كيفية انسحاب المشاركين ومصير البيانات التي جُمعت قبل الانسحاب.",
    ],
  },
  {
    domain: "ethics",
    field: "informedConsentProcess",
    pattern: /waiver|consent|موافقة|إعفاء/i,
  },
  {
    domain: "ethics",
    field: "riskAssessment",
    pattern: /risk|harm|adverse|مخاطر|ضرر|أضرار/i,
  },
  {
    domain: "ethics",
    field: "benefitAssessment",
    pattern: /benefit|فوائد|فائدة/i,
  },
  {
    domain: "methodology",
    field: "sampleSize",
    pattern: /sample.size|power calculation|حجم العينة|القوة الإحصائية/i,
  },
  {
    domain: "methodology",
    field: "methodology",
    pattern: /analysis|statistic|تحليل|إحصائ/i,
    request: [
      "Link each research objective to the outcome measured and the planned analysis.",
      "اربط كل هدف بحثي بالنتيجة المراد قياسها وخطة تحليلها.",
    ],
  },
  {
    domain: "regulatory",
    check: "trial_registration",
    pattern:
      /trial registration|registr(y|ation)|sfda|تسجيل التجربة|سجل التجارب|الغذاء والدواء/i,
  },
  {
    domain: "advocacy",
    check: "vulnerable_safeguards",
    pattern: /vulnerab|minor\b|children|assent|مستضعف|الأطفال|القصّر/i,
  },
  {
    domain: "scientific",
    field: "conflictOfInterest",
    pattern: /conflict|funding|sponsor|تضارب|تمويل|راعي/i,
  },
];
const domainRequests: Record<SwarmDomain, Copy> = {
  methodology: [
    "Explain how the study design and analysis answer the research question.",
    "وضّح كيف يجيب تصميم الدراسة وتحليلها عن سؤال البحث.",
  ],
  ethics: [
    "Explain how you will protect participants’ choices and manage risks.",
    "وضّح كيف ستحمي حرية اختيار المشاركين وتدير المخاطر.",
  ],
  regulatory: [
    "Identify the permissions needed at each study site and which are still pending.",
    "حدّد الموافقات اللازمة في كل موقع للدراسة وما لا يزال قيد الانتظار.",
  ],
  advocacy: [
    "Describe how you will recruit participants fairly and avoid pressure to participate.",
    "اشرح كيف ستختار المشاركين بعدالة وتتجنّب الضغط عليهم للمشاركة.",
  ],
  privacy: [
    "Explain how you will protect data from collection through disposal.",
    "اشرح كيفية حماية البيانات من جمعها حتى إتلافها.",
  ],
  scientific: [
    "Describe the gap this study addresses and why the proposed approach is feasible.",
    "وضّح الفجوة التي تعالجها الدراسة وأسباب قابلية تنفيذ المنهج المقترح.",
  ],
};

/**
 * Private, editable draft for the authorized editor holding the current case.
 * Caller checks claim, role, applicant and version. Only completed evidence on
 * consented escalations is usable. Outages alone never justify a revision.
 * Empty means no supported draft. This never writes, rescores or sends.
 */
export function buildRevisionPlan(
  job: ApplicationScreeningJob,
  lang: "en" | "ar"
): string {
  if (job.status !== "escalated") return "";
  const screening = decodeSubmissionScreening(job);
  if (
    screening.route !== "attention" ||
    screening.localChecksOnly ||
    screening.outcome !== "human_review_required"
  )
    return "";

  const ar = lang === "ar";
  const local = (copy: Copy) => copy[ar ? 1 : 0];
  const requests = new Map<string, number>();
  const detailed = new Map<string, number>();
  const general = new Map<string, string>();
  const add = (text: string, priority: number) =>
    requests.set(text, Math.min(requests.get(text) ?? Infinity, priority));
  const fieldRequest = (field: string, priority: number, suggestion?: Copy) => {
    const entry = STAGE2_FIELDS.find(item => item.key === field);
    if (entry) {
      const text = suggestion
        ? local(suggestion)
        : ar
          ? entry.helpAr
          : entry.helpEn;
      const line = `${entry[lang]} — ${text}`;
      if (suggestion)
        detailed.set(
          field,
          Math.min(priority, detailed.get(field) ?? Infinity)
        );
      else general.set(field, line);
      add(line, priority);
    } else {
      const copy = stage1Requests.get(field);
      if (copy)
        add(`${stage1FieldLabel(field, ar)} — ${local(copy)}`, priority);
    }
  };
  const propose = (topic: Topic, priority: number) => {
    if ("check" in topic) add(local(attentionRequests[topic.check]), priority);
    else fieldRequest(topic.field, priority, topic.request);
  };

  for (const item of screening.attention ?? [])
    add(local(attentionRequests[item.id]), 1);
  for (const pass of swarmPasses) {
    const panel = screening.swarm?.[pass];
    if (!panel || panel === "unavailable") continue;
    for (const domain of swarmDomains) {
      const { signal, action } = panel[domain];
      if (signal === "clear") continue;
      const priority = signal === "red_flag" ? 0 : 3;
      const matches = topics.filter(
        t => t.domain === domain && t.pattern.test(action)
      );
      if (!matches.length) add(local(domainRequests[domain]), priority);
      for (const topic of matches) propose(topic, priority);
    }
  }
  for (const stage of [screening.stage1, screening.stage2]) {
    if (stage?.status === "needs_information") {
      for (const issue of stage.issues) fieldRequest(issue.field, 2);
    } else if (stage?.status === "completed") {
      for (const item of stage.fieldScores ?? []) {
        if (item.score >= 70) continue;
        const priority = item.score < 50 ? 0 : 4;
        const suggested = [
          item.suggestion,
          stage.fieldSuggestions?.[item.field],
        ].join(" ");
        const matches = topics.filter(
          t =>
            "field" in t && t.field === item.field && t.pattern.test(suggested)
        );
        if (!matches.length) fieldRequest(item.field, priority);
        for (const topic of matches) propose(topic, priority);
      }
    }
  }
  // Never let a routine tip displace a higher-priority safety concern.
  for (const [field, priority] of detailed) {
    const prompt = general.get(field);
    if (prompt && priority <= (requests.get(prompt) ?? Infinity))
      requests.delete(prompt);
  }
  if (!requests.size) return "";
  let draft = ar
    ? "يرجى توضيح النقاط التالية وتحديد موضع كل تعديل في البروتوكول. إذا لم تنطبق نقطة، فاذكر السبب."
    : "Please address these points and identify each change in the protocol. If a point does not apply, explain why.";
  for (const [text] of [...requests].sort((a, b) => a[1] - b[1])) {
    const line = "\n• " + text;
    if (draft.length + line.length > 1500) break;
    draft += line;
  }
  return draft;
}
