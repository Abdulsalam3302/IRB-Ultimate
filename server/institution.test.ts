import { beforeEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { createSupportTicket } from "./db";
import { consumeRateLimit } from "./_core/requestLimits";
import { notifyOwner } from "./_core/notification";
import { isInstitutionTicket } from "../shared/institutions";
import { getPageMetadata } from "../shared/seo";

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  createSupportTicket: vi.fn(async () => 72),
}));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));
vi.mock("./_core/requestLimits", () => ({ consumeRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })) }));

const caller = appRouter.createCaller({ user: null, req: { ip: "192.0.2.2" }, res: {} } as TrpcContext);
const request = {
  category: "institution", name: "سلمى الحسن", role: "منسقة البحوث",
  email: "contact@example.test", institution: "جامعة تجريبية",
  kind: "university", interest: "pilot", language: "ar", consent: true, website: "",
} as const;

describe("Digital IRB institutional applications", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("records only an unverified participation ticket with a matching reference", async () => {
    await expect(caller.support.create(request)).resolves.toEqual({ success: true, id: 72 });
    expect(createSupportTicket).toHaveBeenCalledOnce();
    const ticket = vi.mocked(createSupportTicket).mock.calls[0][0];
    expect(ticket).toMatchObject({ category: "other", email: request.email, userId: null });
    expect(ticket.message).toContain("Unverified contact");
    expect(ticket.message).toContain("تجربة");
    expect(isInstitutionTicket({ subject: ticket.subject, category: ticket.category! })).toBe(true);
    expect(consumeRateLimit).toHaveBeenCalledTimes(3);
    expect(notifyOwner).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(notifyOwner).mock.calls)).not.toContain(request.email);
    await expect(caller.support.all()).rejects.toThrow();
    await expect(caller.support.updateStatus({ id: 72, status: "resolved" })).rejects.toThrow();
  });
  it.each([{ consent: false }, { website: "bot" }, { interest: "approved" }, { name: "A\nNew role" }, { attachment: "file" }, { role: "https://example.test" }])("rejects invalid public input %j", async change => {
    await expect(caller.support.create({ ...request, ...change } as typeof request)).rejects.toThrow();
    expect(createSupportTicket).not.toHaveBeenCalled();
  });
  it("rejects a forged institutional subject in ordinary support", async () => {
    await expect(caller.support.create({
      category: "other", name: request.name, email: request.email, subject: "[Digital IRB] Example", message: "Claimed institution",
    })).rejects.toThrow();
    expect(createSupportTicket).not.toHaveBeenCalled();
  });
  it.each([false, true])("blocks creation when a quota fails, unavailable %s", async unavailable => {
    vi.mocked(consumeRateLimit).mockResolvedValueOnce({ allowed: false, retryAfter: 10, unavailable });
    await expect(caller.support.create(request)).rejects.toMatchObject({ code: unavailable ? "SERVICE_UNAVAILABLE" : "TOO_MANY_REQUESTS" });
    expect(createSupportTicket).not.toHaveBeenCalled();
  });
  it("keeps only the bilingual information route indexable", () => {
    expect(getPageMetadata("/institutions").title).toContain("Digital IRB");
    expect(getPageMetadata("/institutions", "ar").title).toContain("للمؤسسات");
    expect(getPageMetadata("/institutions").indexable).toBe(true);
    expect(getPageMetadata("/institutions/DIRB-72").indexable).toBe(false);
  });
});
