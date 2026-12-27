import { randomUUID } from "node:crypto";
import type { IncomingHttpHeaders, Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { Webhook } from "svix";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ pdf: vi.fn() }));
vi.mock("../certificateV2", () => ({ renderCertificatePdf: mocks.pdf }));
vi.mock("../_core/requestLimits", () => ({ consumeRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 1 })) }));
import { applications, emailDeliveryEvents, emailOutbox, emailSuppressions, users } from "../../drizzle/schema";
import { institutions } from "../../drizzle/institutionSchema";
import { closeDatabase, getDb } from "../db";
import { enqueueAdministrativeEmail, queueApplicationEmail } from "./events";
import { runEmailOutboxBatch } from "./outbox";
import { registerEmailRoutes } from "./routes";
import { mailConfig } from "./config";
import { decryptMail } from "./crypto";

// The real outbox, transport and webhook against a local stand-in for Resend.
const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated = url && ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname.endsWith("_test");
const secret = `whsec_${Buffer.alloc(32, 9).toString("base64")}`;
type Mail = { from: string; to: string[]; subject: string; text: string; html: string; attachments: { filename: string; content: string; content_type: string }[] };
type Sent = { method: string; path: string; headers: IncomingHttpHeaders; body: Mail; id: string };
let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let server: Server, base: string, failNext = 0;
const sent: Sent[] = [], userIds: number[] = [], appIds: number[] = [], homes: number[] = [];
const realFetch = globalThis.fetch;

async function application(values: Partial<typeof applications.$inferInsert>) {
  const email = `${randomUUID()}@example.test`;
  const applicantId = (await db.insert(users).values({ openId: `resend-${randomUUID()}`, email, loginMethod: "test", name: "Synthetic Person" }))[0].insertId;
  userIds.push(applicantId);
  const id = (await db.insert(applications).values({ applicantId, researchTitle: "Secret synthetic title", submittedAt: new Date(), ...values }))[0].insertId;
  appIds.push(id);
  return { id, email, applicantId };
}
const decided = (status: "approved" | "rejected" | "retracted" | "resubmission_required", more: Partial<typeof applications.$inferInsert> = {}) =>
  application({ status, irbNumber: status === "approved" || status === "retracted" ? `IRB-SA-2026-${randomUUID().slice(0, 8).toUpperCase()}` : null,
    humanDecisionAt: new Date(), humanDecisionByUserId: 1, decisionCommittee: "Synthetic Review Board",
    ...(status === "retracted" ? { retractedAt: new Date(), retractedByUserId: 1 } : {}), ...more });
const row = async (id: string) => (await db.select().from(emailOutbox).where(eq(emailOutbox.id, id)))[0];
const retryNow = (id: string) => db.update(emailOutbox).set({ nextAttemptAt: new Date(Date.now() - 2000) }).where(eq(emailOutbox.id, id));
function webhook(type: string, emailId: string, tamper = false) {
  const id = `msg_${randomUUID()}`, now = new Date();
  const body = JSON.stringify({ type, data: { email_id: emailId, from: "IRB Saudi Arabia <committee@irb-sa.org>" } });
  return realFetch(`${base}/api/email/webhook/resend`, { method: "POST", body: tamper ? body.replace("delivered", "bounced") : body, headers: {
    "content-type": "application/json", "svix-id": id, "svix-timestamp": String(Math.floor(now.getTime() / 1000)),
    "svix-signature": new Webhook(secret).sign(id, now, body) } });
}

