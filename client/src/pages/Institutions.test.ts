import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import { institutionMessages } from "@shared/institutions";
import { AppointmentSearch } from "@/components/Governance";
import { CommitteeChoice, matchCommittees } from "@/components/CommitteeChoice";
import { InstitutionCard } from "@/components/InstitutionsAdmin";
import { cleanCode, VerifyEmail } from "@/components/VerifyEmail";
import ApplyTo from "./ApplyTo";
import Institutions from "./Institutions";
import InstitutionWorkspace, { applicationLink } from "./InstitutionWorkspace";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), language: vi.fn(), queries: {} as Record<string, unknown>, mutations: {} as Record<string, unknown>,
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.language }));
vi.mock("@/const", () => ({ getLoginUrl: (next?: string) => `/auth?next=${encodeURIComponent(next ?? "")}` }));
vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/design/SiteFooter", () => ({ SiteFooter: () => null }));
vi.mock("@/components/StaffMfaNotice", () => ({ StaffMfaNotice: () => createElement("p", null, "second step") }));
vi.mock("@/lib/trpc", () => {
  const node = (path: string[]): unknown => new Proxy(() => undefined, {
    get: (_, key: string) => key === "useQuery" ? () => mocks.queries[path.join(".")] ?? { isLoading: true }
      : key === "useMutation" ? () => ({ isPending: false, isError: false, mutate: vi.fn(), reset: vi.fn(), ...(mocks.mutations[path.join(".")] as object) })
      : key === "useUtils" ? () => node([]) : node([...path, key]),
  });
  return { trpc: node([]) };
});

const options = [
  { id: 4, name: "King Fahad Hospital", nameAr: "مستشفى الملك فهد", committeeName: "KFH Research Ethics Committee" },
  { id: 9, name: "Eastern University", nameAr: null, committeeName: null },
];
const mine = { requests: [], seat: null, email: "lead@example.test", emailVerified: false };
const render = (element: React.ReactElement, path = "/institutions") => renderToStaticMarkup(createElement(Router, { ssrPath: path }, element));
const arabic = () => mocks.language.mockReturnValue({ lang: "ar", isRtl: true, t: (key: string) => key });

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.queries = { "institution.options": { data: options }, "account.verifyEmailStatus": { data: { email: "lead@example.test", verified: false } }, "institution.mine": { data: mine } };
  mocks.mutations = {};
  mocks.auth.mockReturnValue({ isAuthenticated: true, loading: false, user: { role: "user" } });
  mocks.language.mockReturnValue({ lang: "en", isRtl: false, t: (key: string) => key });
});
afterEach(() => vi.unstubAllGlobals());

describe("institution registration page", () => {
  it.each(["en", "ar"])("sends a signed-out visitor to sign in and back, in %s", lang => {
    if (lang === "ar") arabic();
    mocks.auth.mockReturnValue({ isAuthenticated: false, loading: false, user: null });
    const html = render(createElement(Institutions));
    expect(html).toContain('href="/auth?next=%2Finstitutions"');
    expect(html).not.toContain("<form");
  });
  it("shows a short form with only the useful fields required", () => {
    const html = render(createElement(Institutions));
    expect([...html.matchAll(/ name="(\w+)"/g)].map(match => match[1])).toEqual(["name", "kind", "city", "committeeName", "contactRole", "contactEmail", "nameAr", "contactPhone", "ncbeReference"]);
    const optional = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
    expect(optional).not.toContain("required");
    expect(html).toContain('value="lead@example.test"');
    expect(html).toContain("Verify your email");
    expect(html).not.toContain('type="checkbox"');
  });
  it("replaces the form while a request waits, and shows the reason after a refusal", () => {
    const request = { id: 1, name: "Example", nameAr: null, committeeName: null, note: null, status: "pending" };
    mocks.queries["institution.mine"] = { data: { ...mine, requests: [request] } };
    expect(render(createElement(Institutions))).toContain("Request received");
    expect(render(createElement(Institutions))).not.toContain('name="contactRole"');
    mocks.queries["institution.mine"] = { data: { ...mine, requests: [{ ...request, status: "rejected", note: "Use the hospital account." }] } };
    const again = render(createElement(Institutions));
    expect(again).toContain("Use the hospital account.");
    expect(again).toContain('name="contactRole"');
  });
  it("opens the workspace only for a senior member of an active institution, after the second step", () => {
    const seat = { institutionId: 4, name: "Example", nameAr: null, committeeName: null, status: "active", isSenior: true };
    mocks.queries["institution.mine"] = { data: { ...mine, seat } };
    expect(render(createElement(Institutions))).toContain('href="/institution"');
    mocks.auth.mockReturnValue({ isAuthenticated: true, loading: false, user: { role: "user", staffMfaRequired: true, authLevel: "aal1" } });
    expect(render(createElement(InstitutionWorkspace))).toContain("second step");
    for (const change of [{ status: "suspended" }, { isSenior: false }]) {
      mocks.queries["institution.mine"] = { data: { ...mine, seat: { ...seat, ...change } } };
      const html = render(createElement(InstitutionWorkspace));
      expect(html).toContain('href="/institutions"');
      expect(html).not.toContain("second step");
    }
    expect(applicationLink("https://irb.example.test", 4)).toBe("https://irb.example.test/apply-to/4");
  });
});

