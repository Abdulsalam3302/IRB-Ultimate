import { z } from "zod";
import { getRequiredFieldIssue } from "./applicationRequirements";

export const studyOptions = {
  sector: {
    Healthcare: "الرعاية الصحية",
    "Life sciences": "العلوم الحيوية",
    "Public health": "الصحة العامة",
    Pharmaceuticals: "الأدوية",
    "Medical devices": "الأجهزة الطبية",
    Education: "التعليم",
    "Social sciences": "العلوم الاجتماعية",
    Technology: "التقنية",
    "Environment and agriculture": "البيئة والزراعة",
    "Business and industry": "الأعمال والصناعة",
  },
  specialty: {
    Medicine: "الطب",
    Surgery: "الجراحة",
    Genetics: "الوراثة",
    Pediatrics: "طب الأطفال",
    "Obstetrics and gynecology": "النساء والولادة",
    Nursing: "التمريض",
    Pharmacy: "الصيدلة",
    Dentistry: "طب الأسنان",
    "Allied health": "العلوم الطبية التطبيقية",
    "Mental health": "الصحة النفسية",
    "Public health and epidemiology": "الصحة العامة والوبائيات",
    "Laboratory sciences": "علوم المختبرات",
    "Health informatics": "المعلوماتية الصحية",
    "Health services": "الخدمات الصحية",
    "Education and training": "التعليم والتدريب",
    "Behavioral sciences": "العلوم السلوكية",
  },
  piQualification: {
    MD: "MD · دكتور في الطب",
    PhD: "PhD · دكتوراه",
    "MD/PhD": "MD/PhD · طبيب وباحث",
    MBBS: "MBBS · بكالوريوس الطب والجراحة",
    PharmD: "PharmD · دكتور صيدلة",
    "Master’s": "ماجستير",
    "Bachelor’s": "بكالوريوس",
  },
  scope: {
    local: "مدينة أو منطقة أو أكثر داخل السعودية",
    national: "جميع مناطق السعودية",
    international: "دولي",
  },
  role: {
    both: "مصدر بيانات وموقع تنفيذ",
    data: "مصدر بيانات فقط",
    conduct: "موقع تنفيذ فقط",
  },
  source: {
    "Hospital records": "السجلات الطبية",
    "Registry or database": "سجل أو قاعدة بيانات",
    "Survey or interview": "استبيان أو مقابلة",
    "Direct observations": "ملاحظات مباشرة",
    "Laboratory or biobank": "مختبر أو بنك حيوي",
    "Public dataset": "مجموعة بيانات عامة",
    "Published literature": "منشورات علمية",
  },
  access: {
    pending: "قيد طلب الإذن",
    authorized: "تم الحصول على الإذن",
    public: "متاح للعامة",
    not_required: "لا يلزم إذن",
  },
  region: {
    Riyadh: "الرياض",
    Makkah: "مكة المكرمة",
    Madinah: "المدينة المنورة",
    Qassim: "القصيم",
    "Eastern Province": "المنطقة الشرقية",
    Asir: "عسير",
    Tabuk: "تبوك",
    Hail: "حائل",
    "Northern Borders": "الحدود الشمالية",
    Jazan: "جازان",
    Najran: "نجران",
    "Al Bahah": "الباحة",
    "Al Jouf": "الجوف",
  },
} as const;

const display = {
  local: "Selected Saudi cities or regions",
  national: "Saudi Arabia · nationwide",
  international: "International",
  both: "Data and conduct",
  data: "Data source only",
  conduct: "Study conduct only",
  pending: "Permission pending",
  authorized: "Permission obtained",
  public: "Public access",
  not_required: "Permission not required",
};
export function studyLabel(
  key: keyof typeof studyOptions,
  value: string,
  ar: boolean
) {
  if (!Object.hasOwn(studyOptions[key], value)) return value;
  if (ar) return (studyOptions[key] as Record<string, string>)[value];
  return Object.hasOwn(display, value)
    ? display[value as keyof typeof display]
    : value;
}

const field = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .refine(
      v => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v),
      "Use single-line text."
    );
