import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import QuickReview from "../pages/QuickReview";
import ReviewDashboard from "../pages/ReviewDashboard";
import { applicantState, promiseText } from "./ApplicantStatus";
import { applicationFiles } from "./ApplicationFiles";
import { currentEntries } from "./DecisionLog";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), lang: vi.fn(), card: vi.fn(), queue: vi.fn(), profile: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.lang }));
vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/NotificationCenter", () => ({ NotificationCenter: () => null }));
vi.mock("@/components/StaffMfaNotice", () => ({ StaffMfaNotice: () => "Verification needed" }));
vi.mock("@/components/ChairWorkspace", () => ({ ChairWorkspace: () => "Signing records" }));
vi.mock("@/components/CertificateRegister", () => ({ CertificateRegister: () => "Certificates" }));
vi.mock("@/components/Governance", () => ({ AppealQueue: () => null, AppointmentSearch: () => null }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({}),
  decide: { card: { useQuery: mocks.card }, queue: { useQuery: mocks.queue }, act: { useMutation: () => ({}) }, requestChanges: { useMutation: () => ({}) } },
  application: { getById: { useQuery: () => ({}) } },
  governance: { profile: { useQuery: mocks.profile } },
  review: { myAllReviews: { useQuery: () => ({}) } },
  work: { list: { useQuery: () => ({}) }, act: { useMutation: () => ({}) } },
} }));

const title = "Private synthetic study";
const card = {
  open: true, id: 42, round: 2, revision: "a".repeat(64), intact: true, level: "administrator", accountName: "Research Office",
  submittedAt: new Date(Date.now() - 20 * 60_000), committee: "Main committee", category: "exempt", classified: true, categoryReason: "Anonymous survey.",
  route: "standard", oneTap: true, attention: [], concerns: [], votes: { approved: 0, rejected: 0, needed: 2, mine: null },
  study: { title, type: "survey_questionnaire", investigator: "Dr Example", institution: "Example University", objectives: "Aim", methodology: "Method",
    population: "Adults", sample: "100", consent: "", risk: "Low <risk>", privacy: "None" },
};
const entry = { id: 42, round: 2, title, type: null, category: "exempt", classified: true, committee: "Main committee", institutionId: null,
  submittedAt: card.submittedAt, oneTap: true, route: "standard", revision: card.revision, votes: card.votes, invited: 0 };
