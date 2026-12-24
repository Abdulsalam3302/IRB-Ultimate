import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import ApplicationDetail from "./ApplicationDetail";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), application: vi.fn(), profile: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: () => ({ lang: "en" }) }));
vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/RelatedLiterature", () => ({ default: () => null }));
vi.mock("@/components/StudyLifecycle", () => ({ StudyLifecycle: () => null }));
vi.mock("@/components/Governance", () => ({ ApplicantAppeal: () => null, DecisionPanel: () => null }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    application: { getById: { useQuery: mocks.application } },
    review: { getByApplication: { useQuery: () => ({}) } },
    governance: { profile: { useQuery: mocks.profile } },
  },
}));

const date = new Date("2025-01-01T15:30:30Z");
function render(role: "admin" | "senior" | "applicant", overrides = {}, error = false) {
  mocks.auth.mockReturnValue({
    isAuthenticated: true,
    user: { id: role === "applicant" ? 5 : 9, role: role === "admin" ? "admin" : "user" },
  });
  mocks.profile.mockReturnValue({ data: { level: role, appointed: false } });
  mocks.application.mockReturnValue({
    error: error ? new Error("Access ended") : null,
    data: {
      id: 42, applicantId: 5, status: "approved", submissionCount: 1,
      createdAt: date, submittedAt: date, approvedAt: date,
      decisionVerified: true, humanDecisionAt: date, irbNumber: "synthetic-123",
      ...overrides,
    },
  });
  return renderToStaticMarkup(
    createElement(Router, { ssrPath: "/application/42" }, createElement(ApplicationDetail))
  );
}

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("application verification and private extract", () => {
  it.each(["admin", "senior", "applicant"] as const)(
    "offers public verification without expanding private download access for %s",
    role => {
      for (const decision of [{}, { status: "retracted", retractedAt: date }]) {
        const html = render(role, decision);
        expect(html).toContain('href="/verify?n=SYNTHETIC-123"');
        expect(html.includes("Download Certificate (PDF)")).toBe(role !== "senior");
      }
    }
  );

  it.each([{ decisionVerified: false }, { humanDecisionAt: null }, { status: "rejected" }, { irbNumber: "invalid/number" }])(
    "omits stale numbers on an unverified decision or a rejection (case %#)",
    overrides => expect(render("applicant", overrides)).not.toMatch(/synthetic-123|invalid\/number|\/verify\?n=/i)
  );

  it("hides the cached approval on a failed refetch", () => {
    expect(render("senior", {}, true)).not.toMatch(/synthetic-123|\/verify\?n=/i);
  });
});
