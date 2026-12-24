import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisionPanel } from "./Governance";

const mocks = vi.hoisted(() => ({
  profile: vi.fn(), mutation: vi.fn(), lang: vi.fn(), success: vi.fn(), warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success, warning: mocks.warning } }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.lang }));
vi.mock("@/components/CommitteeWork", () => ({ useCommitteeRefresh: () => vi.fn(), SeniorActionNotice: () => null }));
vi.mock("@/components/DirectApproval", () => ({ DirectApproval: () => null }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({}),
  admin: { finalDecision: { useMutation: mocks.mutation } },
  governance: { profile: { useQuery: mocks.profile } },
  chair: { profile: { useQuery: () => ({}) } },
  work: { list: { useQuery: () => ({ data: { editor: true, entries: [{ id: 17, round: 1, claim: "open" }] } }) } },
} }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.mutation.mockReturnValue({});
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