const review = (over = {}, query = {}) => {
  mocks.card.mockReturnValue({ data: { ...card, ...over }, ...query });
  return renderToStaticMarkup(createElement(Router, { ssrPath: "/review/42" }, createElement(QuickReview)));
};
vi.mock("wouter", async original => ({ ...await original<typeof import("wouter")>(), useParams: () => ({ id: "42" }) }));
const list = () => renderToStaticMarkup(createElement(Router, { ssrPath: "/reviews" }, createElement(ReviewDashboard)));
const button = (html: string, name: string) => html.includes(`data-decide="${name}"`);

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.lang.mockReturnValue({ lang: "en" });
  mocks.auth.mockReturnValue({ isAuthenticated: true, user: { id: 9, name: "Research Office", role: "admin", isOwner: false } });
  mocks.profile.mockReturnValue({ data: { appointed: true, level: "admin" } });
  mocks.queue.mockReturnValue({ data: { level: "administrator", entries: [entry] } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("the review screen", () => {
  it.each(["en", "ar"])("shows the study, the AI result and the three choices, with nothing to tick, in %s", lang => {
    mocks.lang.mockReturnValue({ lang });
    const html = review();
    for (const text of [title, "Example University", "Main committee", "Anonymous survey.", "Low &lt;risk&gt;", 'data-ai-result="clear"', 'href="/application/42#files"'])
      expect(html).toContain(text);
    expect(["approve", "reject", "changes"].every(name => button(html, name))).toBe(true);
    expect(html).not.toMatch(/type="checkbox"|<select|role="dialog"/);
  });
  it("gives an ordinary member a recommendation and no way to send a study back", () => {
    const html = review({ level: "member" });
    expect(html).toContain("Recommend approval");
    expect(html).toContain("1 of 2");
    expect(button(html, "changes")).toBe(false);
    // The full file is offered only once the server lets this member open it.
    expect(html).not.toContain('href="/application/42');
  });
  it("lists every note above the button", () => {
    const html = review({ route: "attention", concerns: [{ pass: "standards", domain: "privacy", signal: "red_flag", finding: "Names <kept>", action: "Remove" }] });
    expect(html.indexOf("Names &lt;kept&gt;")).toBeLessThan(html.indexOf("Approve with 1 open AI note"));
  });
  it.each([
    [{ votes: { ...card.votes, mine: "approved" } }, "You recommended approval"],
    [{ intact: false }, "could not be verified"],
  ])("offers no approval after a vote or on an unverified copy (case %#)", (over, text) => {
    const html = review(over);
    expect(html).toContain(text);
    expect(button(html, "approve") || button(html, "reject")).toBe(false);
  });
  it("says kindly that a colleague decided, and offers the next one without the old study", () => {
    mocks.queue.mockReturnValue({ data: { level: "administrator", entries: [entry, { ...entry, id: 43, title: "Next study" }] } });
    mocks.card.mockReturnValue({ data: { open: false, id: 42 } });
    const html = renderToStaticMarkup(createElement(Router, { ssrPath: "/review/42" }, createElement(QuickReview)));
    expect(html).toContain("already taken care of");
    expect(html).toContain('href="/review/43"');
    expect(html).not.toContain(title);
  });
  it("drops the cached study when access ends", () => {
    mocks.queue.mockReturnValue({ data: { level: "senior", entries: [] } });
    expect(review({}, { isError: true, error: { message: "x", data: { code: "FORBIDDEN", httpStatus: 403 } } })).not.toContain(title);
  });
  it("asks for sign-in and staff verification before loading anything", () => {
    mocks.auth.mockReturnValue({ isAuthenticated: false, user: null });
    expect(review()).toContain("Sign in to review this study.");
    mocks.auth.mockReturnValue({ isAuthenticated: true, user: { id: 9, role: "admin", staffMfaRequired: true, authLevel: "aal1" } });
    expect(review()).toContain("Verification needed");
    expect(mocks.card).not.toHaveBeenCalled();
    expect(mocks.queue).not.toHaveBeenCalled();
  });
});

describe("the waiting list", () => {
  it("approves one-tap studies in place and only opens the rest", () => {
    expect(button(list(), "approve")).toBe(true);
    mocks.queue.mockReturnValue({ data: { level: "administrator", entries: [{ ...entry, oneTap: false, route: "attention", category: "full_board" }] } });
    const html = list();
    expect(button(html, "approve")).toBe(false);
    expect(html).toContain('href="/review/42"');
  });
  it("never asks for signing setup before deciding, and keeps those records with the owner", () => {
    mocks.profile.mockReturnValue({ data: { appointed: false, level: "admin", chairWorkspace: true, issuanceEnabled: true } });
    expect(button(list(), "approve")).toBe(true);
    expect(list()).not.toMatch(/Signing records|Certificates/);
  });
  it("keeps every queue closed to an applicant and to unverified staff", () => {
    mocks.auth.mockReturnValue({ isAuthenticated: true, user: { id: 5, role: "user" } });
    mocks.profile.mockReturnValue({ data: { appointed: false, level: "user" } });
    expect(list()).toContain("An active committee appointment is required.");
    mocks.auth.mockReturnValue({ isAuthenticated: true, user: { id: 5, role: "admin", staffMfaRequired: true, authLevel: "aal1" } });
    expect(list()).toBe("Verification needed");
    expect(mocks.queue).not.toHaveBeenCalled();
  });
  it("hides hold and archive from ordinary members", () => {
    expect(list()).toContain("data-more");
    mocks.auth.mockReturnValue({ isAuthenticated: true, user: { id: 5, role: "user" } });
    mocks.profile.mockReturnValue({ data: { appointed: true, level: "committee" } });
    mocks.queue.mockReturnValue({ data: { level: "member", entries: [entry] } });
    expect(list()).not.toContain("data-more");
    expect(list()).toContain("Recommend approval · 1 of 2");
  });
});

describe("the decisions log", () => {
  it("acts only on the newest status of each study", () => {
    const entries = [[9, 1, "record_corrected"], [8, 2, "admin_retracted"], [7, 1, "admin_approved"], [6, 2, "admin_approved"], [5, 1, "admin_rejected"]]
      .map(([id, applicationId, action]) => ({ id, applicationId, action })) as Parameters<typeof currentEntries>[0];
    expect([...currentEntries(entries)].sort()).toEqual([7, 8]);
  });
});

describe("what an applicant sees", () => {
  const date = new Date();
  it("never presents an unverified decision as approval", () => {
    expect(applicantState({ status: "approved", submittedAt: date, humanDecisionAt: date, decisionVerified: false })).toBeNull();
    expect(applicantState({ status: "approved", submittedAt: date, humanDecisionAt: date, decisionVerified: true })).toBe("approved");
    expect(applicantState({ status: "submitted", submittedAt: null, humanDecisionAt: null })).toBeNull();
  });
  it("keeps the 24-hour promise honest once it is missed", () => {
    const now = Date.now();
    expect(promiseText(new Date(now - 23 * 3_600_000), false, now)).toContain("within 24 hours");
    expect(promiseText(new Date(now - 24 * 3_600_000), false, now)).toContain("We are sorry");
  });
  it("links only private uploads and https files", () => {
    const files = applicationFiles({ questionnaireFileUrl: "/uploads/1/a.pdf", nbceCertificateUrl: "/api/auth/logout", additionalDocumentsUrl: "http://plain.example",
      rejectionFileUrl: "/uploads/../api/auth/logout",
      supplementaryFilesJson: JSON.stringify([{ name: "Sheet", url: "https://files.example/x.pdf" }, { name: "Bad", url: "javascript:alert(1)" }, { url: "//evil.example" }, null]) }, false);
    expect(files).toEqual([{ name: "Questionnaire", url: "/uploads/1/a.pdf" }, { name: "Sheet", url: "https://files.example/x.pdf" }]);
  });
});
