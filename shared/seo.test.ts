import { describe, expect, it } from "vitest";
import { ABOUT_ALTERNATES, CANONICAL_PAGES, getPageMetadata, getPublicSiteOrigin, PUBLIC_PATHS, PUBLIC_PAGES, aboutGraph } from "./seo";
import { about } from "./about";

describe("public discovery contract", () => {
  it("has unique routes and protects all private and verification-record paths", () => {
    expect(new Set(PUBLIC_PATHS).size).toBe(PUBLIC_PATHS.length);
    expect(PUBLIC_PATHS).toEqual(PUBLIC_PAGES.map(page => page.path));
    for (const path of ["/dashboard", "/auth", "/admin", "/profile", "/application/123", "/verify/IRB-SA-2026-00001", "/registry", "/unknown"]) expect(getPageMetadata(path).robots).toContain("noindex");
    expect(getPageMetadata("/about").indexable).toBe(true);
    expect(getPageMetadata("/statistics").indexable).toBe(false);
    expect(getPageMetadata("/resources").indexable).toBe(true);
    expect(getPageMetadata("/verify").indexable).toBe(true);
    expect(getPageMetadata("/", "ar").title).toContain("السعودية");
  });
  it("accepts only configured HTTPS origins for canonical and sitemap generation", () => {
    expect(getPublicSiteOrigin("https://irb.example/")).toBe("https://irb.example");
    for (const value of [undefined, "", "javascript:alert(1)", "http://irb.example", "https://user:secret@irb.example", "https://irb.example/other", "https://irb.example?token=secret", "https://localhost"]) expect(getPublicSiteOrigin(value)).toBeNull();
  });

  it("keeps /about language-aware and indexes just one URL per language", () => {
    expect(ABOUT_ALTERNATES).toEqual({ en: "/about-us", ar: "/ar/about-us", "x-default": "/about-us" });
    const paths = CANONICAL_PAGES.map(page => page.path);
    expect(paths).not.toContain("/about");
    for (const lang of ["en", "ar"] as const) {
      const canonical = ABOUT_ALTERNATES[lang];
      const metadata = getPageMetadata("/about?ref=nav", lang);
      expect(paths).toContain(canonical);
      expect(metadata).toMatchObject({ path: canonical, indexable: true });
      expect(metadata.title).toContain(lang === "ar" ? "من نحن" : "About Us");
      expect(getPageMetadata(`${canonical}#founder`, lang === "ar" ? "en" : "ar")).toEqual(metadata);
      const graph = aboutGraph("https://irb.example", lang, about.founder);
      expect(graph).toContainEqual(expect.objectContaining({
        "@type": "Organization",
        founder: expect.objectContaining({
          "@type": "Person", name: "Dr. Abdulsalam Mohammed Aleid",
          image: { "@type": "ImageObject", url: "https://irb.example/abdulsalam-aleid.jpg", width: 768, height: 612 },
        }),
      }));
      expect(graph).toContainEqual(expect.objectContaining({
        "@type": "AboutPage", url: `https://irb.example${canonical}`, inLanguage: lang,
      }));
      expect(aboutGraph(null, lang, about.founder)[0]).not.toHaveProperty("founder.image");
    }
    expect(getPageMetadata("/ar/about-us/private").indexable).toBe(false);
  });
});

import { GUIDELINE_DOCS } from "./guidelineDocs";
import { GUIDELINE_METADATA } from "./guidelineMetadata";
it("keeps lightweight discovery metadata synchronized with lazy guideline content", () => {
  expect(GUIDELINE_METADATA).toEqual(GUIDELINE_DOCS.map(({ sections: _sections, ...metadata }) => metadata));
});
