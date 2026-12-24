import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CertificateRegister } from "./CertificateRegister";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  auth: vi.fn(),
  language: vi.fn(),
  retry: vi.fn(),
  invalidate: vi.fn(),
  mutate: vi.fn(),
  retryButton: vi.fn(),
  saved: vi.fn(),
  failed: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.language }));
vi.mock("sonner", () => ({ toast: { success: mocks.saved, error: mocks.failed } }));
vi.mock("@/components/ui/button", async importOriginal => {
  const { Button } = await importOriginal<typeof import("@/components/ui/button")>();
  return {
    Button(props: React.ComponentProps<typeof Button>) {
      if (props["aria-describedby"]?.startsWith("archive-copy-")) mocks.retryButton(props);
      return createElement(Button, props);
    },
  };
});
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ certificateRegister: { list: { invalidate: mocks.invalidate } } }),
    certificateRegister: { list: { useQuery: mocks.list }, retry: { useMutation: mocks.retry } },
  },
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
  mocks.retry.mockReturnValue({ isPending: false, mutate: mocks.mutate });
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
    expect(mocks.retry).not.toHaveBeenCalled();
  });
  it.each([issued, withdrawn])("retries only the pending $status archive copy, preserving the exact recorded decision", entry => {
    mocks.list.mockReturnValue({ data: { entries: [{ ...entry, copySaved: false }] } });
    const html = render();
    expect(html).toContain("Archive copy pending");
    expect(html).toContain(`aria-label="Retry saving copy ${entry.number}"`);
    expect(html).toContain(`aria-describedby="archive-copy-${entry.id}"`);
    expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.retryButton.mock.calls[0][0].onClick();
    expect(mocks.mutate.mock.calls).toEqual([[entry]]);
    const options = mocks.retry.mock.calls[0][0];
    expect(options.retry).toBe(false);
    options.onSuccess({ saved: true });
    options.onSettled();
    expect(mocks.saved).toHaveBeenCalledWith("Archive copy saved.");
    expect(mocks.invalidate).toHaveBeenCalledTimes(1);
  });
  it("never offers a retry for an existing or unknown archive copy", () => {
    mocks.list.mockReturnValue({
      data: { entries: [issued, { ...withdrawn, copySaved: true }] },
    });
    expect(render()).not.toContain("Retry saving copy");
    expect(mocks.retryButton).not.toHaveBeenCalled();
  });
  it("announces the active Arabic retry, blocks duplicate actions, and refreshes on failure", () => {
    mocks.language.mockReturnValue({ lang: "ar" });
    mocks.list.mockReturnValue({
      data: { entries: [issued, withdrawn].map(entry => ({ ...entry, copySaved: false })) },
    });
    mocks.retry.mockReturnValue({ isPending: true, variables: withdrawn });
    const html = render();
    expect(html).toContain(`aria-label="جارٍ حفظ النسخة… ${withdrawn.number}"`);
    expect(html).toContain(`aria-label="إعادة محاولة حفظ النسخة ${issued.number}"`);
    expect(mocks.retryButton.mock.calls.map(([props]) => props.disabled)).toEqual([true, true]);
    const options = mocks.retry.mock.calls[0][0];
    options.onError(new Error("private details"));
    options.onSettled();
    expect(mocks.failed).toHaveBeenCalledWith(expect.stringContaining("تعذّر تأكيد حفظ النسخة"));
    expect(mocks.invalidate).toHaveBeenCalledTimes(1);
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
