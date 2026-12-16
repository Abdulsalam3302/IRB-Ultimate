import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import QRCode from "qrcode";
import type { Application } from "../drizzle/schema";
import { storagePut } from "./storage";
import { PLATFORM, BRAND } from "@shared/branding";
import { backupCertificateArtifact } from "./services/certificateBackup";
import { documentText } from "./_core/documentText";

const __dir = dirname(fileURLToPath(import.meta.url));
const escapeHtml = (value: unknown): string => documentText(value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export interface CertData {
  app: Application;
  applicantName: string | null;
  applicantEmail: string | null;
  redactForPublic?: boolean;
}

export const CERTIFICATE_ELIGIBLE_STATUSES = ["approved", "rejected", "retracted", "permanently_rejected"] as const;
export function isCertificateEligibleStatus(status: string | null | undefined): boolean {
  return (CERTIFICATE_ELIGIBLE_STATUSES as readonly string[]).includes(String(status ?? ""));
}

function verifyBaseUrl(): string {
  const configured = process.env.PUBLIC_SITE_URL || process.env.VITE_PUBLIC_SITE_URL;
  if (!configured && process.env.NODE_ENV === "production") throw new Error("A canonical PUBLIC_SITE_URL is required for certificate verification");
  const url = new URL(configured || "http://localhost:3000");
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) {
    throw new Error("Invalid certificate verification origin");
  }
  return url.origin;
}

const utc = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ") + " UTC";

/** Defense in depth at every rendering boundary, including queued mail. The
 * institutional appointment and minutes are checked at decision time.
 */
export function hasDecisionProvenance(app: Application): boolean {
  if (!isCertificateEligibleStatus(app.status) || !Number.isSafeInteger(app.id) || app.id < 1 ||
      !Number.isSafeInteger(app.applicantId) || app.applicantId < 1 ||
      !Number.isSafeInteger(app.humanDecisionByUserId) || (app.humanDecisionByUserId ?? 0) <= 0 ||
      app.humanDecisionByUserId === app.applicantId || !app.humanDecisionAt ||
      !Number.isFinite(new Date(app.humanDecisionAt).getTime())) return false;
  if (app.status === "rejected" || app.status === "permanently_rejected") return true;
  if (!app.irbNumber || !/^[A-Za-z0-9-]{6,64}$/.test(app.irbNumber) ||
      !app.approvedAt || !Number.isFinite(new Date(app.approvedAt).getTime())) return false;
  if (app.status === "retracted") {
    return Number.isSafeInteger(app.retractedByUserId) && (app.retractedByUserId ?? 0) > 0
      && app.retractedByUserId !== app.applicantId && Boolean(app.retractedAt &&
        new Date(app.retractedAt) >= new Date(app.approvedAt) &&
        new Date(app.retractedAt) >= new Date(app.humanDecisionAt));
  }
  return !app.retractedAt && !app.retractedByUserId;
}

function certificateRecord(data: CertData) {
  const { app, redactForPublic } = data;
  if (!isCertificateEligibleStatus(app.status)) throw new Error("A recorded final decision is required before generating a decision document");
  if (!hasDecisionProvenance(app)) {
    throw new Error("Verified human decision provenance is required; legacy automated approvals need committee review");
  }
  const rejected = app.status === "rejected" || app.status === "permanently_rejected";
  const retracted = app.status === "retracted";
  const number = rejected ? `APPLICATION-${app.id}` : app.irbNumber!;
  const date = rejected ? "Not applicable — no approval recorded" : utc(new Date(app.approvedAt!));
  const decisionDate = utc(new Date(retracted ? app.retractedAt! : app.humanDecisionAt!));
  const status = retracted ? "RETRACTED" : rejected ? "REJECTED" : "APPROVED";
  const reason = redactForPublic ? "" : retracted ? app.retractionReason : rejected ? app.rejectionReason : "";
  return {
    number, date, status, reason, decisionDate,
    title: retracted ? "Withdrawal extract" : rejected ? "Rejection extract" : "Approval extract",
    statusLabel: retracted ? "RETRACTED · سحب الموافقة" : rejected ? "REJECTED · رفض الطلب" : "APPROVED · موافقة مسجّلة",
    standing: retracted ? "Retracted · Inactive" : rejected ? "Rejected · No approval" : "Approval recorded — confirm validity with the committee",
    notice: retracted ? "The previously recorded approval has been withdrawn. This notice does not authorize research activity."
      : rejected ? "The application was rejected. No authorization to conduct the proposed research is conferred by this document."
      : "This number matches a recorded approval. Confirm the protocol, conditions and validity period with the issuing committee before relying on this extract.",
    noticeAr: retracted ? "سُحبت الموافقة السابقة. لا يجيز هذا الإشعار مواصلة البحث."
      : rejected ? "رُفض الطلب. لا يجيز هذا الإشعار إجراء البحث. سجّل الدخول لمراجعة أسباب الرفض وخيارات الاعتراض."
      : "يطابق الرقم قرار موافقة مسجّلاً. تحقّق من البروتوكول وشروط القرار ومدة سريانه لدى اللجنة المصدرة قبل الاعتماد عليه.",
    validity: rejected ? "Sign in to review the recorded reasons and available appeal options."
      : "No expiry date is inferred by this platform. Confirm the approved duration, renewal requirements, and decision conditions in the authorized committee record.",
    packetNotice: "Request the signed resolution and its annexes from the issuing committee.",
    packetNoticeAr: "لطلب القرار الموقّع ومرفقاته، تواصل مع اللجنة المصدرة.",
    verificationLabel: rejected ? "Sign in to view the private decision" : "Check the decision record",
    verificationNote: rejected ? "Rejections are private. Only authorized accounts can view this record."
      : "Scan the code to check the recorded status and dates. The public lookup omits study and investigator details.",
    verifyUrl: rejected
      ? `${verifyBaseUrl()}/auth?next=${encodeURIComponent(`/application/${app.id}`)}`
      : `${verifyBaseUrl()}/verify/${encodeURIComponent(number)}`,
  };
}

