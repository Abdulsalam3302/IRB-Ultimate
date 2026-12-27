import { describe, expect, it } from "vitest";
import { renderCertificateHtml } from "./certificateV2";
import type { Application } from "../drizzle/schema";

function fakeApp(over: Partial<Application> = {}): Application {
  return {
    id: 1,
    applicantId: 2,
    irbNumber: "IRB-SA-2026-00123",
    status: "approved",
    humanDecisionByUserId: 7,
    humanDecisionAt: new Date("2026-05-22T10:54:30Z"),
    researchType: "clinical_trial",
    irbCategory: "full_board",
    principalInvestigator: "Dr. Real PI",
    piInstitution: "Test University",
    piDepartment: "Cardiology",
    fundingSource: "Acme Pharma Grant 42",
    stage1AiScore: 88,
    stage2AiScore: 91,
    approvedAt: new Date("2026-05-22T10:54:30Z"),
    ...(over as object),
  } as unknown as Application;
}

describe("certificate security", () => {
  it("escapes a malicious applicant name (stored XSS)", () => {
    const html = renderCertificateHtml({
      app: fakeApp(),
      applicantName: '<script>alert(1)</script>',
      applicantEmail: null,
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("redacts email, department, funding and AI scores on the public certificate", () => {
    const html = renderCertificateHtml({
      app: fakeApp(),
      applicantName: "Dr. Real PI",
      applicantEmail: "secret.applicant@hospital.sa",
      redactForPublic: true,
    });
    expect(html).not.toContain("secret.applicant@hospital.sa");
    expect(html).not.toContain("Acme Pharma Grant 42");
    expect(html).not.toContain("Cardiology");
    // The internal AI score numbers must not appear in the score panel.
    expect(html).not.toMatch(/class="n">\s*88\s*</);
    expect(html).not.toMatch(/class="n">\s*91\s*</);
  });

  it("keeps full detail on the internal (non-public) certificate", () => {
    const html = renderCertificateHtml({
      app: fakeApp(),
      applicantName: "Dr. Real PI",
      applicantEmail: "applicant@hospital.sa",
      redactForPublic: false,
    });
    expect(html).toContain("applicant@hospital.sa");
    expect(html).toContain("Cardiology");
  });

  it("stamps REJECTED (with Arabic رفض) on rejected certificates", () => {
    const html = renderCertificateHtml({
      app: fakeApp({ status: "rejected", rejectionReason: "Insufficient consent" }),
      applicantName: "Dr. Real PI",
      applicantEmail: null,
    });
    expect(html).toContain("REJECTED · رفض الطلب");
    expect(html).toContain("رفض");
    expect(html).toContain("Insufficient consent");
    expect(html).toContain("REJECTED");
    expect(html).not.toContain("<script>");
  });

  it("stamps RETRACTED (with Arabic سحب) on retracted certificates", () => {
    const html = renderCertificateHtml({
      app: fakeApp({ status: "retracted", retractedByUserId: 9, retractedAt: new Date("2026-06-01T00:00:00Z"), retractionReason: "Safety signal" }),
      applicantName: "Dr. Real PI",
      applicantEmail: null,
    });
    expect(html).toContain("RETRACTED · سحب الموافقة");
    expect(html).toContain("سحب");
    expect(html).toContain("Safety signal");
  });

  it("treats approved, rejected, and retracted as certificate-eligible", async () => {
    const { isCertificateEligibleStatus } = await import("./certificateV2");
    expect(isCertificateEligibleStatus("approved")).toBe(true);
    expect(isCertificateEligibleStatus("rejected")).toBe(true);
    expect(isCertificateEligibleStatus("retracted")).toBe(true);
    expect(isCertificateEligibleStatus("draft")).toBe(false);
    expect(isCertificateEligibleStatus("under_review")).toBe(false);
  });

  it("states how the decision was made and never claims a meeting, signature or accreditation", () => {
    const render = (over: Partial<Application>, redactForPublic = false) =>
      renderCertificateHtml({ app: fakeApp(over), applicantName: null, applicantEmail: null, redactForPublic });
    const direct = { decisionMethod: "administrator", decisionSignerName: "Dr <b>Signer</b>", decisionCommittee: "Synthetic Committee" };
    const html = render(direct);
    for (const text of ["Direct decision by one authorized administrator", "قرار مباشر من مسؤول مخوّل واحد", "Synthetic Committee", "Dr &lt;b&gt;Signer&lt;/b&gt;",
      "Full board level. No committee meeting is recorded.", "may audit this decision", "no handwritten signature", "Not an NCBE accreditation", "(Riyadh\u00a0time)"])
      expect(html).toContain(text);
    expect(html).not.toMatch(/signed (?:minutes|resolution)|quorum|accredited by/i);
    expect(render({ ...direct, decisionMethod: "two_members", irbCategory: "exempt" })).toContain("Agreement of two committee members");
    expect(render({ ...direct, decisionMethod: "committee_minutes" })).not.toContain("No committee meeting");
    const shared = render(direct, true);
    expect(shared).toContain("Synthetic Committee");
    expect(shared).toContain("Direct decision by one authorized administrator");
    expect(shared).not.toMatch(/Signer|Full board|Dr\. Real PI/);
  });

  it("leaves out committee, method and signer when an older record has none", () => {
    const html = renderCertificateHtml({ app: fakeApp(), applicantName: null, applicantEmail: null });
    expect(html).not.toMatch(/Issuing committee|How it was decided|Decided by|No committee meeting|null|undefined/);
    expect(html).toContain("Approval date");
  });

  it("HTML fallback still renders QR and stamps without Playwright", () => {
    const html = renderCertificateHtml({
      app: fakeApp({ status: "approved" }),
      applicantName: "Dr. Real PI",
      applicantEmail: null,
    });
    expect(html.toLowerCase()).not.toContain("certificate generation failed");
    expect(html).toMatch(/<svg/i);
    expect(html).toContain("IRB-SA-2026-00123");
  });
});
