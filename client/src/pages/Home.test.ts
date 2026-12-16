import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { LanguageProvider } from "@/contexts/LanguageContext";
import Home from "./Home";

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("@/const", () => ({ getLoginUrl: () => "/auth" }));

function renderHome(language: "ar" | "en") {
  // Vitest compiles the UI with the classic JSX runtime.
  vi.stubGlobal("React", React);
  vi.stubGlobal("localStorage", { getItem: (name: string) => name === "irb-lang" ? language : null });
  return renderToStaticMarkup(
    createElement(Router, { ssrPath: "/" },
      createElement(LanguageProvider, { children: createElement(Home) }))
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("public IRB homepage", () => {
  it("preserves the four service labels and limits the 24-hour target to initial checks", () => {
    const html = renderHome("en");
    const highlights = html.match(/data-testid="service-highlights"[^>]*>(.*?)<\/section>/s)?.[1];
    expect(highlights?.match(/<dt\b/g)).toHaveLength(4);
    expect(highlights?.match(/<dd\b/g)).toHaveLength(4);
    for (const label of [
      "24-hour target", "Initial checks for complete applications",
      "AI-Powered", "Preparation assistance",
      "Human review", "Accountable decisions",
      "100% Digital", "Paperless Process",
    ]) expect(highlights).toContain(`>${label}<`);
    expect(html).toMatch(/consent to automatic AI screening.*initial checks within 24 hours.*authorized committee makes the ethics decision/);
    expect(html).not.toMatch(/instant feedback|guided, fast|MiniMax|WhatsApp|2027|AI Swarm Review/i);
  });

  it("explains the screening target and committee authority to Arabic-speaking applicants", () => {
    const html = renderHome("ar");
    expect(html).toContain(">مراجعة بشرية<");
    expect(html).toMatch(/فحصها تلقائيًا بالذكاء الاصطناعي.*الفحص الأولي للطلبات المكتملة خلال 24 ساعة.*اللجنة المخوّلة القرار الأخلاقي/);
    expect(html).not.toMatch(/موافقة.*سريعة ورقمية|MiniMax|واتساب|2027|AI Swarm Review/i);
  });
});
