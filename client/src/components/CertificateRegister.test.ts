import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CertificateRegister } from "./CertificateRegister";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  auth: vi.fn(),
  language: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.language }));
vi.mock("@/lib/trpc", () => ({
  trpc: { certificateRegister: { list: { useQuery: mocks.list } } },
}));

const render = () => renderToStaticMarkup(createElement(CertificateRegister));
const issued = {
  id: 43,
  number: "IRB-TEST-100",
  status: "approved",
  approvedAt: new Date("2026-05-10T23:50:00Z"),
  retractedAt: null,
};
const withdrawn = {
  ...issued,
  id: 44,
  number: "IRB-TEST-101",
  status: "retracted",
  retractedAt: new Date("2026-05-16"),
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.auth.mockReturnValue({ user: { role: "admin", isOwner: true } });
  mocks.language.mockReturnValue({ lang: "en" });
  mocks.list.mockReturnValue({
    data: { entries: [issued, withdrawn], next: null },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("certificate register", () => {
  it.each([
    null,
    { role: "admin", isOwner: false },
    { role: "reviewer", isOwner: true },
  ])("does not load or render certificates for non-owners", user => {
    mocks.auth.mockReturnValue({ user });
    expect(render()).toBe("");
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("uses only IRB numbers in verification links and authenticated routes for private extracts", () => {
    const html = render();
    expect(html).toContain("10 May 2026");
    expect(html).toContain("Retracted · Inactive");
    expect(html).toContain("Withdrawal notice");
    for (const entry of [issued, withdrawn]) {
      expect(html).toContain(`href="/verify?n=${entry.number}"`);
      expect(html).toContain(`aria-label="Copy number ${entry.number}"`);
      expect(html).toContain(`href="/api/export/certificate/${entry.id}"`);
    }
    expect(mocks.list).toHaveBeenCalledWith({}, { gcTime: 0, retry: false });
  });
  it("labels withdrawals and paging controls in Arabic", () => {
    mocks.language.mockReturnValue({ lang: "ar" });
    mocks.list.mockReturnValue({
      data: {
        entries: [withdrawn],
        next: { id: 44, approvedAt: issued.approvedAt },
      },
    });
    const html = render();
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("مسحوبة · غير سارية");
    expect(html).toContain("إشعار السحب");
    expect(html).toContain("أقدم");
  });
  it("distinguishes an empty register from failure and suppresses stale data", () => {
    mocks.list.mockReturnValue({ data: { entries: [], next: null } });
    expect(render()).toContain("No certificates issued yet");
    mocks.list.mockReturnValue({
      isError: true,
      data: { entries: [issued], next: null },
    });
    const html = render();
    expect(html).toContain("Try again");
    expect(html).not.toContain(issued.number);
  });
});
