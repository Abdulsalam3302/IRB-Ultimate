import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProvisionalReviewPath } from "./ApplyStage1";
import type { IrbCategory } from "@shared/types";

function renderPath(category: IrbCategory, isAr: boolean) {
  return renderToStaticMarkup(createElement(ProvisionalReviewPath, { category, isAr }));
}

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

describe("Stage 1 provisional review path", () => {
  it.each([false, true])("explains the read-only default and committee assessment (Arabic %s)", isAr => {
    const html = renderPath("full_board", isAr);
    expect(html).toContain(isAr ? "مسار المراجعة المبدئي" : "Provisional review path");
    expect(html).toContain(isAr ? "مراجعة اللجنة الكاملة" : "Full Board Review");
    expect(html).toContain(isAr ? "افتراضيًا" : "Full board is the default");
    expect(html).toContain(isAr
      ? "يمكن للجنة تقييم أهلية دراستك للمراجعة المعجّلة"
      : "the committee can assess whether your study qualifies for expedited review");
    expect(html).toContain('for="irbCategory"');
    expect(html).toContain('<output id="irbCategory"');
    expect(html).toContain('aria-describedby="review-path-help"');
    expect(html).toContain('id="review-path-help"');
    expect(html).not.toMatch(/<input|<select|<button|\*/);
  });

  it.each([
    ["expedited", "Expedited Review", "مراجعة معجلة"],
    ["exempt", "Exempt Review", "مراجعة الإعفاء"],
  ] as const)("preserves the saved %s label without showing the full-board default", (category, en, ar) => {
    const english = renderPath(category, false);
    const arabic = renderPath(category, true);
    expect(english).toContain(en);
    expect(arabic).toContain(ar);
    expect(english).toContain("committee confirms");
    expect(arabic).toContain("تحدّد اللجنة");
    expect(english + arabic).not.toMatch(/full board|افتراضيًا/i);
  });
});
