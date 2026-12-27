import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { loadEnv } from "vite";
import { ABOUT_ALTERNATES, CANONICAL_PAGES, PUBLIC_CONTENT_UPDATED, PUBLIC_PAGES, SITE_NAME, aboutGraph, getPageMetadata, getPublicSiteOrigin, siteSchema } from "../shared/seo";
import { ABOUT_PATHS, aboutLanguage } from "../shared/publicPaths";
import { about, type Bilingual } from "../shared/about";
import { ethicsReferences } from "../shared/ethicsReferences";
import { institutionFaqs } from "../shared/institutions";
import { getPublicOffer } from "../shared/publicOffer";
import { getPlatformFaqs } from "../shared/platformFaqs";
import { GUIDELINE_DOCS } from "../shared/guidelineDocs";

/**
 * Pre-renders every public information page as static, crawlable HTML with
 * bilingual content, canonical URLs, Open Graph data and schema.org graphs, and
 * generates sitemap.xml, robots.txt, llms.txt and llms-full.txt. Search engines
 * and AI answer engines (which usually do not run JavaScript) read these files;
 * the SPA takes over for people once the bundle loads.
 */
const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, "dist/public");
const buildEnv = loadEnv("production", root, "VITE_");
const offer = getPublicOffer(process.env.VITE_IRB_INTAKE_MODE ?? buildEnv.VITE_IRB_INTAKE_MODE);
const faqs = getPlatformFaqs(offer.scope);
const origin = getPublicSiteOrigin(process.env.VITE_PUBLIC_SITE_URL || buildEnv.VITE_PUBLIC_SITE_URL);
// Content-change date (not build date) so dateModified/lastmod stay truthful across redeploys.
const today = PUBLIC_CONTENT_UPDATED;
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const json = (x: unknown) => JSON.stringify(x).replace(/</g, "\\u003c");
const absolute = (p: string) => (origin ? `${origin}${p}` : p);

let original = await readFile(path.join(output, "index.html"), "utf8");
// Social cards require absolute image URLs.
if (origin) original = original.replace(/content="\/email-logo\.png"/g, () => `content="${origin}/email-logo.png"`);
await writeFile(path.join(output, "workspace.html"), original);

const guideBySlug = new Map(GUIDELINE_DOCS.map(doc => [`/resources/guideline/${doc.slug}`, doc]));
const { organizationId, websiteId, organization, website } = siteSchema(origin);
const service = {
  "@type": "Service", name: "Online research ethics (IRB) application preparation", serviceType: "Research ethics application preparation",
  provider: { "@id": organizationId }, areaServed: { "@type": "Country", name: "Saudi Arabia" }, availableLanguage: ["Arabic", "English"],
  description: `Prepare a research ethics application by form or chat in Arabic or English. ${offer.scope.en}`,
};
const faqSchema = (questions: ReadonlyArray<{ qEn: string; aEn: string }>) => ({ "@type": "FAQPage", mainEntity: questions.map(faq => ({ "@type": "Question", name: faq.qEn, acceptedAnswer: { "@type": "Answer", text: faq.aEn } })) });

const HOW_IT_WORKS = offer.steps;

function breadcrumb(pagePath: string, title: string) {
  const items = [{ name: SITE_NAME, path: "/" }];
  if (pagePath.startsWith("/resources/")) items.push({ name: "Resources", path: "/resources" });
  if (pagePath !== "/") items.push({ name: title, path: pagePath });
  return { "@type": "BreadcrumbList", itemListElement: items.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, ...(origin ? { item: `${origin}${item.path}` } : {}) })) };
}

