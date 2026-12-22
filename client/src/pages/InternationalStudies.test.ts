import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { PUBLIC_PATHS } from "@shared/publicPaths";
import Home from "./Home";
import About from "./About";
import Institutions from "./Institutions";
import Resources from "./Resources";

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("@/const", () => ({ getLoginUrl: () => "/auth" }));
vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/design/ResourceTemplateCard", () => ({ ResourceTemplateCard: () => null }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  support: { create: { useMutation: () => ({ isPending: false }) } },
  application: { myApplications: { useQuery: () => ({}) } },
} }));

afterEach(() => vi.unstubAllGlobals());

describe("public international study guidance", () => {
  it.each(["en", "ar"])("connects the public pages to site checks and safe next steps in %s", lang => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("localStorage", { getItem: () => lang });
    const render = (path: string, Page: typeof Home) => renderToStaticMarkup(
      createElement(Router, { ssrPath: path },
        createElement(LanguageProvider, { children: createElement(Page) }))
    );

    const home = render("/", Home);
    const institutions = render("/institutions", Institutions);
    for (const html of [home, institutions, render("/about", About)]) {
      expect(html).toContain('href="/resources#international"');
    }
    expect(home).toContain(lang === "ar" ? "مراجعة محلية مستقلة" : "separate local review");
    expect(institutions).toContain(lang === "ar" ? "داخل السعودية وخارجها" : "Saudi Arabia and abroad");

    const guide = render("/resources", Resources).match(/<section aria-labelledby="international".*?<\/section>/s)?.[0];
    expect(guide).toContain('id="international"');
    expect(guide).toContain(lang === "ar" ? "عبر الحدود" : "cross-border transfers");
    expect(guide).toContain(lang === "ar" ? "التصاريح المحلية" : "local permissions");
    for (const path of ["/resources/guideline/irb-application-checklist", "/resources/guideline/data-privacy", "/verify", "/institutions"]) {
      expect(PUBLIC_PATHS).toContain(path);
      expect(guide).toContain(`href="${path}"`);
    }
  });
});
