import { afterEach, describe, expect, it, vi } from "vitest";
import { inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { buildInspectorZip, renderApplicationHtml } from "./applicationExport";
import { inspectUploadArchive } from "./services/uploadArchiveGuard";
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn().mockRejectedValue(new Error("offline-test")), safeJsonParse: JSON.parse }));
import { renderCertificateDocx, renderCertificateHtml } from "./certificateV2";
import { invokeLLM } from "./_core/llm";
import { fallbackContent, generateSnihProposalDocx } from "./snihProposalExport";
import type { Application } from "../drizzle/schema";
import { emptyStudyProfile, studyLabel, type StudyProfile } from "../shared/studyProfile";
function app(overrides: Partial<Application> = {}): Application {
  const fields = ["researchObjectives", "methodology", "sampleSize", "targetPopulation", "inclusionCriteria", "exclusionCriteria", "dataCollectionMethods", "informedConsentProcess", "riskAssessment", "benefitAssessment", "confidentialityMeasures"];
  return { ...Object.fromEntries(fields.map(f => [f, `Applicant supplied ${f}`])), id: 5, applicantId: 2, humanDecisionByUserId: 7, humanDecisionAt: new Date("2026-01-02T03:04:05Z"), status: "approved", irbNumber: "IRB-SA-2026-00123", approvedAt: new Date("2026-01-02T03:04:05Z"), researchTitle: "Study & Arabic دراسة", principalInvestigator: "PI verified name", piInstitution: "Institution", ...overrides } as Application;
}
function zipText(buffer: Buffer, name: string): string {
  for (let i = 0; i < buffer.length - 46; i++) {
    if (buffer.readUInt32LE(i) !== 0x02014b50) continue;
    const nameLength = buffer.readUInt16LE(i + 28);
    if (buffer.subarray(i + 46, i + 46 + nameLength).toString() !== name) continue;
    const local = buffer.readUInt32LE(i + 42);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + buffer.readUInt32LE(i + 20));
    return (buffer.readUInt16LE(i + 10) === 8 ? inflateRawSync(data) : data).toString();
  }
  throw new Error(`ZIP member missing: ${name}`);
}
describe("truthful generated documents", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
  it("maps site, location and investigator facts to private exports only", async () => {
    const profile: StudyProfile = {
      sector: "Synthetic sector", specialty: "Synthetic discipline", piQualification: "Synthetic degree",
      scope: "international",
      sites: [
        { name: "Site <A> & العربية", city: "Jeddah", region: "Makkah", country: "Saudi Arabia",
          role: "both", source: "Local archive", access: "authorized", reference: "A-PRIVATE" },
        { name: "Site B", city: "Toronto", region: "Ontario", country: "Canada",
          role: "data", source: "External archive", access: "pending", reference: "" },
      ],
    };
    const record = app({ studyProfileJson: JSON.stringify(profile) });
    const html = renderApplicationHtml({ app: record, authors: [], audit: null });
    const zip = await buffer(buildInspectorZip({ app: record, authors: [], audit: [] }).stream);
    vi.stubEnv("AI_ENABLED", "1");
    vi.mocked(invokeLLM).mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({
      abstract: "Draft text", piQualification: "Invented degree", sites: [{ name: "Invented site" }],
    }) } }] } as never);
    const draft = zipText(await generateSnihProposalDocx(record, { aiReserved: true }), "word/document.xml");
    const offline = zipText(await generateSnihProposalDocx(record), "word/document.xml");
    for (const text of [html, zipText(zip, "application.html"), draft, offline]) {
      for (const field of [profile.sector, profile.specialty, profile.piQualification, studyLabel("scope", profile.scope, false),
        "Site &lt;A&gt; &amp; العربية", "Jeddah, Makkah, Saudi Arabia", "Toronto, Ontario, Canada",
        "Local archive", "External archive", "A-PRIVATE", studyLabel("role", "data", false), studyLabel("access", "pending", false)])
        expect(text).toContain(field);
      expect(text.indexOf("A-PRIVATE")).toBeLessThan(text.indexOf("Site B"));
      expect(text).not.toMatch(/<A>|Invented degree|Invented site/);
    }
    expect(invokeLLM).toHaveBeenCalledTimes(1);
    const cert = { app: record, applicantName: null, applicantEmail: null, redactForPublic: true };
    for (const text of [JSON.stringify(vi.mocked(invokeLLM).mock.calls), zipText(zip, "decision.html"),
      zipText(zip, "manifest.json"), renderCertificateHtml(cert), zipText(await renderCertificateDocx(cert), "word/document.xml")]) {
      expect(text).not.toMatch(/Synthetic sector|Synthetic discipline|Synthetic degree|A-PRIVATE|Jeddah|Toronto|Local archive|External archive/);
    }
  });
  it("does not invent profile details for legacy or damaged submissions", async () => {
    for (const studyProfileJson of [null, "{broken", JSON.stringify(emptyStudyProfile())]) {
      const record = app({ studyProfileJson });
      const html = renderApplicationHtml({ app: record, authors: [], audit: null });
      const xml = zipText(await generateSnihProposalDocx(record), "word/document.xml");
      for (const text of [html, xml]) {
        expect(text).toContain("Applicant supplied methodology");
        expect(text).not.toMatch(/PI qualification|Geographic scope|Site name|\{broken/);
      }
    }
  });
  it("keeps a conduct-only site separate from the source on a partially completed draft", async () => {
    const profile = emptyStudyProfile();
    profile.specialty = "Population health";
    Object.assign(profile.sites[0], { name: "University", role: "conduct", source: "Former source" });
    const record = app({ status: "draft", studyProfileJson: JSON.stringify(profile) });
    const html = renderApplicationHtml({ app: record, authors: [], audit: null });
    const xml = zipText(await generateSnihProposalDocx(record), "word/document.xml");
    for (const text of [html, xml]) {
      expect(text).toContain("Study conduct only");
      expect(text).toContain("Population health");
      expect(text).not.toMatch(/Former source|PI qualification/);
    }
  });
  it("never renders a draft, absent approval date, or invalid date as approved", () => {
    for (const override of [{ status: "draft" }, { approvedAt: null }, { approvedAt: new Date(NaN) }, { irbNumber: null }, { humanDecisionByUserId: null }, { humanDecisionAt: null }, { humanDecisionByUserId: 2 }, { status: "retracted", retractedAt: null }, { status: "retracted", retractedByUserId: 9, retractedAt: new Date(0) }, { status: "retracted", retractedByUserId: 2, retractedAt: new Date("2026-01-08") }, { status: "retracted", retractedAt: new Date("2026-01-08") }, { irbNumber: "../invalid" }]) {
      expect(() => renderCertificateHtml({ app: app(override as never), applicantName: null, applicantEmail: null })).toThrow();
    }
  });
  it("includes the actual research title and never recursively substitutes applicant tokens", () => {
    const html = renderCertificateHtml({ app: app({ researchTitle: "University {{STATUS_LABEL}} <script>alert(1)</script>" }), applicantName: "Name", applicantEmail: null });
    expect(html).toContain("University {{STATUS_LABEL}}");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });
  it("makes rejection a non-approval notice without an invented approval date", () => {
    const html = renderCertificateHtml({ app: app({ status: "rejected", approvedAt: null, irbNumber: null }), applicantName: null, applicantEmail: null });
    expect(html).toContain("No authorization to conduct");
    expect(html).toContain("no approval recorded");
    expect(html).not.toContain("Approved · Active");
    expect(html).toContain("2 January 2026, 06:04 (Riyadh\u00a0time)");
    expect(html).toContain("/auth?next=%2Fapplication%2F5");
    expect(html).not.toContain("/verify/APPLICATION-");
  });
  it("does not publish a stale approval number or approval timestamp on a rejection letter", () => {
    const html = renderCertificateHtml({ app: app({ status: "permanently_rejected", approvedAt: new Date("2025-12-31") }), applicantName: null, applicantEmail: null });
    expect(html).not.toContain("IRB-SA-2026-00123");
    expect(html).not.toMatch(/2025-12-31|31 December 2025/);
    expect(html).toContain("APPLICATION-5");
  });
  it("excludes stale IRB numbers and internal AI scores from application summaries", () => {
    for (const status of ["draft", "rejected", "permanently_rejected", "approved"] as const) {
      const html = renderApplicationHtml({ app: app({ status, humanDecisionByUserId: null, stage1AiScore: 77 }), authors: [], audit: null });
      expect(html).not.toContain("IRB-SA-2026-00123");
      expect(html).not.toContain("AI Compliance");
    }
  });
  it.each(["approved", "retracted"] as const)("restricts %s verification extracts to decision metadata", async status => {
    const data = {
      app: app({
        ...(status === "retracted" ? { status, retractedByUserId: 9, retractedAt: new Date("2026-01-08") } : {}),
        researchTitle: "Private study", principalInvestigator: "Private investigator",
        piInstitution: "Private institution", researchType: "clinical_trial", irbCategory: "full_board",
      }),
      applicantName: "Private account", applicantEmail: null,
    };
    for (const redactForPublic of [true, false]) {
      const record = { ...data, redactForPublic };
      const xml = zipText(await renderCertificateDocx(record), "word/document.xml");
      for (const text of [renderCertificateHtml(record), xml]) {
        expect(text).toContain("IRB-SA-2026-00123");
        expect(text).toContain(status.toUpperCase());
        expect(text).toContain("National Committee of BioEthics (NCBE) may audit this decision");
        for (const field of ["Private study", "Private investigator", "Private institution", "Clinical Trial", "Full board", "Private account"]) {
          expect(text.includes(field)).toBe(!redactForPublic);
        }
      }
    }
  });
  it("omits sensitive reasons and account details from public retraction copies", async () => {
    const data = { app: app({ status: "retracted", retractedByUserId: 9, retractedAt: new Date("2026-01-08T18:05:00Z"), retractionReason: "patient private adverse event", piDepartment: "private department", fundingSource: "private funding" }), applicantName: "private account", applicantEmail: "secret@example.com", redactForPublic: true };
    const html = renderCertificateHtml(data);
    const docx = zipText(await renderCertificateDocx(data), "word/document.xml");
    for (const text of [html, docx]) for (const secret of ["patient private", "private department", "private funding", "private account", "secret@example.com"]) expect(text).not.toContain(secret);
    expect(docx).toContain("RETRACTED");
    expect(docx).toContain("Withdrawn, no longer valid");
    for (const text of [html, docx]) expect(text).toContain("8 January 2026, 21:05 (Riyadh\u00a0time)");
    expect(docx).toContain("w:drawing");
    expect(docx).toContain("سُحبت الموافقة");
  });
  it.each([true, false])("streams real, fully indexed inspector ZIP files with decision eligibility %s", async eligible => {
    const {stream} = buildInspectorZip({
      app: app(eligible ? {} : { humanDecisionByUserId: null }), authors: [],
      audit: [{ action: "synthetic_review", details: '=1+2,"العربية"', actorRole: "senior", userId: 8, createdAt: new Date() }],
    });
    const zip = await buffer(stream);
    const manifest = JSON.parse(zipText(zip, "manifest.json"));
    const names = ["application.html", "audit-log.csv", ...(eligible ? ["decision.html"] : []), "README.txt"];
    expect(inspectUploadArchive(zip).entries).toBe(names.length + 1);
    expect(manifest.contents).toEqual(names.map(path => {
      const content = zipText(zip, path);
      return { path, bytes: Buffer.byteLength(content), sha256: createHash("sha256").update(content).digest("hex") };
    }));
    expect(zipText(zip, "audit-log.csv")).toContain(`"'=1+2,""العربية""","senior","8"`);
    if (eligible) expect(zipText(zip, "decision.html")).toContain("/verify/IRB-SA-2026-00123");
    else expect(zipText(zip, "application.html")).toContain("Independent committee verification required");
  });
  it("never turns an AI outage into an invented budget, commitment, or evidence base", async () => {
    const content = fallbackContent(app());
    expect(content.budget.total).toBe("Not provided");
    expect(content.team[0].commitment).toBe("Not provided");
    expect(content.references).toEqual(["No verified references supplied. Add and verify primary sources before submission."]);
    vi.stubEnv("AI_ENABLED", "1");
    const xml = zipText(await generateSnihProposalDocx(app(), { aiReserved: true }), "word/document.xml");
    expect(invokeLLM).toHaveBeenCalledTimes(1);
    expect(xml).toContain("DRAFT — NOT FOR SUBMISSION");
    expect(xml).toContain("AI unavailable — source-only draft");
    expect(xml).toContain("Applicant supplied methodology");
    expect(xml).not.toContain("250,000");
    expect(xml).not.toContain("30% FTE");
    expect(xml).not.toContain("Externally funded");
    expect(xml).not.toContain("IRB-SA-2026-00123");
  });
  it("preserves the applicant's actual funding declaration and Arabic text, removing invalid XML characters", async () => {
    const xml = zipText(await generateSnihProposalDocx(app({ fundingSource: "Self-funded\u0000\u202e — تمويل ذاتي" })), "word/document.xml");
    expect(invokeLLM).not.toHaveBeenCalled();
    expect(xml).toContain("Applicant-reported funding source: Self-funded — تمويل ذاتي");
    expect(xml).not.toContain("Externally funded");
    expect(xml).not.toContain("modest direct costs");
  });
  it("keeps a usable AI narrative separate from source-only methods, personnel, costs and references", async () => {
    vi.stubEnv("AI_ENABLED", "1");
    vi.mocked(invokeLLM).mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({
      abstract: "Synthetic summary", methodology: "invented methods", references: ["invented source"],
      team: [{ name: "invented person" }], budget: { total: "invented cost" },
    }) } }] } as never);
    const xml = zipText(await generateSnihProposalDocx(app(), { aiReserved: true }), "word/document.xml");
    expect(invokeLLM).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 24_000 }));
    expect(xml).toContain("[AI DRAFT — verify against source application] Synthetic summary");
    expect(xml).toContain("Applicant supplied methodology");
    expect(xml).not.toMatch(/invented (methods|source|person|cost)/);
  });
});