function renderNav(lang: "en" | "ar") {
  return CANONICAL_PAGES
    .filter(p => !p.path.includes("guideline") && (!aboutLanguage(p.path) || p.path === ABOUT_PATHS[lang]))
    .map(p => `<a href="${escape(p.path)}">${escape(lang === "ar" ? p.titleAr : p.titleEn)}</a>`)
    .join(" · ");
}
const guideLinks = `<section><h2>Guides for researchers</h2><ul>${GUIDELINE_DOCS.filter(doc => doc.slug !== "privacy-policy").map(doc => `<li><a href="/resources/guideline/${escape(doc.slug)}">${escape(doc.titleEn)}</a> — ${escape(doc.descEn)}</li>`).join("")}</ul><div dir="rtl" lang="ar"><h2>أدلة للباحثين</h2><ul>${GUIDELINE_DOCS.filter(doc => doc.slug !== "privacy-policy").map(doc => `<li><a href="/resources/guideline/${escape(doc.slug)}">${escape(doc.titleAr)}</a></li>`).join("")}</ul></div></section>`;
const howItWorks = `<section><h2>How it works</h2><ol>${HOW_IT_WORKS.map(([en, , textEn]) => `<li><strong>${escape(en)}:</strong> ${escape(textEn)}</li>`).join("")}</ol><div dir="rtl" lang="ar"><h2>كيف تعمل المنصة</h2><ol>${HOW_IT_WORKS.map(([, ar, , textAr]) => `<li><strong>${escape(ar)}:</strong> ${escape(textAr)}</li>`).join("")}</ol></div></section>`;
const renderFaqs = (questions: ReadonlyArray<{ qEn: string; aEn: string; qAr: string; aAr: string }>) => questions.map(f => `<section><h2>${escape(f.qEn)}</h2><p>${escape(f.aEn)}</p><div dir="rtl" lang="ar"><h2>${escape(f.qAr)}</h2><p>${escape(f.aAr)}</p></div></section>`).join("");