const site = z
  .object({
    name: field(200),
    country: field(120),
    region: field(120),
    city: field(120),
    role: z.enum(["both", "data", "conduct"]),
    source: field(240),
    access: z.enum(["pending", "authorized", "public", "not_required"]),
    reference: field(320).refine(
      s =>
        !/https?:\/\/[^\s]*(?:[?#]|@)|(?:password|access_token|api_key)\s*[:=]/i.test(
          s
        ),
      "Use a public landing page or reference without credentials or query parameters."
    ),
  })
  .strict();
export const studyProfileSchema = z
  .object({
    sector: field(120),
    specialty: field(120),
    piQualification: field(120),
    scope: z.enum(["local", "national", "international"]),
    sites: z.array(site).max(30),
  })
  .strict();
export type StudyProfile = z.infer<typeof studyProfileSchema>;
export type StudySite = z.infer<typeof site>;
export const emptyStudySite = (): StudySite => ({
  name: "",
  country: "Saudi Arabia",
  region: "",
  city: "",
  role: "both",
  source: "",
  access: "pending",
  reference: "",
});
export const emptyStudyProfile = (): StudyProfile => ({
  sector: "",
  specialty: "",
  piQualification: "",
  scope: "local",
  sites: [emptyStudySite()],
});
export function parseStudyProfile(raw?: string | null): StudyProfile | null {
  if (!raw || raw.length > 100_000) return null;
  try {
    const parsed = studyProfileSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export function isSaudiSite(country: string) {
  return /^(?:saudi arabia|kingdom of saudi arabia|ksa|sa|sau|السعودية|المملكة العربية السعودية)$/iu.test(
    country.trim()
  );
}

// Existing submissions and studies without a site profile retain their original requirements.
// Drafts may be partial. A submitted profile must link the study and data to a named source.
export function studyProfileIssue(
  profile: StudyProfile | null,
  ar: boolean
): string | null {
  if (!profile) return null;
  const parsed = studyProfileSchema.safeParse(profile);
  if (!parsed.success)
    return ar
      ? "تحقق من النصوص والمراجع وأزل أي بيانات دخول أو روابط خاصة."
      : "Check field lengths and remove any private links or access credentials.";
  const { sector, specialty, scope, sites } = parsed.data;
  const blank = (value: string) => !!getRequiredFieldIssue(value);
  if (blank(sector) || blank(specialty))
    return ar
      ? "حدد القطاع والتخصص الرئيسي."
      : "Choose the sector and major specialty.";
  if (!sites.some(s => s.role !== "conduct"))
    return ar ? "أضف مصدر البيانات." : "Add a data source.";
  if (!sites.some(s => s.role !== "data"))
    return ar
      ? "حدد موقع تنفيذ البحث."
      : "Identify where the study will be conducted.";
  const seen = new Set<string>();
  for (const [index, s] of sites.entries()) {
    const prefix = ar ? `الموقع ${index + 1} · ` : `Site ${index + 1} · `;
    if (blank(s.name) || blank(s.country))
      return (
        prefix +
        (ar
          ? "أدخل اسم الجهة والدولة."
          : "Enter the organization or dataset name and country.")
      );
    if (scope !== "international" && !isSaudiSite(s.country))
      return (
        prefix +
        (ar
          ? "اختر النطاق الدولي أو صحح الدولة."
          : "Select international coverage or correct the country.")
      );
    if (scope === "local" && blank(s.region) && blank(s.city))
      return (
        prefix + (ar ? "أدخل المدينة أو المنطقة." : "Enter a city or region.")
      );
    if (s.role !== "conduct" && blank(s.source))
      return (
        prefix + (ar ? "حدد نوع مصدر البيانات." : "Choose the source of data.")
      );
    const identity = JSON.stringify([
      s.name,
      s.country,
      s.region,
      s.city,
      s.role,
      s.source,
      s.reference,
    ])
      .normalize("NFKC")
      .toLowerCase();
    if (seen.has(identity))
      return (
        prefix +
        (ar ? "هذا الموقع مكرر." : "This site and source are already listed.")
      );
    seen.add(identity);
  }
  return null;
}