describe.skipIf(!isolated)("Resend from the queue to the delivery receipt", () => {
  beforeAll(async () => {
    db = (await getDb())!;
    const app = express();
    registerEmailRoutes(app);
    app.post("/emails", express.json({ limit: "10mb" }), (req, res) => {
      const id = `synthetic_${randomUUID()}`;
      sent.push({ method: req.method, path: req.path, headers: req.headers, body: req.body, id });
      if (failNext-- > 0) { res.status(503).json({ message: "Synthetic outage" }); return; }
      res.json({ id });
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  beforeEach(() => {
    sent.length = 0; failNext = 0;
    vi.stubEnv("MAIL_PROVIDER", "resend");
    vi.stubEnv("MAIL_ENCRYPTION_KEY", "56".repeat(32));
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.stubEnv("RESEND_WEBHOOK_SECRET", secret);
    vi.stubEnv("MAIL_FROM", "committee@irb-sa.org");
    vi.stubEnv("PUBLIC_APP_URL", "https://irb.example.test");
    vi.stubGlobal("fetch", (input: string, init: RequestInit) => {
      if (input !== "https://api.resend.com/emails") throw new Error(`Unexpected request to ${input}`);
      return realFetch(`${base}/emails`, init);
    });
    mocks.pdf.mockReset().mockImplementation(async () => Buffer.from("%PDF-1.4\nSynthetic certificate"));
  });
  afterEach(async () => {
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
    const rows = await db.select().from(emailOutbox).where(inArray(emailOutbox.userId, userIds));
    const ids = rows.flatMap(item => item.providerId ?? []), hashes = rows.map(item => item.recipientHash);
    if (ids.length) await db.delete(emailDeliveryEvents).where(inArray(emailDeliveryEvents.providerId, ids));
    if (hashes.length) await db.delete(emailSuppressions).where(inArray(emailSuppressions.recipientHash, hashes));
    await db.delete(emailOutbox).where(inArray(emailOutbox.userId, userIds));
    await db.delete(applications).where(inArray(applications.id, appIds.splice(0)));
    await db.delete(users).where(inArray(users.id, userIds.splice(0)));
    if (homes.length) await db.delete(institutions).where(inArray(institutions.id, homes.splice(0)));
  });
  afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await closeDatabase(); });

  it("sends the approval with its certificate and marks it delivered only on a signed receipt", async () => {
    const app = await decided("approved");
    const [{ irbNumber }] = await db.select().from(applications).where(eq(applications.id, app.id));
    const queued = await queueApplicationEmail({ applicationId: app.id, event: "approved" });
    // A repeated call is the same message.
    expect((await queueApplicationEmail({ applicationId: app.id, event: "approved" })).id).toBe(queued.id);
    await runEmailOutboxBatch(5);
    expect(sent).toHaveLength(1);
    const [{ headers, body, id, method }] = sent;
    expect(method).toBe("POST");
    expect(headers).toMatchObject({ authorization: "Bearer synthetic-key", "idempotency-key": `irb-email/${queued.id}`, "content-type": "application/json" });
    expect(body).toMatchObject({ from: "IRB Saudi Arabia <committee@irb-sa.org>", reply_to: "committee@irb-sa.org", to: [app.email], subject: "Your study is approved | تمت الموافقة على دراستك" });
    expect(body.attachments).toEqual([{ filename: `IRB-${app.id}-approved.pdf`, content: Buffer.from("%PDF-1.4\nSynthetic certificate").toString("base64"), content_type: "application/pdf" }]);
    for (const text of [body.text, body.html]) {
      expect(text).toContain(`https://irb.example.test/verify/${irbNumber}`);
      expect(text).toContain(`https://irb.example.test/application/${app.id}`);
      expect(text).toContain("Synthetic Review Board");
      expect(text).not.toMatch(/Secret synthetic title|Synthetic Person/);
    }
    expect(await row(queued.id!)).toMatchObject({ status: "accepted", providerId: id, payload: null });
    expect((await webhook("email.delivered", id, true)).status).toBe(400);
    expect((await row(queued.id!)).status).toBe("accepted");
    expect((await webhook("email.delivered", id)).status).toBe(200);
    expect(await row(queued.id!)).toMatchObject({ status: "delivered", deliveredAt: expect.any(Date) });
    expect((await webhook("email.bounced", id)).status).toBe(200);
    expect((await row(queued.id!)).status).toBe("bounced");
  });

  it("repeats a failed request with the same key and body", async () => {
    const app = await decided("approved");
    const queued = await queueApplicationEmail({ applicationId: app.id, event: "approved" });
    failNext = 1;
    await runEmailOutboxBatch(1);
    expect((await row(queued.id!)).status).toBe("queued");
    await retryNow(queued.id!);
    await runEmailOutboxBatch(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].headers["idempotency-key"]).toBe(sent[0].headers["idempotency-key"]);
    expect(sent[1].body).toEqual(sent[0].body);
    expect((await row(queued.id!)).status).toBe("accepted");
  });

  it("waits for the certificate instead of sending the decision without it", async () => {
    mocks.pdf.mockRejectedValueOnce(new Error("Synthetic renderer outage"));
    const app = await decided("approved");
    const queued = await queueApplicationEmail({ applicationId: app.id, event: "approved" });
    await runEmailOutboxBatch(1);
    expect(sent).toHaveLength(0);
    expect(await row(queued.id!)).toMatchObject({ status: "queued", lastCode: "certificate_preparation_unavailable" });
    await retryNow(queued.id!);
    await runEmailOutboxBatch(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.attachments).toHaveLength(1);
  });

  it("confirms receipt with the committee's name and the 24-hour promise", async () => {
    const home = (await db.insert(institutions).values({ name: "Synthetic University", nameAr: "جامعة تجريبية", committeeName: "University Ethics\nBoard", kind: "university", contactRole: "Dean", contactEmail: "office@example.test", requestedByUserId: 1, status: "active" }))[0].insertId;
    homes.push(home);
    const own = await application({ status: "pending_admin", institutionId: home }), main = await application({ status: "pending_admin" });
    for (const app of [own, main]) await queueApplicationEmail({ applicationId: app.id, event: "submitted" });
    await runEmailOutboxBatch(5);
    const text = (email: string) => sent.find(item => item.body.to[0] === email)!.body.text;
    expect(text(own.email)).toContain("Committee: University Ethics Board");
    expect(text(own.email)).toContain("اللجنة: جامعة تجريبية");
    expect(text(main.email)).toContain("Committee: IRB Saudi Arabia, main committee");
    for (const app of [own, main]) { expect(text(app.email)).toContain("within 24 hours"); expect(text(app.email)).toContain("خلال 24 ساعة"); }
    expect(sent.every(item => item.body.attachments.length === 0)).toBe(true);
  });

  it.each([
    ["rejected", "rejected", "send an appeal", "تقديم تظلم", 1],
    ["retracted", "retracted", "Please stop this study now", "يرجى إيقاف الدراسة الآن", 1],
    ["resubmission_required", "rejected", "make the changes and send it again", "عدّل الطلب", 0],
  ] as const)("tells the applicant what to do next when the study is %s", async (status, event, english, arabic, files) => {
    const app = await decided(status);
    const first = await queueApplicationEmail({ applicationId: app.id, event });
    expect((await queueApplicationEmail({ applicationId: app.id, event })).id).toBe(first.id);
    await runEmailOutboxBatch(5);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.text).toContain(english); expect(sent[0].body.text).toContain(arabic);
    expect(sent[0].body.text).toContain(`https://irb.example.test/application/${app.id}`);
    expect(sent[0].body.text).not.toContain("/verify/");
    expect(sent[0].body.attachments).toHaveLength(files);
  });

  it("links administrative mail to a page of this site only", async () => {
    const app = await application({ status: "draft" });
    const mail = (path?: string) => enqueueAdministrativeEmail({ userId: app.applicantId, eventId: randomUUID(), category: "transactional", subjectEn: "Notice", subjectAr: "إشعار", bodyEn: "Synthetic", bodyAr: "تجريبي", path });
    for (const path of ["//evil.example", "https://evil.example", "/\\evil.example", "review/1", "", "/a b", "/@evil", "/%0d\n"])
      await expect(mail(path)).rejects.toThrow("page on this site");
    const queued = await mail("/review/12?from=mail");
    const stored = await row(queued.id!);
    expect(decryptMail(stored.payload!, stored.id, mailConfig()!)).toMatchObject({ text: expect.stringContaining("https://irb.example.test/review/12?from=mail") });
    expect((await mail()).status).toBe("queued");
  });
});