const faqHtml = renderFaqs(faqs);
function renderProfile(i: 0 | 1) {
  const paragraph = (s: Bilingual) => `<p>${escape(s[i])}</p>`;
  const parts = (...items: { title: Bilingual; text: Bilingual }[]) =>
    items.map(item => `<h3>${escape(item.title[i])}</h3>${paragraph(item.text)}`).join("");
  return `<section lang="${i ? "ar" : "en"}" dir="${i ? "rtl" : "ltr"}">
    <h2>${escape(about.title[i])}</h2>${paragraph(about.intro)}
    ${parts(about.identity)}${paragraph(about.identityMore)}${parts(...about.purpose)}
    <h2>${i ? "أهدافنا الاستراتيجية" : "Our strategic objectives"}</h2>${parts(...about.objectives)}
    <h2>${i ? "قيمنا" : "Our core values"}</h2>${parts(...about.values)}
    <h2>${i ? "المؤسس" : "Our founder"}</h2><h3>${escape(about.founder[i])}</h3>
    <img src="/abdulsalam-aleid.jpg" alt="${escape(about.founder[i])}" width="384" height="306" style="max-width:100%;height:auto;filter:grayscale(100%)" loading="lazy">
    ${paragraph(about.founderRole)}${paragraph(about.bio)}${paragraph(about.founding)}
    <blockquote>${paragraph(about.message)}${paragraph(about.letter)}</blockquote>
    <h2>${i ? "حماية المشاركين" : "Human research protection"}</h2>${parts(...about.protection)}
    ${parts(about.digital,...about.journey,about.intelligence)}
    <p>${escape(about.privacy[i])} <a href="/resources/guideline/privacy-policy">${i ? "سياسة الخصوصية" : "Privacy Policy"}</a></p>
    ${parts(about.communication,about.standards)}
    <ul>${ethicsReferences.map(ref=>`<li><a href="${escape(ref.url)}">${escape(ref.title[i])}</a> ${escape(ref.text[i])}</li>`).join("")}</ul>
    ${parts(about.quality,about.international)}${paragraph(about.network)}${paragraph(about.promise)}
  </section>`;
}
for (const page of PUBLIC_PAGES) {
  const metadata = getPageMetadata(page.path);
  const canonical = origin ? `${origin}${metadata.path}` : null;
  const profileLang = aboutLanguage(metadata.path);
  const isArabic = profileLang === "ar";
  const alternates = origin && profileLang
    ? Object.entries(ABOUT_ALTERNATES).map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${escape(origin + href)}"/>`).join("")
    : "";
  // Replacer functions: `$&`-style patterns in content can never be interpreted.
  let html = original.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(metadata.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/>/, () => `<meta name="description" content="${escape(metadata.description)}" />`)
    .replace(/<meta name="robots" content="[^"]*"\s*\/>/, () => `<meta name="robots" content="${origin ? `${metadata.robots}, max-image-preview:large, max-snippet:-1` : "noindex, nofollow"}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/>/, () => `<meta property="og:title" content="${escape(metadata.title)}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/>/, () => `<meta property="og:description" content="${escape(metadata.description)}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/>/, () => `<meta name="twitter:title" content="${escape(metadata.title)}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/>/, () => `<meta name="twitter:description" content="${escape(metadata.description)}" />`);
  if (isArabic) {
    html = html.replace('<html lang="en">', '<html lang="ar" dir="rtl">')
      .replace('property="og:locale" content="en_US"', 'property="og:locale" content="ar_SA"')
      .replace('property="og:locale:alternate" content="ar_SA"', 'property="og:locale:alternate" content="en_US"');
  }
  const guide = guideBySlug.get(page.path);
  if (guide) html = html.replace(/<meta property="og:type" content="[^"]*"\s*\/>/, () => `<meta property="og:type" content="article" />`);

  const pageNode = guide
    ? { "@type": "Article", headline: page.titleEn, alternativeHeadline: page.titleAr, description: page.descriptionEn, inLanguage: ["en", "ar"], dateModified: today, author: { "@id": organizationId }, publisher: { "@id": organizationId }, isPartOf: { "@id": websiteId }, ...(canonical ? { url: canonical, mainEntityOfPage: canonical, image: `${origin}/email-logo.png` } : {}) }
    : { "@type": "WebPage", name: page.titleEn, alternateName: page.titleAr, description: page.descriptionEn, inLanguage: ["en", "ar"], dateModified: today, isPartOf: { "@id": websiteId }, about: { "@id": organizationId }, ...(canonical ? { url: canonical } : {}) };
  const graph: unknown[] = profileLang
    ? aboutGraph(origin, profileLang, about.founder)
    : [organization, website, pageNode, breadcrumb(page.path, page.titleEn)];
  if (page.path === "/") graph.push(service);
  // FAQ content repeats on /resources; mark up only one instance.
  if (page.path === "/") graph.push(faqSchema(faqs));
  if (page.path === "/institutions") graph.push(faqSchema(institutionFaqs));
  html = html.replace("</head>", () => `${canonical ? `<link rel="canonical" href="${escape(canonical)}"/><meta property="og:url" content="${escape(canonical)}"/>` : ""}${alternates}<script data-page-schema type="application/ld+json">${json({ "@context": "https://schema.org", "@graph": graph })}</script></head>`);

  const sections = guide?.sections.map(section => `<section><h2>${escape(section.titleEn)}</h2>${section.bodyEn.map(body => `<p>${escape(body)}</p>`).join("")}<div dir="rtl" lang="ar"><h2>${escape(section.titleAr)}</h2>${section.bodyAr.map(body => `<p>${escape(body)}</p>`).join("")}</div></section>`).join("") || "";
  const extra = profileLang ? renderProfile(isArabic ? 1 : 0) : page.path === "/institutions" ? renderFaqs(institutionFaqs) : page.path === "/" ? howItWorks + guideLinks + faqHtml : page.path === "/resources" ? guideLinks + faqHtml : guide ? `<p><a href="/resources">More guides and templates</a> · <a href="/resources/guideline/irb-application-checklist">IRB application checklist</a></p>` : "";
  const action = page.path === "/institutions"
    ? "Enable JavaScript to register an institution. · فعّل جافاسكربت لتسجيل الجهة."
    : '<a href="/auth">Start a draft · Sign in / ابدأ مسودة · تسجيل الدخول</a>';
  const intro = profileLang
    ? `<a lang="${isArabic ? "en" : "ar"}" href="${isArabic ? ABOUT_PATHS.en : ABOUT_PATHS.ar}">${isArabic ? "English" : "العربية"}</a><h1>${escape(isArabic ? page.titleAr : page.titleEn)}</h1>`
    : `<h1>${escape(page.titleEn)}</h1><p>${escape(page.descriptionEn)}</p><div dir="rtl" lang="ar"><h2>${escape(page.titleAr)}</h2><p>${escape(page.descriptionAr)}</p></div>`;
  const content = `<main style="max-width:72rem;margin:auto;padding:2rem;font-family:system-ui;line-height:1.7"><nav aria-label="${isArabic ? "صفحات المنصة" : "Public pages"}">${renderNav(profileLang ?? "en")}</nav>${intro}${sections}${extra}<p>${action}</p></main>`;
  html = html.replace('<div id="root"></div>', () => `<div id="root">${content}</div>`);
  const directory = page.path === "/" ? output : path.join(output, page.path);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "index.html"), html);
}

