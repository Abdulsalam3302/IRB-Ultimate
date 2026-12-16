import { GUIDELINE_METADATA } from "./guidelineMetadata";
import { getWorkspaceMetadata } from "./publicPaths";
export { PUBLIC_PATHS } from "./publicPaths";

export type SiteLanguage = "en" | "ar";
export type PublicPageMetadata = {
  path: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
};

/** Public information only. Never add application, identity, or certificate-number routes. */
export const PUBLIC_PAGES: PublicPageMetadata[] = [
  { path: "/", titleEn: "Prepare an IRB Application in Saudi Arabia", titleAr: "إعداد طلب مراجعة أخلاقيات البحث في السعودية", descriptionEn: "Draft a research ethics application in Arabic or English. Organize your protocol and check for missing information before requesting formal review.", descriptionAr: "أعدّ مسودة طلب أخلاقيات البحث بالعربية أو الإنجليزية. نظّم بروتوكولك وتحقّق من المعلومات الناقصة قبل طلب المراجعة الرسمية." },
  { path: "/resources", titleEn: "IRB Guides, Checklists and Templates for Saudi Researchers", titleAr: "أدلة وقوائم تحقق ونماذج أخلاقيات البحث للباحثين في السعودية", descriptionEn: "Step-by-step IRB guides, an application checklist, review categories, consent and data protection guidance, and draft templates for research in Saudi Arabia.", descriptionAr: "أدلة خطوة بخطوة لطلبات أخلاقيات البحث، وقائمة تحقق، وفئات المراجعة، وإرشادات الموافقة وحماية البيانات، ونماذج أولية للبحث في السعودية." },
  { path: "/about", titleEn: "About us", titleAr: "من نحن", descriptionEn: "Meet the founder and explore our work on bilingual research ethics applications, participant protection and responsible AI in Saudi Arabia.", descriptionAr: "تعرّف على المؤسس ورسالتنا في تسهيل طلبات أخلاقيات البحث بالعربية والإنجليزية وحماية المشاركين والاستخدام المسؤول للذكاء الاصطناعي في السعودية." },
  { path: "/policy", titleEn: "Platform use and research review policy", titleAr: "سياسة استخدام المنصة ومراجعة البحوث", descriptionEn: "Understand the platform's scope, researcher responsibilities, AI assistance, human decision authority, and data protection requirements.", descriptionAr: "تعرّف على نطاق المنصة ومسؤوليات الباحث ودور الذكاء الاصطناعي وصلاحية القرار البشري ومتطلبات حماية البيانات." },
  { path: "/disclaimer", titleEn: "About IRB Saudi Arabia and service scope", titleAr: "عن منصة IRB السعودية ونطاق الخدمة", descriptionEn: "Learn about the independent digital research ethics workflow platform, its founder, service limitations, and planned international expansion.", descriptionAr: "تعرّف على المنصة المستقلة لإدارة إجراءات أخلاقيات البحث ومؤسسها وحدود الخدمة وخطط التوسع الدولي." },
  { path: "/institutions", titleEn: "Digital IRB for Institutions in Saudi Arabia", titleAr: "مبادرة Digital IRB للمؤسسات في السعودية", descriptionEn: "Universities, hospitals and research centers can apply to discuss a digital research ethics pilot, training or collaboration. Participation requires a separate agreement.", descriptionAr: "يمكن للجامعات والمستشفيات ومراكز الأبحاث تقديم طلب لبحث تجربة رقمنة إجراءات أخلاقيات البحث أو التدريب أو التعاون. تتطلب المشاركة اتفاقاً منفصلاً." },
  { path: "/support", titleEn: "Researcher support", titleAr: "دعم الباحثين", descriptionEn: "Get help with research ethics applications, account access, document preparation, and platform issues.", descriptionAr: "احصل على المساعدة في طلبات أخلاقيات البحث والدخول إلى الحساب وإعداد المستندات ومشكلات المنصة." },
  { path: "/verify", titleEn: "Verify a platform IRB record", titleAr: "التحقق من سجل IRB في المنصة", descriptionEn: "Look up an IRB record by its reference number and check its current status. Online verification does not establish acceptance in another institution or country.", descriptionAr: "ابحث عن سجل IRB برقمه المرجعي وتحقق من حالته الحالية. التحقق الإلكتروني لا يثبت قبول السجل لدى مؤسسة أخرى أو في دولة أخرى." },
  ...GUIDELINE_METADATA.map(doc => ({ path: `/resources/guideline/${doc.slug}`, titleEn: doc.titleEn, titleAr: doc.titleAr, descriptionEn: doc.descEn, descriptionAr: doc.descAr })),
];

export function getPageMetadata(path: string, language: SiteLanguage = "en") {
  const barePath = path.split(/[?#]/, 1)[0] || "/";
  const page = PUBLIC_PAGES.find(row => row.path === barePath);
  if (!page) return getWorkspaceMetadata(path, language);
  const isAr = language === "ar";
  return {
    path: barePath,
    title: `${isAr ? page.titleAr : page.titleEn} | IRB Saudi Arabia`,
    description: isAr ? page.descriptionAr : page.descriptionEn,
    robots: "index, follow",
    indexable: true,
  };
}

export const SITE_NAME = "IRB Saudi Arabia";
/** Update when public page or guide content changes (drives sitemap lastmod and schema dateModified). */
export const PUBLIC_CONTENT_UPDATED = "2026-12-16";
export const SITE_NAME_AR = "منصة IRB السعودية";

/** Only a configured HTTPS origin can become a canonical or sitemap hostname. */
export function getPublicSiteOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || !["", "/"].includes(parsed.pathname)) return null;
    if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) return null;
    return parsed.origin;
  } catch { return null; }
}
