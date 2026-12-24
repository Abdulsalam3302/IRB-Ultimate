import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { CommitteeWork } from "./CommitteeWork";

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

const submittedAt = new Date("2025-01-01T15:30:30Z");

function renderQueue(
  minutes: number,
  entry = {},
  permissions = {},
  lang = "en"
) {
  mocks.language.mockReturnValue({ lang });
  mocks.queue.mockReturnValue({
    data: {
      editor: true,
      senior: false,
      asOfMs: submittedAt.getTime() + minutes * 60_000,
      entries: [{ id: 1, round: 2, submittedAt, claim: "open", category: "expedited", ...entry }],
      ...permissions,
    },
  });
  return renderToStaticMarkup(
    createElement(Router, { ssrPath: "/reviews" }, createElement(CommitteeWork, {}))
  );
}

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("private committee timing", () => {
  it("follows queue time from this submission until decision regardless of the device clock or case claim", () => {
    expect(renderQueue(0.5)).toContain("Under a minute since submission");
    expect(renderQueue(44.99)).not.toContain("Approaching one hour");
    const near = renderQueue(45, { claim: "mine" });
    expect(near).toContain("Approaching one hour");
    expect(near).toContain("45 mins since submission");
    const later = renderQueue(60, { claim: "taken" });
    expect(later).toContain("First hour elapsed");
    expect(later).toContain("1 hr since submission");
    expect(renderQueue(141)).toContain("2 hrs 21 mins since submission");
    expect(mocks.queue).toHaveBeenCalledWith(
      { after: null }, expect.objectContaining({ refetchInterval: 12_000 })
    );
  });

  it.each(["full_board", "expedited", "exempt", null])(
    "shows the private handling target regardless of category (%s)",
    category => {
      const html = renderQueue(45, { category });
      expect(html).toContain("Oldest submissions first");
      expect(html).toContain("handling each case in under 60 minutes");
      expect(html).toContain("Allow more time for review");
      expect(html).toContain("Approaching one hour");
      expect(renderQueue(59.99, { category })).not.toContain("First hour elapsed");
      expect(renderQueue(60, { category })).toContain("First hour elapsed");
    }
  );

  it("displays the target and elapsed time for a senior member in Arabic", () => {
    const html = renderQueue(80, { category: "exempt" }, { senior: true }, "ar");
    expect(html).toContain("أقل من ٦٠ دقيقة");
    expect(html).toContain("منذ التقديم");
    expect(html).toContain("انقضت الساعة الأولى");
    expect(html).toContain('dateTime="PT80M"');
  });

  it("keeps the target and age out of ordinary reviewer queues", () => {
    const html = renderQueue(75, {}, { editor: false });
    expect(html).not.toMatch(/under 60 minutes|since submission|First hour elapsed/);
  });

  it.each([{ claim: "held" }, { claim: "archived" }, { submittedAt: null }, { submittedAt: new Date(NaN) }])(
    "suppresses the clock on inactive or undated rows (case %#)",
    entry => expect(renderQueue(70, entry)).not.toContain("since submission")
  );
  it("never invents an age for future timestamps or an unavailable reference time", () => {
    expect(renderQueue(-1)).not.toContain("since submission");
    expect(renderQueue(60, {}, { asOfMs: null })).not.toContain("since submission");
  });
});
