import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChairWorkspace } from "./ChairWorkspace";

const mocks = vi.hoisted(() => ({
  profile: vi.fn(),
  owner: vi.fn(),
  lang: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.owner }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.lang }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    chair: { profile: { useQuery: mocks.profile }, record: { useMutation: mocks.mutation } },
  },
}));

const render = () => renderToStaticMarkup(createElement(ChairWorkspace));
const record = {
  issuingInstitution: "Example Institution",
  committeeName: "Sample Committee",
  ncbeRegistrationReference: "SYNTHETIC-REG",
  signatoryAuthorizationReference: "SYNTHETIC-SIGN",
  qualificationReference: "SYNTHETIC-QUALIFICATION",
  validFrom: "2026-01-01",
  validUntil: "2026-12-31",
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.owner.mockReturnValue({ user: { role: "admin", isOwner: true } });
  mocks.lang.mockReturnValue({ lang: "en" });
  mocks.mutation.mockReturnValue({});
  mocks.profile.mockReturnValue({ data: { active: false, record: null, revision: 0 } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("private chair workspace", () => {
  it.each([
    { role: "admin", isOwner: false },
    { role: "user", isOwner: true },
    null,
  ])("never requests private records for an unauthorized account", user => {
    mocks.owner.mockReturnValue({ user });
    expect(render()).toBe("");
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("starts with an open blank form and uses the Saudi day on both inclusive date limits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T21:01:00Z"));
    const html = render();
    expect(html).toContain('id="chair-workspace" open=""');
    expect(html).toContain("References needed");
    expect(html).toContain("signed minutes");
    expect(html).toContain("eligible expedited cases");
    expect(html).toContain('max="2027-01-01"');
    expect(html).toContain('min="2027-01-01"');
    expect(html.match(/<input[^>]*value=""/g)).toHaveLength(7);
    expect(html).toMatch(/<input type="checkbox" required=""/);
    expect(html).not.toContain("checked=");
    expect(html).toMatch(/<button[^>]+disabled=""/);
    expect(mocks.profile).toHaveBeenCalledWith(undefined, expect.objectContaining({ gcTime: 0 }));
    expect(mocks.mutation).toHaveBeenCalledWith(expect.objectContaining({ gcTime: 0, retry: false }));
  });

  it("prefills the saved Arabic update form but always requires fresh confirmation", () => {
    mocks.lang.mockReturnValue({ lang: "ar" });
    mocks.profile.mockReturnValue({ data: { active: true, record, revision: 2 } });
    const html = render();
    expect(html).toContain("رئيس اللجنة والمفوّض بالتوقيع");
    expect(html).toContain("تحديث سجل الرئاسة");
    expect(html).toContain("تبقى المراجع خاصة");
    expect(html).not.toContain('open=""');
    for (const value of Object.values(record)) expect(html).toContain(`value="${value}"`);
    expect(html).not.toContain("checked=");
    expect(html).toMatch(/<button[^>]+disabled=""/);
  });

  it("distinguishes inactive appointments and hides stale references on query error", () => {
    mocks.profile.mockReturnValue({ data: { active: false, record, revision: 1 } });
    expect(render()).toContain("Inactive");
    mocks.profile.mockReturnValue({ isError: true, data: { active: true, record, revision: 1 } });
    const html = render();
    expect(html).toContain("Could not confirm signing authority");
    expect(html).not.toContain("SYNTHETIC");
    expect(html).not.toContain("<form");
  });
});
