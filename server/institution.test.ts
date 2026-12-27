import { beforeEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { createSupportTicket } from "./db";
import { institutionMessages, institutionProblem, isInstitutionProblem, isInstitutionTicket, normalizedInstitutionName } from "../shared/institutions";
import { getPageMetadata } from "../shared/seo";

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  createSupportTicket: vi.fn(async () => 72),
}));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));

const caller = appRouter.createCaller({ user: null, req: { ip: "192.0.2.2" }, res: {} } as TrpcContext);

describe("institution pages and names", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("no longer accepts the anonymous participation ticket or a forged label on ordinary support", async () => {
    await expect(caller.support.create({
      category: "institution", name: "Test", role: "Coordinator", email: "contact@example.test", institution: "Example",
      kind: "university", interest: "pilot", language: "en", consent: true, website: "",
    } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.support.create({
      category: "other", name: "Test", email: "contact@example.test", subject: "[Digital IRB] Example", message: "Claimed institution",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(createSupportTicket).not.toHaveBeenCalled();
    await expect(caller.institution.register({} as never)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    // Tickets sent before this release stay recognizable in the staff queue.
    expect(isInstitutionTicket({ category: "other", subject: "[Digital IRB] Example" })).toBe(true);
  });
  it.each([
    ["The University of Dammam", "DAMMAM university"],
    ["King Fahad Specialist Hospital - Dammam", "King Fahad Specialist Hospital, Dammam"],
    ["جامعة الملك فيصل", "جامعه الملك فيصل"],
    ["مُستشفى الأحساء", "مستشفي الاحساء"],
  ])("treats %s and %s as the same name", (a, b) => {
    expect(normalizedInstitutionName(a)).toBe(normalizedInstitutionName(b));
  });
  it("keeps different names apart and never matches an empty one by accident", () => {
    expect(normalizedInstitutionName("King Faisal University")).not.toBe(normalizedInstitutionName("King Fahad University"));
    expect(normalizedInstitutionName(null)).toBe("");
  });
  it("explains every known refusal in both languages and hides unknown errors", () => {
    for (const { en, ar } of Object.values(institutionMessages)) {
      expect(institutionProblem({ message: en }, false)).toBe(en);
      expect(institutionProblem({ message: en }, true)).toBe(ar);
      expect(ar).toMatch(/[\u0600-\u06ff]/);
      expect(en + ar).not.toContain("—");
    }
    expect(new Set(Object.values(institutionMessages).map(item => item.en)).size).toBe(Object.keys(institutionMessages).length);
    expect(institutionProblem({ message: "SELECT secret" }, false)).not.toContain("secret");
    expect(isInstitutionProblem({ message: institutionMessages.unverified.en }, "unverified")).toBe(true);
  });
  it("keeps only the bilingual information route indexable", () => {
    expect(getPageMetadata("/institutions").title).toContain("Digital IRB");
    expect(getPageMetadata("/institutions", "ar").title).toContain("للمؤسسات");
    expect(getPageMetadata("/institutions").indexable).toBe(true);
    for (const path of ["/institution", "/institutions/DIRB-72", "/apply-to/7"]) expect(getPageMetadata(path).indexable).toBe(false);
  });
});
