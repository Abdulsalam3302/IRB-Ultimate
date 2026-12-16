import { GUIDELINE_METADATA } from "./guidelineMetadata";
import { ABOUT_PATHS, ABOUT_ROUTES, aboutLanguage, getWorkspaceMetadata } from "./publicPaths";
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
  ...ABOUT_ROUTES.map(path => ({
    path,
    titleEn: "About Us",
    titleAr: "من نحن",
    descriptionEn: "Meet the founder of IRB Saudi Arabia and explore how this Saudi initiative brings research ethics, participant protection and responsible AI together.",
    descriptionAr: "تعرّف على مؤسس منصة IRB السعودية ورسالة المبادرة في تعزيز أخلاقيات البحث وحماية المشاركين والاستخدام المسؤول للذكاء الاصطناعي.",
  })),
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
  const isAr = (aboutLanguage(barePath) ?? language) === "ar";
  return {
    path: barePath === "/about" ? ABOUT_PATHS[language] : barePath,
    title: `${isAr ? page.titleAr : page.titleEn} | IRB Saudi Arabia`,
    description: isAr ? page.descriptionAr : page.descriptionEn,
    robots: "index, follow",
    indexable: true,
  };
}

export const CANONICAL_PAGES = PUBLIC_PAGES.filter(page => page.path !== "/about");
export const ABOUT_ALTERNATES = { ...ABOUT_PATHS, "x-default": ABOUT_PATHS.en };

export const SITE_NAME = "IRB Saudi Arabia";
/** Update when public page or guide content changes (drives sitemap lastmod and schema dateModified). */
export const PUBLIC_CONTENT_UPDATED = "2026-12-16";
export const SITE_NAME_AR = "منصة IRB السعودية";

export function siteSchema(origin: string | null) {
  const organizationId = `${origin ?? ""}/#organization`;
  const websiteId = `${origin ?? ""}/#website`;
  const organization = {
    "@type": "Organization", "@id": organizationId, name: SITE_NAME, alternateName: SITE_NAME_AR,
    ...(origin ? { url: `${origin}/`, logo: `${origin}/logo.svg`, image: `${origin}/email-logo.png` } : {}),
    description: "Independent digital platform for preparing research ethics (IRB) applications in Saudi Arabia.",
    areaServed: { "@type": "Country", name: "Saudi Arabia" }, knowsLanguage: ["ar", "en"],
    contactPoint: { "@type": "ContactPoint", contactType: "customer support", availableLanguage: ["Arabic", "English"], ...(origin ? { url: `${origin}/support` } : {}) },
  };
  const website = { "@type": "WebSite", "@id": websiteId, name: SITE_NAME, alternateName: SITE_NAME_AR, inLanguage: ["en", "ar"], publisher: { "@id": organizationId }, ...(origin ? { url: `${origin}/` } : {}) };
  return { organizationId, websiteId, organization, website };
}

/** Reuse the static schema after a client-side language or route change. */
export function aboutGraph(origin: string | null, lang: SiteLanguage, founder: readonly [string, string]) {
  const { organizationId, websiteId, organization, website } = siteSchema(origin);
  const meta = getPageMetadata(ABOUT_PATHS[lang]);
  const url = origin ? `${origin}${meta.path}` : undefined;
  const person = {
    "@type": "Person",
    name: founder[0],
    alternateName: founder[1],
    ...(origin ? {
      image: {
        "@type": "ImageObject",
        url: `${origin}/abdulsalam-aleid.jpg`,
        width: 768,
        height: 612,
      },
    } : {}),
  };
  return [
    { ...organization, founder: person },
    website,
    {
      "@type": "AboutPage", name: meta.title, description: meta.description, inLanguage: lang, url,
      dateModified: PUBLIC_CONTENT_UPDATED, isPartOf: { "@id": websiteId }, about: { "@id": organizationId },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: lang === "ar" ? SITE_NAME_AR : SITE_NAME, item: origin ? `${origin}/` : undefined },
        { "@type": "ListItem", position: 2, name: meta.title, item: url },
      ],
    },
  ];
}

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
