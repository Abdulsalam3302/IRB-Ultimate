import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { OtherWork, VerificationLink } from "./CommitteeWork";

const mocks = vi.hoisted(() => ({ queue: vi.fn(), language: vi.fn() }));
vi.mock("@/contexts/LanguageContext", () => ({ useT: mocks.language }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    work: {
      list: { useQuery: mocks.queue },
      act: { useMutation: () => ({}) },
    },
  },
}));

function renderWork(entry = {}, admin = true) {
  mocks.language.mockReturnValue({ lang: "en" });
  mocks.queue.mockReturnValue({ data: { editor: true, senior: !admin, next: null, entries: [
    { id: 1, round: 2, title: "Synthetic study", category: "expedited", claim: "held", reason: "Waiting for a letter", ...entry }] } });
  return renderToStaticMarkup(createElement(Router, { ssrPath: "/reviews" }, createElement(OtherWork, { admin })));
}

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("persistent decision verification", () => {
  it("links only by normalized public number, with direction isolated in both languages", () => {
    for (const ar of [false, true]) {
      const html = renderToStaticMarkup(createElement(VerificationLink, { number: " synthetic-123 ", ar }));
      expect(html).toContain('href="/verify?n=SYNTHETIC-123"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('<bdi dir="ltr"');
      expect(html).toContain(ar ? "تحقّق من الرقم" : "Verify number");
    }
  });

  it.each([null, undefined, "", "short", "unsafe/number", "number?bad", "a".repeat(65)])(
    "omits an invalid or absent number (case %#)",
    number => expect(renderToStaticMarkup(createElement(VerificationLink, { number, ar: false }))).toBe("")
  );
});

describe("studies outside the waiting list", () => {
  it("opens on held studies with their reason and one way back, and no stale number", () => {
    const html = renderWork({ irbNumber: "SYNTHETIC-123" });
    expect(html).toContain("Waiting for a letter");
    expect(html).toContain('data-work="resume"');
    expect(html).not.toContain("SYNTHETIC-123");
    expect(mocks.queue).toHaveBeenCalledWith({ held: true, before: undefined }, expect.objectContaining({ gcTime: 0, retry: false }));
  });
  it("shows no old rows when the list cannot be loaded", () => {
    mocks.language.mockReturnValue({ lang: "en" });
    mocks.queue.mockReturnValue({ isError: true, data: { entries: [{ id: 1, title: "Private title" }] } });
    const html = renderToStaticMarkup(createElement(Router, { ssrPath: "/reviews" }, createElement(OtherWork, { admin: true })));
    expect(html).toContain("Could not load the list.");
    expect(html).not.toContain("Private title");
  });
});
