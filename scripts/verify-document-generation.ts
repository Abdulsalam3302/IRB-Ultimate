// Run with NODE_ENV=test pnpm exec tsx scripts/verify-document-generation.ts.
// Synthetic fixtures only. No live application data, storage writes, model or network calls.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { chromium } from "playwright";
import { renderCertificatePdf, renderCertificateHtml, renderCertificateDocx } from "../server/certificateV2";
import { renderResourcePdf, renderResourceDocx } from "../server/_core/resourceExport";
import { buildInspectorZip } from "../server/applicationExport";
import { generateSnihProposalDocx } from "../server/snihProposalExport";
import { RESOURCES } from "../shared/resources";
import type { Application } from "../drizzle/schema";

async function main() {
  assert.equal(process.env.NODE_ENV, "test");
  process.env.PUBLIC_SITE_URL = "https://synthetic.example.invalid";
  process.env.AI_ENABLED = "0";
  const dir = await mkdtemp(join(tmpdir(), "irb-generation-validation-"));
  const records: { filename: string; bytes: number; sha256: string }[] = [];
  const member = (file: string, name: string) => execFileSync("unzip", ["-p", file, name]);
  const members = (file: string) => execFileSync("unzip", ["-Z1", file]).toString().trim().split("\n");
  const write = async (filename: string, bytes: Buffer) => {
    const path = join(dir, filename);
    await writeFile(path, bytes, { mode: 0o600 });
    records.push({ filename, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    if (filename.endsWith(".pdf")) {
      assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
      assert.match(bytes.subarray(-20).toString(), /%%EOF\s*$/);
      assert.ok(bytes.length > 10_000);
      return execFileSync("pdftotext", [path, "-"]).toString();
    }
    execFileSync("unzip", ["-tq", path]);
    return filename.endsWith(".docx") ? member(path, "word/document.xml").toString() : path;
  };
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 1200 }, javaScriptEnabled: false, serviceWorkers: "block" });
    await ctx.route("**/*", route => route.abort());
    const page = await ctx.newPage();
    for (const status of ["approved", "rejected", "permanently_rejected", "retracted"] as const) {
      const rejected = status.endsWith("rejected");
      const retracted = status === "retracted";
      const name = status === "approved" ? "certificate" : status;
      const app = {
        id: 1, applicantId: 4, humanDecisionByUserId: 7, humanDecisionAt: new Date("2026-09-05T00:00:00Z"), status,
        irbNumber: rejected ? null : "IRB-TEST-2026-001", approvedAt: rejected ? null : new Date("2026-09-05T00:00:00Z"),
        retractedAt: retracted ? new Date("2026-09-07T00:00:00Z") : null,
        retractedByUserId: retracted ? 9 : null,
        researchTitle: "SYNTHETIC TEST ONLY — Observational protocol / دراسة رصدية تجريبية",
        principalInvestigator: "Synthetic Test Investigator", piInstitution: "Synthetic Test Institution",
        decisionMethod: "administrator", decisionSignerName: "Synthetic Signer", decisionCommittee: "Synthetic Committee",
        researchType: "observational", irbCategory: "full_board", submissionCount: status === "permanently_rejected" ? 2 : 1,
        rejectionReason: rejected ? "Synthetic private rejection reason — سبب الرفض التجريبي" : null,
        retractionReason: retracted ? "Synthetic private withdrawal reason — سبب السحب التجريبي" : null,
      } as Application;
      const data = { app, applicantName: "Synthetic Test", applicantEmail: "test@example.invalid", redactForPublic: !rejected };
      const html = renderCertificateHtml(data);
      const expected = rejected ? "/auth?next=%2Fapplication%2F1" : "/verify/IRB-TEST-2026-001";
      assert.ok(html.includes(expected));
      await page.setContent(html);
      await page.screenshot({ path: join(dir, name + ".png"), fullPage: true });
      const text = await write(name + ".pdf", await renderCertificatePdf(data));
      const xml = await write(name + ".docx", await renderCertificateDocx(data));
      for (const source of [text, xml]) {
        assert.ok(source.includes(rejected ? "REJECTED" : status.toUpperCase()));
        if (data.redactForPublic) {
          assert.doesNotMatch(source, /SYNTHETIC TEST ONLY|Synthetic Test Investigator|Synthetic Test Institution|Observational protocol|full board|Synthetic Signer/i);
        } else {
          assert.match(source, /SYNTHETIC TEST ONLY/);
        }
        assert.match(source.replace(/\s+/g, " "), /may audit this decision/);
        assert.match(source, /Synthetic Committee/);
        assert.match(source, /[\u0600-\u06ff]/);
        assert.ok(source.includes(expected));
        assert.ok(source.includes(retracted ? "7 September 2026, 03:00" : "5 September 2026, 03:00"));
        if (!rejected) assert.doesNotMatch(source, /test@example.invalid|private withdrawal/);
      }
      assert.ok(members(join(dir, name + ".docx")).some(entry => /^word\/media\/.+\.png$/.test(entry)));
      const zip = buildInspectorZip({ ...data, authors: [], audit: [
        { action: "synthetic", details: "فحص تجريبي", actorRole: "senior", userId: 7, createdAt: app.humanDecisionAt! },
      ] });
      const file = await write(name + ".zip", await buffer(zip.stream));
      const manifest = JSON.parse(member(file, "manifest.json").toString()) as {
        application: { status: string; decisionRecordAvailable: boolean };
        contents: Array<{ path: string; bytes: number; sha256: string }>;
      };
      assert.equal(manifest.application.status, status);
      assert.ok(manifest.application.decisionRecordAvailable);
      assert.deepEqual(manifest.contents.map(entry => entry.path).sort(), members(file).filter(entry => entry !== "manifest.json").sort());
      for (const entry of manifest.contents) {
        const bytes = member(file, entry.path);
        assert.equal(bytes.length, entry.bytes);
        assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256);
      }
    }
  } finally {
    await browser.close();
  }
  for (const item of RESOURCES) for (const lang of ["en", "ar"] as const) {
    const consent = item.slug === "informed-consent";
    const opts = { item, lang, mode: consent ? "generated" as const : "blank" as const,
      prefill: { study_title: lang === "ar" ? "دراسة تجريبية" : "Synthetic study" } };
    const name = (consent ? "consent" : item.slug) + "-" + lang;
    const text = await write(name + ".pdf", await renderResourcePdf(opts));
    const xml = await write(name + ".docx", await renderResourceDocx(opts));
    assert.ok(xml.includes(lang === "ar" ? item.titleAr : item.titleEn));
    assert.match(text, lang === "ar" ? /[\u0600-\u06ff]/ : /[A-Za-z]{4,}/);
    if (consent) assert.ok(xml.includes(opts.prefill.study_title));
  }
  const proposal = await write("proposal.docx", await generateSnihProposalDocx({
    id: 1, status: "draft", researchTitle: "SYNTHETIC TEST ONLY — دراسة تجريبية",
    principalInvestigator: "Synthetic Test Investigator", researchObjectives: "Synthetic objectives",
    methodology: "Synthetic methods", sampleSize: "1", targetPopulation: "Synthetic fixtures only",
    inclusionCriteria: "Synthetic records", exclusionCriteria: "Real data", dataCollectionMethods: "Offline test",
    informedConsentProcess: "Synthetic consent", riskAssessment: "Synthetic risks", benefitAssessment: "Synthetic benefits",
    confidentialityMeasures: "Local fixtures", fundingSource: "Self-funded",
  } as Application));
  assert.match(proposal, /AI unavailable — source-only draft/);
  assert.match(proposal, /Applicant-reported funding source: Self-funded/);
  assert.doesNotMatch(proposal, /Externally funded/);
  const receipt = { checkedAt: new Date().toISOString(), fixture: "synthetic local documents", records };
  await writeFile(join(dir, "receipt.json"), JSON.stringify(receipt, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ dir, files: records.length }));
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
