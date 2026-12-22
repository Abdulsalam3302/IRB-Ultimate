import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
vi.mock("../db", () => ({ getApplicationByIrbNumber: vi.fn(), getApplicationById: vi.fn(),
  getAuthorsByApplication: vi.fn(async () => []), getAuditLogByApplication: vi.fn(async () => []),
  getUserById: vi.fn(async () => null) }));
vi.mock("./ownerAuthority", () => ({ isPlatformOwner: (user: { openId?: string }) => user?.openId === "fixture-owner" }));
vi.mock("./sdk", () => ({ sdk: { authenticateRequest: vi.fn().mockResolvedValue(null) } }));
vi.mock("./budget", () => ({ reserveLlmCall: vi.fn() }));
vi.mock("./llm", async importOriginal => ({ ...await importOriginal<typeof import("./llm")>(), invokeLLM: vi.fn() }));
vi.mock("../certificateV2", async importOriginal => ({ ...await importOriginal<typeof import("../certificateV2")>(), renderCertificateArtifact: vi.fn().mockResolvedValue({ buffer: Buffer.from("%PDF-test"), contentType: "application/pdf", extension: "pdf" }) }));
import * as db from "../db";
import { sdk } from "./sdk";
import { reserveLlmCall } from "./budget";
import { invokeLLM } from "./llm";
import { renderCertificateArtifact, type CertData } from "../certificateV2";
import { registerExportRoutes } from "./exportRoutes";
let server: Server;
async function endpoint() {
  const app = express(); app.use(express.json()); registerExportRoutes(app);
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
}
afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  vi.unstubAllEnvs(); vi.clearAllMocks(); vi.mocked(sdk.authenticateRequest).mockResolvedValue(null as never);
});
describe("private decision downloads", () => {
  const approved = {
    id: 7, applicantId: 10, status: "approved", irbNumber: "IRB-TEST-2026-001",
    researchTitle: "Confidential synthetic protocol", submissionCount: 1,
    humanDecisionByUserId: 99, humanDecisionAt: new Date("2026-01-01"), approvedAt: new Date("2026-01-01"),
  } as CertData["app"];
  const withdrawn = { ...approved, status: "retracted" as const, retractedByUserId: 95, retractedAt: new Date("2026-01-02") };
  async function download(format = "pdf") {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 10, role: "user" } as never);
    return fetch(`${await endpoint()}/api/export/certificate/7?format=${format}`);
  }
  it.each(["pdf", "docx", "html", "fallback"])("withholds a stale %s during withdrawal", async format => {
    vi.mocked(db.getApplicationById).mockResolvedValueOnce(approved).mockResolvedValueOnce(withdrawn);
    if (format === "fallback") vi.mocked(renderCertificateArtifact).mockRejectedValueOnce(new Error("fixture renderer unavailable"));
    const response = await download(format);
    expect(db.getApplicationById).toHaveBeenCalledTimes(2);
    expect(response.status).toBe(409);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).toBe("Decision changed. Check the record again.");
  });
  it.each([
    undefined, { ...approved, humanDecisionByUserId: null }, { ...approved, humanDecisionByUserId: 98 },
    { ...approved, applicantId: 11 }, { ...approved, submissionCount: 2 },
  ])("withholds an absent or replaced decision (case %#)", async current => {
    vi.mocked(db.getApplicationById).mockResolvedValueOnce(approved).mockResolvedValueOnce(current);
    const response = await download();
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("%PDF");
  });
  it("never falls back to a stale copy if the final read fails", async () => {
    vi.mocked(db.getApplicationById).mockResolvedValueOnce(approved).mockRejectedValueOnce(new Error("fixture database unavailable"));
    const response = await download();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toMatch(/%PDF|Confidential synthetic protocol|IRB-TEST/);
  });
  it.each([
    ["pdf", "application/pdf"], ["word", "wordprocessingml.document"], ["html", "text/html"],
  ])("serves a verified current withdrawal as %s", async (format, mime) => {
    vi.mocked(db.getApplicationById).mockResolvedValueOnce(withdrawn).mockResolvedValueOnce(structuredClone(withdrawn));
    const response = await download(format);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-type")).toContain(mime);
    if (format === "html") expect(await response.text()).toContain("RETRACTED");
  });
});

