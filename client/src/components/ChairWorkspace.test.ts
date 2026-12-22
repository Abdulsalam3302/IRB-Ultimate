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
    chair: {
      profile: { useQuery: mocks.profile },
      record: { useMutation: mocks.mutation },
      remove: { useMutation: mocks.mutation },
    },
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
const empty = { active: false, record: null, revision: 0, profileId: null, profiles: [] };
const current = {
  active: true, record, revision: 2, profileId: 1,
  profiles: [{ id: 1, revision: 2, record }],
};
const alternate = {
  id: 2, revision: 3,
  record: {
    ...record, committeeName: "Other committee", validUntil: null,
    ncbeRegistrationReference: "OTHER-REG", signatoryAuthorizationReference: "OTHER-SIGN",
  },
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.owner.mockReturnValue({ user: { role: "admin", isOwner: true } });
  mocks.lang.mockReturnValue({ lang: "en" });
  mocks.mutation.mockReturnValue({});
  mocks.profile.mockReturnValue({ data: empty });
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
    mocks.profile.mockReturnValue({ data: current });
    const html = render();
    expect(html).toContain("رئيس اللجنة والمفوّض بالتوقيع");
    expect(html).toContain("تحديث سجل الرئاسة");
    expect(html).toContain("تبقى المراجع خاصة");
    expect(html).toContain("إضافة سجل");
    expect(html).toContain("إزالة");
    expect(html).not.toContain('open=""');
    for (const value of Object.values(record)) expect(html).toContain(`value="${value}"`);
    expect(html).not.toContain("checked=");
    expect(html).toMatch(/<button[^>]+disabled=""/);
  });

  it("offers per-record editing and removal but only preloads the active signing details", () => {
    mocks.profile.mockReturnValue({ data: {
      ...current, revision: 4,
      profiles: [alternate, { id: 1, revision: 4, record }],
    } });
    const html = render();
    expect(html).toContain("Add record");
    expect(html).toContain("Only one record can be active");
    expect(html).toContain("Other committee");
    expect(html).toContain("No expiry");
    expect(html).toContain("Use / edit");
    expect(html.match(/data-chair="edit"/g)).toHaveLength(2);
    expect(html.match(/data-chair="remove"/g)).toHaveLength(2);
    expect(html).not.toContain('data-chair="confirm-remove"');
    expect(html).toContain('value="SYNTHETIC-SIGN"');
    expect(html).not.toContain("OTHER-SIGN");
    expect(html).not.toContain("OTHER-REG");
    expect(html).not.toContain("checked=");
  });

  it("leaves signing inactive and the form blank after removing the current record", () => {
    mocks.profile.mockReturnValue({ data: { ...empty, revision: 4, profiles: [alternate] } });
    const html = render();
    expect(html).toContain("Signing inactive");
    expect(html).toContain("Other committee");
    expect(html).toContain("Use / edit");
    expect(html).not.toContain("OTHER-SIGN");
    expect(html.match(/<input[^>]*value=""/g)).toHaveLength(7);
    expect(html).not.toContain("checked=");
  });

  it("distinguishes inactive appointments and hides stale references on query error", () => {
    mocks.profile.mockReturnValue({ data: { ...current, active: false } });
    expect(render()).toContain("Inactive");
    mocks.profile.mockReturnValue({ isError: true, data: current });
    const html = render();
    expect(html).toContain("Could not confirm signing authority");
    expect(html).not.toContain("SYNTHETIC");
    expect(html).not.toContain("<form");
  });
});
