import { describe, expect, it } from "vitest";
import { getPublicOffer } from "./publicOffer";
import { getPlatformFaqs } from "./platformFaqs";
import { GUIDELINE_DOCS } from "./guidelineDocs";

describe("public IRB offer", () => {
  it("distinguishes a private receipt from formal review in both languages", () => {
    const offer = getPublicOffer("preparation");
    expect(offer.formal).toBe(false);
    expect(offer.scope.en).toMatch(/private dated receipt.*does not submit.*reserve a place/);
    expect(offer.scope.ar).toMatch(/إيصال خاص مؤرّخ.*لا يرسل.*لا يحجز/);
    expect(getPlatformFaqs(offer.scope)[0]).toMatchObject({ aEn: offer.scope.en, aAr: offer.scope.ar });
    expect(offer.steps[3][0]).toBe("Request advisory feedback");
    expect(offer.scope.en).toContain("requires your permission for MiniMax");
    expect(offer.scope.ar).toContain("يتطلب التقديم موافقتك");
  });

  it.each([undefined, "draft", "invalid", "open"])("does not offer pre-registration in mode %s", mode => {
    const offer = getPublicOffer(mode);
    expect(offer.formal).toBe(mode === "open");
    expect(JSON.stringify(offer)).not.toMatch(/pre-register|pre-registration|تسجيل أولي/i);
    if (!offer.formal) expect(offer.scope.en).toContain("Formal intake and certificates are closed");
  });

  it("does not advertise a turnaround in the FAQs or guides", () => {
    for (const mode of ["draft", "preparation", "open"]) {
      const offer = getPublicOffer(mode);
      expect(JSON.stringify([offer, getPlatformFaqs(offer.scope), GUIDELINE_DOCS])).not.toMatch(/24[- ]hours?|24 ساعة/i);
    }
  });
});