describe("document export access boundaries", () => {
  it.each(["unavailable", "exhausted", "disabled"])("exports a local draft with no model call if AI is %s", async reason => {
    vi.stubEnv("AI_ENABLED", reason === "disabled" ? "0" : "1");
    if (reason === "unavailable") vi.mocked(reserveLlmCall).mockRejectedValueOnce(new Error("accounting unavailable"));
    if (reason === "exhausted") vi.mocked(reserveLlmCall).mockResolvedValueOnce({ ok: false, reason: "global", resetAt: "tomorrow" });
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 3, role: "user" } as never);
    const fields = ["researchTitle", "principalInvestigator", "researchObjectives", "methodology", "sampleSize", "targetPopulation", "inclusionCriteria", "exclusionCriteria", "dataCollectionMethods", "informedConsentProcess", "riskAssessment", "benefitAssessment", "confidentialityMeasures"];
    vi.mocked(db.getApplicationById).mockResolvedValue({ id: 7, applicantId: 3, ...Object.fromEntries(fields.map(field => [field, "Synthetic test"])) } as never);
    const response = await fetch(`${await endpoint()}/api/export/proposal/7.docx`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("wordprocessingml.document");
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
    expect(reserveLlmCall).toHaveBeenCalledTimes(reason === "disabled" ? 0 : 1);
    expect(invokeLLM).not.toHaveBeenCalled();
  });
  it("excludes audit records from both export formats for a non-owner administrator", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 3, role: "admin", openId: "other-admin", authLevel: "aal2" } as never);
    vi.mocked(db.getApplicationById).mockResolvedValue({ id: 7, applicantId: 10 } as never);
    const origin = await endpoint();
    expect((await fetch(origin + "/api/export/inspector/7")).status).toBe(403);
    expect(db.getApplicationById).not.toHaveBeenCalled();
    const report = await fetch(origin + "/api/export/application/7");
    expect(report.status).toBe(200);
    expect(await report.text()).not.toContain("Audit Trail");
    expect(db.getAuditLogByApplication).not.toHaveBeenCalled();
  });
  it("includes the saved actor role in the owner's inspection copy", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 1, role: "admin", openId: "fixture-owner", authLevel: "aal2" } as never);
    vi.mocked(db.getApplicationById).mockResolvedValue({ id: 7, applicantId: 10 } as never);
    vi.mocked(db.getAuditLogByApplication).mockResolvedValueOnce([{ actorRole: "senior", userId: 4, action: "test", createdAt: new Date() }] as never);
    const response = await fetch(`${await endpoint()}/api/export/application/7`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("senior #4");
  });
  it("regenerates only redacted public artifacts from a proven human decision", async () => {
    vi.mocked(db.getApplicationByIrbNumber).mockResolvedValue({ id: 7, applicantId: 10, status: "approved", irbNumber: "IRB-TEST-2026-001", humanDecisionByUserId: 99, humanDecisionAt: new Date(), approvedAt: new Date() } as never);
    const response = await fetch(`${await endpoint()}/api/export/public-certificate/IRB-TEST-2026-001`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expect(renderCertificateArtifact).toHaveBeenCalledWith(expect.objectContaining({ redactForPublic: true, applicantName: null, applicantEmail: null }));
  });
  it("rechecks an old public download link and renders only the current withdrawal", async () => {
    const decision = { id: 7, applicantId: 10, status: "approved", irbNumber: "IRB-TEST-2026-001",
      humanDecisionByUserId: 99, humanDecisionAt: new Date("2026-01-01"), approvedAt: new Date("2026-01-01") };
    vi.mocked(db.getApplicationByIrbNumber)
      .mockResolvedValueOnce(decision as never)
      .mockResolvedValueOnce(decision as never)
      .mockResolvedValue({ ...decision, status: "retracted", retractedByUserId: 95,
        retractedAt: new Date("2026-01-02") } as never);
    const link = `${await endpoint()}/api/export/public-certificate/${decision.irbNumber}`;
    expect((await fetch(link)).status).toBe(200);
    expect((await fetch(link)).status).toBe(200);
    expect(renderCertificateArtifact).toHaveBeenCalledTimes(2);
    expect(renderCertificateArtifact).toHaveBeenLastCalledWith(expect.objectContaining({
      redactForPublic: true, app: expect.objectContaining({ status: "retracted" }),
    }));
  });
  it("withholds a rendered approval if a withdrawal committed during rendering", async () => {
    const decision = { id: 7, applicantId: 10, status: "approved", irbNumber: "IRB-TEST-2026-001",
      humanDecisionByUserId: 99, humanDecisionAt: new Date("2026-01-01"), approvedAt: new Date("2026-01-01") };
    vi.mocked(db.getApplicationByIrbNumber)
      .mockResolvedValueOnce(decision as never)
      .mockResolvedValueOnce({ ...decision, status: "retracted", retractedByUserId: 95,
        retractedAt: new Date("2026-01-02") } as never);
    const response = await fetch(`${await endpoint()}/api/export/public-certificate/${decision.irbNumber}`);
    expect(renderCertificateArtifact).toHaveBeenCalledOnce();
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("%PDF");
  });
  it("never exposes an old automated approval as a public certificate", async () => {
    vi.mocked(db.getApplicationByIrbNumber).mockResolvedValue({ id: 7, status: "approved", irbNumber: "IRB-TEST-2026-001", humanDecisionByUserId: null, humanDecisionAt: null } as never);
    expect((await fetch(`${await endpoint()}/api/export/public-certificate/IRB-TEST-2026-001`)).status).toBe(404);
    expect(renderCertificateArtifact).not.toHaveBeenCalled();
  });
  it("withholds self-signed decisions from public and private downloads", async () => {
    const invalid = { id: 7, applicantId: 4, status: "approved", irbNumber: "IRB-TEST-2026-001", humanDecisionByUserId: 4, humanDecisionAt: new Date(), approvedAt: new Date() } as never;
    vi.mocked(db.getApplicationByIrbNumber).mockResolvedValue(invalid);
    vi.mocked(db.getApplicationById).mockResolvedValue(invalid);
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 4, role: "user" } as never);
    const origin = await endpoint();
    expect((await fetch(origin + "/api/export/public-certificate/IRB-TEST-2026-001")).status).toBe(404);
    expect((await fetch(origin + "/api/export/certificate/7")).status).toBe(409);
    expect(renderCertificateArtifact).not.toHaveBeenCalled();
  });
  it("requires authentication to generate documents from supplied answers", async () => {
    const response = await fetch(`${await endpoint()}/api/export/format/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: "informed-consent", format: "pdf", answers: {} }) });
    expect(response.status).toBe(401);
  });
  it("rejects non-integer IDs before fetching a confidential application", async () => {
    const response = await fetch(`${await endpoint()}/api/export/application/7junk`);
    expect(response.status).toBe(400);
    expect(db.getApplicationById).not.toHaveBeenCalled();
  });
});