describe("the applicant's committee", () => {
  const choice = (value: number | null, disabled = false) => render(createElement(CommitteeChoice, { applicationId: 3, value, disabled }));
  it("names the main committee by default and the chosen institution in the reader's language", () => {
    expect(choice(null)).toContain("IRB Saudi Arabia main committee");
    expect(choice(4)).toContain("King Fahad Hospital");
    arabic();
    expect(choice(null)).toContain("اللجنة الرئيسة");
    expect(choice(4)).toContain("مستشفى الملك فهد");
    expect(choice(4, true)).not.toContain("<button");
  });
  it("stays out of the way when no institution is active, but offers the main committee when the chosen one closed", () => {
    mocks.queries["institution.options"] = { data: [] };
    expect(choice(null)).toBe("");
    const html = choice(4);
    expect(html).toContain(institutionMessages.committeeInactive.en);
    expect(html).toContain("Use the main committee");
  });
  it("finds an institution in either language and any word order", () => {
    const ids = (query: string) => matchCommittees(options, query).map(option => option.id);
    expect(ids("")).toEqual([4, 9]);
    expect(ids("hospital fahad")).toEqual([4]);
    expect(ids("الملك فهد")).toEqual([4]);
    expect(ids("KFH")).toEqual([4]);
    expect(ids("nowhere")).toEqual([]);
  });
  it("keeps the committee through sign-in on the shared link", () => {
    mocks.auth.mockReturnValue({ isAuthenticated: false, loading: false, user: null });
    vi.stubGlobal("location", { origin: "https://irb.example.test" });
    const page = (path: string) => renderToStaticMarkup(createElement(Router, { ssrPath: path }, createElement(RouteAt)));
    expect(page("/apply-to/4")).toContain('href="/auth?next=%2Fapply-to%2F4"');
    expect(page("/apply-to/4")).toContain("KFH Research Ethics Committee");
    expect(page("/apply-to/77")).toContain(institutionMessages.committeeInactive.en);
  });
});

describe("administrator panel", () => {
  const row = {
    id: 5, name: "Example Hospital", nameAr: null, kind: "healthcare", city: "Dammam", country: null, committeeName: "Example Committee", ncbeReference: null,
    contactRole: "Director", contactEmail: "lead@example.test", contactPhone: null, status: "pending", requestedByUserId: 1, decidedByUserId: null, decidedAt: null, decisionNote: null,
    createdAt: new Date(), updatedAt: new Date(), requester: { name: "Lead", email: "lead@example.test", closed: false, verified: true, onAnotherCommittee: false },
    duplicates: [], members: 0, seniors: 0, openApplications: 0,
  } as const;
  const card = (change: object = {}) => render(createElement(InstitutionCard, { row: { ...row, ...change } as never, refresh: () => undefined }));
  const activate = (html: string) => html.match(/<button[^>]*>Activate<\/button>/)?.[0] ?? "";
  it("activates in one tap when the request is clean", () => {
    expect(activate(card())).not.toContain('disabled=""');
    expect(card()).not.toContain("verification code");
  });
  it("explains what is missing and offers the code when the address is not verified", () => {
    const html = card({ requester: { ...row.requester, verified: false } });
    expect(activate(html)).toContain('disabled=""');
    expect(html).toContain("Send them a verification code");
    expect(activate(card({ requester: { ...row.requester, onAnotherCommittee: true } }))).toContain('disabled=""');
  });
  it("flags look-alike names and a different contact address", () => {
    const html = card({ contactEmail: "other@example.test", duplicates: [{ id: 2, name: "Example hospital", status: "active" }] });
    expect(html).toContain("Similar to #2");
    expect(html).toContain("The account email is different: lead@example.test");
  });
  it("offers only the steps that fit the status", () => {
    expect(card({ status: "active", seniors: 1 })).toContain("Suspend");
    expect(card({ status: "active", seniors: 1 })).not.toMatch(/Activate|Decline/);
    expect(card({ status: "suspended" })).toContain("Reactivate");
  });
});

describe("email check and appointment form", () => {
  it("accepts Arabic digits and pasted text, and disappears once verified", () => {
    expect(cleanCode("١٢٣ ٤٥٦")).toBe("123456");
    expect(cleanCode("Code: 987-654 now")).toBe("987654");
    expect(render(createElement(VerifyEmail))).toContain('autoComplete="one-time-code"');
    mocks.queries["account.verifyEmailStatus"] = { data: { email: "lead@example.test", verified: true } };
    expect(render(createElement(VerifyEmail))).toBe("");
  });
  it("asks an administrator for an email and a level only, and lets seniors add members only", () => {
    const admin = render(createElement(AppointmentSearch, { admin: true }));
    expect(admin.match(/<input/g)).toHaveLength(3);
    expect(admin).toContain('type="radio"');
    const senior = render(createElement(AppointmentSearch, {}));
    expect(senior.match(/<input/g)).toHaveLength(1);
    expect(senior).toContain('type="email"');
    expect(senior).not.toContain("search by name");
  });
});

function RouteAt() { return createElement(Route, { path: "/apply-to/:id", component: ApplyTo }); }
