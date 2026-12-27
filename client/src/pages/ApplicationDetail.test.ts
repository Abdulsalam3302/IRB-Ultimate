import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import ApplicationDetail from "./ApplicationDetail";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), application: vi.fn(), profile: vi.fn(), card: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: () => ({ lang: "en" }) }));
vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/RelatedLiterature", () => ({ default: () => null }));
vi.mock("@/components/StudyLifecycle", () => ({ StudyLifecycle: () => null }));
vi.mock("@/components/Governance", () => ({ ApplicantAppeal: () => null }));
vi.mock("@/components/RecordActions", () => ({ WithdrawAction: () => "[withdraw]", ReopenAction: () => "[reopen]", CorrectAction: () => "[correct]" }));
vi.mock("@/components/DecisionBar", () => ({ DecisionBar: ({ card }: { card: { id: number } }) => `[decide ${card.id}]` }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    application: { getById: { useQuery: mocks.application } },
    decide: { card: { useQuery: mocks.card }, queue: { useQuery: () => ({}) } },
    review: { getByApplication: { useQuery: () => ({}) } },
    governance: { profile: { useQuery: mocks.profile } },
  },
}));

const date = new Date("2025-01-01T15:30:30Z");
const card = { open: true, id: 42, round: 1, revision: "a".repeat(64), route: "standard", attention: [], concerns: [] };
function render(role: "admin" | "senior" | "applicant", overrides = {}, error = false) {
  mocks.auth.mockReturnValue({
    isAuthenticated: true,
    user: { id: role === "applicant" ? 5 : 9, role: role === "admin" ? "admin" : "user" },
  });
  mocks.profile.mockReturnValue({ data: { level: role, appointed: false } });
  mocks.card.mockReturnValue({ data: card });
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
        expect(html.includes("/api/export/certificate/42") || html.includes("Download Certificate (PDF)")).toBe(role !== "senior");
      }
    }
  );

  it.each([{ decisionVerified: false }, { humanDecisionAt: null }, { status: "rejected" }, { irbNumber: "invalid/number" }])(
    "omits stale numbers on an unverified decision or a rejection (case %#)",
    overrides => expect(render("applicant", overrides)).not.toMatch(/synthetic-123|invalid\/number|\/verify\?n=/i)
  );

  it("offers record actions by role: withdraw to senior staff, corrections to administrators, nothing to the applicant", () => {
    expect(render("admin")).toMatch(/\[withdraw\].*\[correct\]/);
    expect(render("senior")).toContain("[withdraw]");
    expect(render("senior")).not.toContain("[correct]");
    expect(render("applicant")).not.toMatch(/\[withdraw\]|\[correct\]|\[reopen\]/);
    expect(render("admin", { status: "rejected" })).toContain("[reopen]");
    expect(render("admin", { status: "rejected", decisionVerified: false })).not.toContain("[reopen]");
  });
  it("puts the shared decision bar on open studies for staff only", () => {
    const open = { status: "under_review", humanDecisionAt: null, decisionVerified: false, irbNumber: null, approvedAt: null };
    expect(render("senior", open)).toContain("[decide 42]");
    expect(render("applicant", open)).not.toContain("[decide 42]");
    expect(render("applicant", open)).toContain("We have your study");
    expect(mocks.card.mock.lastCall?.[1]).toMatchObject({ enabled: false });
    expect(render("senior", open, true)).not.toContain("[decide 42]");
    expect(render("senior")).not.toContain("[decide 42]");
  });

  it("hides the cached approval on a failed refetch", () => {
    expect(render("senior", {}, true)).not.toMatch(/synthetic-123|\/verify\?n=/i);
  });
});
