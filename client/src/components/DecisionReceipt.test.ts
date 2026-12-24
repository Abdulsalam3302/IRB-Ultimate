import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisionPanel } from "./Governance";

const mocks = vi.hoisted(() => ({
  profile: vi.fn(), mutation: vi.fn(), lang: vi.fn(), success: vi.fn(), warning: vi.fn(),
  defaults: vi.fn(), status: vi.fn(), loading: vi.fn(), error: vi.fn(), refresh: vi.fn(), chair: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success, warning: mocks.warning, loading: mocks.loading, error: mocks.error } }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.lang }));
vi.mock("@/components/CommitteeWork", () => ({ useCommitteeRefresh: () => mocks.refresh, SeniorActionNotice: () => null }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: { application: { getById: { query: mocks.status } } } }),
  admin: { finalDecision: { useMutation: mocks.mutation }, signingDefaults: { useQuery: mocks.defaults } },
  governance: { profile: { useQuery: mocks.profile } },
  chair: { profile: { useQuery: mocks.chair } },
  work: { list: { useQuery: () => ({ data: { editor: true, entries: [{ id: 17, round: 1, claim: "open" }] } }) } },
} }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.mutation.mockReturnValue({});
  mocks.profile.mockReturnValue({ data: { level: "senior", appointed: true, appointmentKey: "seat-17", issuanceEnabled: true, chairWorkspace: false } });
  mocks.chair.mockReturnValue({});
  mocks.lang.mockReturnValue({ lang: "en" });
  mocks.defaults.mockReturnValue({ isFetchedAfterMount: true, data: {
    issuingInstitution: "Current institution", ncbeRegistrationReference: "Current registration",
    signatoryAuthorizationReference: "Current appointment",
  } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function receipt(level: string, irbNumber: string | null, certificatePending = false) {
  mocks.profile.mockReturnValue({ data: { level, appointed: true, issuanceEnabled: true } });
  mocks.lang.mockReturnValue({ lang: level === "senior" ? "ar" : "en" });
  renderToStaticMarkup(createElement(DecisionPanel, { app: {
    id: 17, submissionCount: 1, status: "under_review", irbCategory: "expedited",
    decisionRoute: "standard", approvalPlan: { mayExpedite: true },
  } }));
  mocks.mutation.mock.calls[0][0].onSuccess({ irbNumber, certificatePending });
  const [, options] = (certificatePending ? mocks.warning : mocks.success).mock.calls[0];
  return renderToStaticMarkup(options?.description);
}

describe("decision receipt", () => {
  it.each([false, true])("gives senior signers only the verification number link even when document pending = %s", pending => {
    const html = receipt("senior", "SYNTHETIC/1", pending);
    expect(html).toContain('href="/verify?n=SYNTHETIC%2F1"');
    expect(html).toContain("تحقق من الرقم");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("/api/export/");
  });
  it("keeps the private extract and number verification with administrators", () => {
    const html = receipt("admin", "SYNTHETIC-1");
    expect(html).toContain('href="/api/export/certificate/17"');
    expect(html).toContain('href="/verify?n=SYNTHETIC-1"');
  });
  it.each(["senior", "admin"])("offers no verification for a decision without a number for %s", level => {
    expect(receipt(level, null)).not.toContain("/verify");
  });
});

const panel = (direct = true) => renderToStaticMarkup(createElement(DecisionPanel, { app: {
  id: 17, submissionCount: 1, status: "under_review", irbCategory: "expedited",
  decisionRoute: "standard", ...(direct && { approvalPlan: { mayExpedite: true } }),
} }));
describe("decision defaults", () => {
  it.each([true, false])("fills only the current appointment and leaves sign-off blank, direct = %s", direct => {
    const html = panel(direct);
    expect(html).toContain("Current appointment");
    expect(html).toContain("Current institution");
    expect(html).toContain("Current registration");
    expect(html).not.toContain("checked=\"\"");
    if (!direct) expect(html).toContain('value="expedited" selected=""');
    expect(mocks.defaults).toHaveBeenCalledWith(undefined, expect.objectContaining({ enabled: true, gcTime: 0 }));
  });
  it("never renders another appointment's cached references while loading defaults", () => {
    mocks.defaults.mockReturnValue({ isFetchedAfterMount: false, data: { issuingInstitution: "Stale details" } });
    const html = panel();
    expect(html).toContain("Loading your signing details");
    expect(html).not.toMatch(/Stale details|<form/);
  });
  it("keeps chair autofill separate from the last committee decision", () => {
    mocks.profile.mockReturnValue({ data: { level: "admin", appointed: true, issuanceEnabled: true, chairWorkspace: true } });
    mocks.chair.mockReturnValue({ data: { revision: 1, active: true,
      record: { issuingInstitution: "Chair institution", committeeName: "Synthetic committee" } } });
    const html = panel();
    expect(html).toContain("Chair institution");
    expect(html).not.toContain("Current appointment");
    expect(mocks.defaults).toHaveBeenCalledWith(undefined, expect.objectContaining({ enabled: false }));
  });
});

describe("interrupted save", () => {
  const recorded = { id: 17, status: "approved", submissionCount: 1, decisionVerified: true, humanDecisionAt: new Date(), irbNumber: "SYN/17" };
  it("reconciles with an uncached read and does not replay the mutation", async () => {
    panel();
    const options = mocks.mutation.mock.calls[0][0];
    expect(options).toMatchObject({ retry: false, networkMode: "always" });
    mocks.status.mockResolvedValue(recorded);
    await options.onError({ message: "Connection lost" });
    expect(mocks.status).toHaveBeenCalledWith({ id: 17 });
    expect(mocks.refresh).toHaveBeenCalledWith(17);
    expect(mocks.warning.mock.calls[0][0]).toContain("Approval already recorded");
    expect(renderToStaticMarkup(mocks.warning.mock.calls[0][1].description)).toContain("/verify?n=SYN%2F17");
  });
  it.each([{ submissionCount: 2 }, { id: 18 }, { decisionVerified: false }, { humanDecisionAt: null }, { status: "pending_admin" }])(
    "never reports a previous, unverified or incomplete decision as recorded (%#)", async changes => {
      panel();
      mocks.status.mockResolvedValue({ ...recorded, ...changes });
      await mocks.mutation.mock.calls[0][0].onError({ data: { httpStatus: 504 } });
      expect(mocks.warning.mock.calls[0][0]).toContain("Check the current status");
      expect(renderToStaticMarkup(mocks.warning.mock.calls[0][1].description)).not.toContain("/verify");
    }
  );
  it("keeps the outcome unknown when the follow-up read fails", async () => {
    panel();
    mocks.status.mockRejectedValue(new Error("Offline"));
    await mocks.mutation.mock.calls[0][0].onError({ data: { code: "TIMEOUT" } });
    expect(mocks.warning.mock.calls[0][0]).toContain("not resent");
    expect(mocks.status).toHaveBeenCalledTimes(1);
  });
});
