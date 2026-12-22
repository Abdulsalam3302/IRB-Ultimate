import { describe, expect, it } from "vitest";
import { getPublicOffer } from "./publicOffer";
import { getPlatformFaqs } from "./platformFaqs";
import { GUIDELINE_DOCS } from "./guidelineDocs";
import { about } from "./about";
import { RESOURCES } from "./resources";
import { PLATFORM_DISCLAIMER } from "./branding";
import { PUBLIC_PAGES } from "./seo";

describe("public IRB offer", () => {
  it("distinguishes a private receipt from formal review in both languages", () => {
    const offer = getPublicOffer("preparation");
    expect(offer.formal).toBe(false);
    expect(offer.scope.en).toMatch(/private dated receipt.*does not submit.*reserve a place/);
    expect(offer.scope.ar).toMatch(/إيصال خاص مؤرّخ.*لا يرسل.*لا يحجز/);
    expect(getPlatformFaqs(offer.scope)[0]).toMatchObject({ aEn: offer.scope.en, aAr: offer.scope.ar });
    expect(offer.steps[3][0]).toBe("Request advisory feedback");
    expect(offer.scope.en).toContain("requires your permission for automatic AI screening");
    expect(offer.scope.ar).toContain("يتطلب التقديم موافقتك");
  });

  it.each([undefined, "draft", "invalid", "open"])("does not offer pre-registration in mode %s", mode => {
    const offer = getPublicOffer(mode);
    expect(offer.formal).toBe(mode === "open");
    expect(JSON.stringify(offer)).not.toMatch(/pre-register|pre-registration|تسجيل أولي/i);
    if (!offer.formal) expect(offer.scope.en).toContain("Formal intake and certificates are closed");
  });

  it("keeps formal intake distinct from reviewer assignment and certificate issuance", () => {
    const offer = getPublicOffer("open");
    expect(offer.preparation).toBe(false);
    expect(offer.scope.en).toMatch(/accept formal applications.*may wait for reviewer assignment/);
    expect(offer.scope.ar).toMatch(/نستقبل طلبات المراجعة الرسمية.*قيد الانتظار/);
    expect(offer.scope.en).toMatch(/only after the authorized committee records its approval/);
    expect(offer.scope.ar).toMatch(/لا تُنشئ المنصة شهادة الموافقة تلقائيًا إلا بعد أن توثّق اللجنة المخوّلة قرار الموافقة/);
    expect(offer.steps[3][2]).toMatch(/consent.*automatic AI screening.*Wait for ethics approval/);
    expect(offer.steps[3][3]).toMatch(/وافق.*الذكاء الاصطناعي.*انتظر الموافقة الأخلاقية/);
    const faqs = getPlatformFaqs(offer.scope);
    expect(faqs[0]).toMatchObject({ aEn: offer.scope.en, aAr: offer.scope.ar });
    expect(faqs.some(faq => faq.aEn.includes("in the queue after screening") && faq.aAr.includes("قائمة الانتظار بعد الفحص"))).toBe(true);
  });

  it("explains automatic screening and human authority in both editions of the public profile", () => {
    expect(about.intelligence.text[0]).toMatch(/authorize automatic AI screening of that version.*authorized committee makes the ethics decision/);
    expect(about.intelligence.text[1]).toMatch(/توافق على فحص تلك النسخة تلقائيًا.*اللجنة المخوّلة القرار الأخلاقي/);
    expect(about.privacy[0]).toMatch(/external AI provider.*outside Saudi Arabia/);
    expect(about.privacy[1]).toMatch(/مزوّد خارجي.*خارج المملكة/);
    const decision = about.journey.find(step => step.title[0] === "Receive a formal decision");
    expect(decision?.text[0]).toMatch(/authorized committee decides.*committee records its approval.*generates your certificate automatically/);
    expect(decision?.text[1]).toMatch(/اللجنة المخوّلة.*تُسجّل اللجنة موافقتها.*الشهادة تلقائيًا/);
  });

  it("keeps internal signing roles out of public guidance and templates", () => {
    const offer = getPublicOffer("open");
    const content = [offer, about, getPlatformFaqs(offer.scope), GUIDELINE_DOCS, RESOURCES];
    expect(JSON.stringify(content)).not.toMatch(/\bchair\b|signatory|رئيس (?:اللجنة|IRB)|المفوّ?ض بالتوقيع/i);
  });

  it("keeps vendor and rollout details out of promotional copy", () => {
    for (const mode of ["draft", "preparation", "open"]) {
      const offer = getPublicOffer(mode);
      const marketing = [about, PLATFORM_DISCLAIMER, PUBLIC_PAGES, offer, getPlatformFaqs(offer.scope)];
      expect(JSON.stringify(marketing)).not.toMatch(/MiniMax|WhatsApp|واتساب|2027|roadmap|AI Swarm Review/i);
    }
  });

  it("does not advertise a turnaround in the FAQs or guides", () => {
    for (const mode of ["draft", "preparation", "open"]) {
      const offer = getPublicOffer(mode);
      expect(JSON.stringify([offer, getPlatformFaqs(offer.scope), GUIDELINE_DOCS])).not.toMatch(/24[- ]hours?|24 ساعة/i);
    }
  });
});
