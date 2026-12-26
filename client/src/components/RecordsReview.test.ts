import React, { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DirectApproval } from "./DirectApproval";

const language = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/LanguageContext", () => ({ useT: language }));

type ApprovalProps = ComponentProps<typeof DirectApproval>;
function render(overrides: Partial<ApprovalProps> = {}) {
  const props: ApprovalProps = {
    id: 17,
    round: 2,
    category: "full_board",
    attention: true,
    mayExpedite: false,
    recordsReview: true,
    draft: () => ({ value: "", onChange: vi.fn() }),
    board: false,
    setBoard: vi.fn(),
    authority: {
      committeeName: "Synthetic committee",
      ncbeRegistrationReference: "TEST-REG",
      signatoryAuthorizationReference: "TEST-AUTH",
      issuingInstitution: "Synthetic institution",
    },
    revision: 2,
    busy: false,
    onApprove: vi.fn(),
    onOther: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(createElement(DirectApproval, props));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  language.mockReturnValue({ lang: "en" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("private records assessment", () => {
  it.each(["en", "ar"])(
    "starts on signed minutes with a separate opt-in in %s",
    lang => {
      language.mockReturnValue({ lang });
      const html = render();
      expect(html).toContain("data-records-review");
      expect(html).toContain(
        lang === "ar"
          ? "تقييم السجلات للمراجعة المعجّلة"
          : "Assess records for expedited review"
      );
      expect(html).toContain('name="reference"');
      expect(html).not.toContain('name="sourceReference"');
      expect(html).not.toContain("ED-17-R2");
    }
  );

  it.each([
    { authority: null },
    { revision: undefined },
    { recordsReview: undefined },
  ])("omits the private route without each prerequisite (%o)", override => {
    const html = render(override);
    expect(html).not.toContain("data-records-review");
    expect(html).toContain('name="reference"');
  });

  it("requires a separate assessment even on the standard route", () => {
    const html = render({ attention: false, mayExpedite: true });
    expect(html).toContain("data-records-review");
    expect(html).not.toContain("ED-17-R2");
  });

  it("keeps the ordinary expedited route separate", () => {
    const html = render({
      attention: false,
      mayExpedite: true,
      recordsReview: undefined,
    });
    expect(html).not.toContain("data-records-review");
    expect(html).toContain("ED-17-R2");
  });
});