const priority = (p: string) => (p === "/" ? "1.0" : p.startsWith("/resources/guideline/") ? "0.8" : p === "/resources" ? "0.9" : "0.6");
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${origin ? CANONICAL_PAGES.map(p => `<url><loc>${escape(origin + p.path)}</loc><lastmod>${today}</lastmod><priority>${priority(p.path)}</priority></url>`).join("") : ""}</urlset>\n`;
await writeFile(path.join(output, "sitemap.xml"), sitemap);

// One group for every crawler (including AI search/answer crawlers): public
// information is welcome; private workspace routes are not. Authentication,
// not robots.txt, protects data.
const disallow = ["/api/", "/uploads/", "/auth", "/admin", "/dashboard", "/apply/", "/apply-to/", "/institution$", "/application/", "/profile", "/review/", "/reviews", "/chat-apply", "/registry", "/statistics", "/verify/", "/workspace.html", "/mcp", "/.well-known/mcp.json"];
const robots = origin
  ? `# ${SITE_NAME} — public guides are open to search and AI answer engines.\nUser-agent: *\nAllow: /\n${disallow.map(p => `Disallow: ${p}`).join("\n")}\n\nSitemap: ${origin}/sitemap.xml\n`
  : "User-agent: *\nDisallow: /\n";
await writeFile(path.join(output, "robots.txt"), robots);

const pageLine = (p: (typeof PUBLIC_PAGES)[number]) => aboutLanguage(p.path) === "ar"
  ? `- [${p.titleAr}](${absolute(p.path)}): ${p.descriptionAr}`
  : `- [${p.titleEn}](${absolute(p.path)}): ${p.descriptionEn}`;
const llms = `# ${SITE_NAME}

> Independent platform for preparing research ethics (IRB) applications in Saudi Arabia. Researchers use a guided form or chat in Arabic or English. AI cannot authorize research. ${offer.scope.en}

## Research ethics review
- [About Us](${absolute(ABOUT_PATHS.en)}) describes the founder, mission, ethics references and goals for the digital research journey.
- [Digital IRB for institutions](${absolute("/institutions")}) lets an institution register its own ethics committee, which an administrator activates. Registration here does not register a committee with NCBE.
- The platform supports research ethics applications in Saudi Arabia. For multisite studies, confirm the applicable reviews and permissions at each site.
- The guides reference the Saudi Law of Ethics of Research on Living Creatures and its Implementing Regulations, the Personal Data Protection Law, the Declaration of Helsinki, ICH Good Clinical Practice and CIOMS. The platform does not claim government affiliation or accreditation by the National Committee of Bioethics (NCBE).
- [Verify the current status of an issued record](${absolute("/verify")}). Acceptance by another institution or country depends on its requirements.
- The authorized ethics committee decides whether to approve a study. Screening cannot guarantee a decision or a review deadline.

## Guides

${PUBLIC_PAGES.filter(p => p.path.startsWith("/resources/guideline/")).map(pageLine).join("\n")}

## Platform

${CANONICAL_PAGES.filter(p => !p.path.startsWith("/resources/guideline/")).map(pageLine).join("\n")}

## Optional

- [Researcher guides, common questions and policy links](${absolute("/llms-full.txt")})
`;
await writeFile(path.join(output, "llms.txt"), llms);

const full = [`# ${SITE_NAME} — public guides (full text)\n\nGenerated ${today}. English followed by Arabic for each section.\n`,
  "## Common questions\n", ...[...faqs, ...institutionFaqs].map(f => `### ${f.qEn}\n\n${f.aEn}\n\n### ${f.qAr}\n\n${f.aAr}\n`),
  ...GUIDELINE_DOCS.map(doc => {
    const source = absolute(`/resources/guideline/${doc.slug}`);
    // Keep one authoritative copy of the privacy notice and its processor disclosures.
    if (doc.slug === "privacy-policy") return `## ${doc.titleEn} · ${doc.titleAr}\n\n[Read the policy · اقرأ السياسة](${source})\n`;
    const sections = doc.sections.map(section =>
      `### ${section.titleEn}\n\n${section.bodyEn.map(p => `- ${p}`).join("\n")}\n\n### ${section.titleAr}\n\n${section.bodyAr.map(p => `- ${p}`).join("\n")}\n`
    ).join("\n");
    return `## ${doc.titleEn}\n\n[Source](${source})\n\n${doc.descEn}\n\n${sections}`;
  }),
].join("\n");
await writeFile(path.join(output, "llms-full.txt"), full);

console.log(`Generated ${PUBLIC_PAGES.length} public pages, sitemap, robots, llms.txt and llms-full.txt; canonical origin ${origin ? "configured" : "missing (noindex)"}.`);
