import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { ChairDecision, ChairDecisionDialog } from "./ChairDecision";
import { CommitteeWork } from "./CommitteeWork";

const mocks = vi.hoisted(() => ({
  profile: vi.fn(), application: vi.fn(), queue: vi.fn(), lang: vi.fn(), panel: vi.fn(),
}));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.lang }));
vi.mock("@/components/Governance", () => ({ DecisionPanel: mocks.panel }));
vi.mock("@tanstack/react-query", () => ({ useIsMutating: () => 0 }));
vi.mock("@trpc/react-query", () => ({ getMutationKey: () => [] }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({}),
  admin: { finalDecision: {} },
  work: { list: { useQuery: mocks.queue }, act: { useMutation: () => ({}) } },
  governance: { profile: { useQuery: mocks.profile } },
  application: { getById: { useQuery: mocks.application } },
} }));
// Render the modal content without a browser portal for the stale-data tests.
vi.mock("@/components/ui/dialog", async original => ({
  ...await original<typeof import("@/components/ui/dialog")>(),
  DialogContent: ({ children }: React.PropsWithChildren) => children,
  DialogTitle: "h2", DialogDescription: "p",
}));

const role = { level: "admin", chairWorkspace: true, appointed: true, issuanceEnabled: true };
const app = {
  id: 19, submissionCount: 2, submittedAt: new Date(), status: "under_review",
  researchTitle: "Private synthetic study", decisionRoute: "standard",
};
const item = { id: 19, round: 2 };
const renderDialog = () => renderToStaticMarkup(createElement(ChairDecisionDialog, { ...item, dismiss: vi.fn() }));
function renderQueue(enabled: boolean) {
  return renderToStaticMarkup(createElement(Router, { ssrPath: "/reviews" }, createElement(CommitteeWork, {
    chairAction: props => createElement(ChairDecision, { ...props, enabled }),
  })));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.lang.mockReturnValue({ lang: "en" });
  mocks.profile.mockReturnValue({ isFetchedAfterMount: true, data: role });
  mocks.application.mockReturnValue({ isFetchedAfterMount: true, data: app });
  mocks.panel.mockReturnValue(null);
  mocks.queue.mockReturnValue({ data: {
    editor: true, senior: false,
    entries: ["open", "mine", "taken", "held", "archived"].map((claim, i) => ({ id: i + 1, round: 2, claim })),
  } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("chair decisions from the shared queue", () => {
  it("offers the setup link or decision trigger only on available cases, with no application prefetch", () => {
    const setup = renderQueue(false);
    expect(setup.match(/href="#chair-workspace"/g)).toHaveLength(2);
    expect(setup).not.toContain('data-work="decide"');
    const ready = renderQueue(true);
    expect(ready.match(/data-work="decide"/g)).toHaveLength(2);
    expect(ready).not.toContain('href="#chair-workspace"');
    expect(mocks.application).not.toHaveBeenCalled();
  });
  it.each([{ editor: false, senior: false }, { editor: true, senior: true }])("hides chair work on other queues", permissions => {
    mocks.queue.mockReturnValue({ data: { ...permissions, entries: [{ ...item, claim: "open" }] } });
    expect(renderQueue(true)).not.toContain('data-work="decide"');
    expect(mocks.application).not.toHaveBeenCalled();
  });
  it("opens the verified current round for direct decision with a separate review link", () => {
    mocks.lang.mockReturnValue({ lang: "ar" });
    const html = renderDialog();
    expect(html).toContain(app.researchTitle);
    expect(html).toContain('href="/application/19"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("تسجيل القرار");
    expect(mocks.panel.mock.calls[0][0]).toMatchObject({ app, preferDirect: true, onResolved: expect.any(Function) });
    expect(mocks.application).toHaveBeenCalledWith({ id: 19 }, expect.objectContaining({ gcTime: 0, refetchOnMount: "always" }));
  });
  it.each([
    { isFetchedAfterMount: false }, { isError: true }, { data: { ...app, status: "approved" } },
    { data: { ...app, submissionCount: 3 } }, { data: { ...app, decisionRoute: undefined } },
    { data: { ...app, humanDecisionAt: new Date() } },
  ])("withholds stale applications and resolved cases (case %#)", changes => {
    mocks.application.mockReturnValue({ data: app, isFetchedAfterMount: true, ...changes });
    expect(renderDialog()).not.toContain(app.researchTitle);
    expect(mocks.panel).not.toHaveBeenCalled();
  });
  it.each([
    { level: "senior" }, { chairWorkspace: false }, { appointed: false }, { issuanceEnabled: false },
  ])("withholds the panel when signing authority changes (case %#)", changes => {
    mocks.profile.mockReturnValue({ isFetchedAfterMount: true, data: { ...role, ...changes } });
    expect(renderDialog()).not.toContain(app.researchTitle);
    expect(mocks.panel).not.toHaveBeenCalled();
  });
});