function qrSvg(url: string): string {
  // Failure is explicit: a decorative image must never masquerade as a QR code.
  const qr = QRCode.create(url, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (qr.modules.data[y * size + x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 8} ${size + 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${path}" fill="#174d39"/></svg>`;
}

// HTML (including the PDF source) and DOCX share one disclosure boundary.
// A reference number alone conveys no permission to identify a protocol.
function privateDecisionRows(data: CertData): Array<[string, string | null | undefined]> {
  if (data.redactForPublic) return [];
  const { app } = data;
  return [
    ["Research title", app.researchTitle], ["Principal investigator", app.principalInvestigator],
    ["Investigator institution", app.piInstitution], ["Department", app.piDepartment],
    ["Study type", app.researchType?.replace(/_/g, " ")], ["Review category", app.irbCategory?.replace(/_/g, " ")],
    ["Funding source", app.fundingSource], ["Applicant", data.applicantName], ["Applicant email", data.applicantEmail],
  ];
}

export function renderCertificateHtml(data: CertData): string {
  const record = certificateRecord(data);
  const rows = privateDecisionRows(data).filter(([, value]) => value);
  const replacements: Record<string, string> = {
    DOCUMENT_TITLE: escapeHtml(record.title), PLATFORM_NAME: escapeHtml(PLATFORM.nameEn),
    IRB_NUMBER: escapeHtml(record.number), STATUS_COLOR: record.status === "APPROVED" ? "#174d39" : "#991b1b",
    STATUS_LABEL: escapeHtml(record.statusLabel),
    INTERNAL_ROWS: rows.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td dir="auto">${escapeHtml(value)}</td></tr>`).join(""),
    PACKET_NOTICE: escapeHtml(record.packetNotice), PACKET_NOTICE_AR: escapeHtml(record.packetNoticeAr),
    APPROVAL_DATE: escapeHtml(record.date), DECISION_DATE: escapeHtml(record.decisionDate),
    DECISION_LABEL: record.status === "RETRACTED" ? "Retraction date" : "Decision date",
    STANDING: escapeHtml(record.standing), DECISION_NOTICE_AR: escapeHtml(record.noticeAr),
    VERIFY_LABEL: escapeHtml(record.verificationLabel), VERIFY_NOTE: escapeHtml(record.verificationNote),
    DECISION_NOTICE: escapeHtml(record.notice), VALIDITY_NOTICE: escapeHtml(record.validity),
    REASON: record.reason ? `<p dir="auto" class="reason">${escapeHtml(record.reason)}</p>` : "",
    QR_SVG: qrSvg(record.verifyUrl), VERIFY_URL: escapeHtml(record.verifyUrl),
    GENERATED_AT: escapeHtml(new Date().toISOString().slice(0, 19).replace("T", " ")),
  };
  // Single pass: applicant text that resembles another template token stays data.
  return readFileSync(join(__dir, "templates", "certificate.html"), "utf8")
    .replace(/\{\{([A-Z_]+)\}\}/g, (_match, key: string) => {
      if (!(key in replacements)) throw new Error(`Unknown certificate template token: ${key}`);
      return replacements[key];
    });
}

let browserPromise: Promise<Browser> | null = null;
async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({ headless: true }).then(browser => {
      browser.once("disconnected", () => { browserPromise = null; });
      return browser;
    });
    browserPromise.catch(() => { browserPromise = null; });
  }
  return browserPromise;
}

export async function renderCertificatePdf(data: CertData): Promise<Buffer> {
  const html = renderCertificateHtml(data);
  const { pdfSemaphore } = await import("./_core/concurrency");
  return pdfSemaphore.run(async () => {
    const browser = await getBrowser();
    const ctx = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
    const timeout = setTimeout(() => { void ctx.close().catch(() => undefined); }, 20000);
    try {
      await ctx.route("**/*", route => route.abort());
      const page = await ctx.newPage();
      await page.setContent(html, { waitUntil: "load", timeout: 15000 });
      return Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true }));
    } finally { clearTimeout(timeout); await ctx.close().catch(() => undefined); }
  });
}

export type CertificateArtifact = { buffer: Buffer; contentType: string; extension: "pdf" | "html" };
export async function renderCertificateArtifact(data: CertData): Promise<CertificateArtifact> {
  // Validate before fallback: invalid decisions are never rendered as approved.
  certificateRecord(data);
  try {
    return { buffer: await renderCertificatePdf(data), contentType: "application/pdf", extension: "pdf" };
  } catch {
    console.warn("[Certificate] PDF renderer unavailable; returning explicitly typed printable HTML");
    return { buffer: Buffer.from(renderCertificateHtml(data), "utf8"), contentType: "text/html; charset=utf-8", extension: "html" };
  }
}

export async function generateAndStoreCertificatePdf(data: CertData): Promise<string> {
  const artifact = await renderCertificateArtifact({ ...data, redactForPublic: true });
  const key = `certificates/${(data.app.irbNumber || `app-${data.app.id}`).replace(/[^a-zA-Z0-9_-]/g, "-")}-${Date.now()}.${artifact.extension}`;
  const { url } = await storagePut(key, artifact.buffer, artifact.contentType);
  await backupCertificateArtifact(key, artifact.buffer, artifact.contentType).catch(() => {
    console.warn("[Certificate] backup copy failed; stored primary artifact retained");
  });
  return url;
}

export async function renderCertificateDocx(data: CertData): Promise<Buffer> {
  const { Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel, BorderStyle } = await import("docx");
  const record = certificateRecord(data);
  const qr = await QRCode.toBuffer(record.verifyUrl, { errorCorrectionLevel: "M", width: 420, margin: 4 });
  const entries: Array<[string, unknown]> = [
    ["Recorded status", record.standing], ["IRB number / record", record.number],
    ...privateDecisionRows(data),
    ["Recorded approval date", record.date],
    [record.status === "RETRACTED" ? "Retraction date" : "Decision date", record.decisionDate],
  ];
  const green = BRAND.forest.slice(1);
  const doc = new Document({
    creator: PLATFORM.nameEn, title: record.title,
    styles: { default: { document: { run: { font: "Arial", size: 21, color: "18382D" }, paragraph: { spacing: { after: 100, line: 280 } } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 950, bottom: 950, left: 1050, right: 1050 } } }, children: [
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: `${PLATFORM.nameEn} — ${record.title}`, bold: true, color: green, size: 32 })] }),
    new Paragraph({ children: [new TextRun({ text: record.statusLabel, bold: true, size: 27, color: record.status === "APPROVED" ? green : "991B1B" })],
      spacing: { after: 225 }, border: { bottom: { style: BorderStyle.SINGLE, size: 10, space: 7, color: green } } }),
    ...entries.filter(([, value]) => value != null && value !== "").map(([key, value]) => new Paragraph({ children: [
      new TextRun({ text: key + "  ", bold: true, color: green }),
      new TextRun(documentText(value)),
    ] })),
    new Paragraph(record.notice), ...(record.reason ? [new Paragraph(documentText(record.reason))] : []),
    new Paragraph({ bidirectional: true, children: [new TextRun({ text: record.noticeAr, rightToLeft: true })] }),
    new Paragraph(record.validity), new Paragraph(record.packetNotice),
    new Paragraph({ bidirectional: true, children: [new TextRun({ text: record.packetNoticeAr, rightToLeft: true })] }),
    new Paragraph({ keepNext: true, children: [new TextRun({ text: record.verificationLabel + "  ", bold: true }), new TextRun({ text: record.verifyUrl, size: 19 })] }),
    new Paragraph({ keepNext: true, children: [new ImageRun({ type: "png", data: qr, transformation: { width: 116, height: 116 } })] }),
    new Paragraph({ children: [new TextRun({ text: "AI analyses are advisory. This platform record carries no handwritten or cryptographic signature and makes no claim of government accreditation.", size: 18, color: "57655F" })] }),
  ] }] });
  return Buffer.from(await Packer.toBuffer(doc));
}
