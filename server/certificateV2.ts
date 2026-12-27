import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import QRCode from "qrcode";
import type { Application } from "../drizzle/schema";
import { storagePut } from "./storage";
import { PLATFORM, BRAND, STAMPED_TICK_SVG } from "@shared/branding";
import { researchTypeLabel, reviewCategoryLabel } from "@shared/applicationLabels";
import { decisionRouteLabel } from "@shared/decisionRoutes";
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

/** Saudi Arabia keeps one time zone all year, so the certificate names it. */
const riyadh = (value: Date | string, ar = false) =>
  new Intl.DateTimeFormat(ar ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", {
    timeZone: "Asia/Riyadh", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(value)).replace(" at ", ", ").replace(/[\u200e\u200f\u061c]/g, "") + (ar ? " (بتوقيت\u00a0الرياض)" : " (Riyadh\u00a0time)");

/** Defense in depth at every rendering boundary, including queued mail. The
 * signer's authority is checked at decision time.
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

type Row = [en: string, ar: string, value: string | null | undefined, valueAr?: string | null];
type Notice = [en: string, ar: string];

/** The path is a level of risk. It must never read as a meeting that did not
 * happen, so a full-board study settled directly says so. */
function reviewPath(app: Application): [string, string] {
  if (app.irbCategory !== "full_board") return [reviewCategoryLabel(app.irbCategory!, false), reviewCategoryLabel(app.irbCategory!, true)];
  return app.decisionMethod && app.decisionMethod !== "committee_minutes"
    ? ["Full board level. No committee meeting is recorded.", "مستوى اللجنة الكاملة. لا يوجد اجتماع لجنة مسجّل."]
    : ["Full board level", "مستوى اللجنة الكاملة"];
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
  // HTML, PDF and DOCX share these rows, so they share one disclosure boundary.
  // A reference number alone conveys no permission to identify a protocol.
  const rows: Row[] = [];
  if (!redactForPublic) {
    rows.push(["Study title", "عنوان الدراسة", app.researchTitle],
      ["Principal investigator", "الباحث الرئيس", app.principalInvestigator],
      ["Institution", "المؤسسة", [app.piInstitution, app.piDepartment].filter(Boolean).join(" · ")],
      ["Applicant", "مقدّم الطلب", [data.applicantName, data.applicantEmail].filter(Boolean).join(" · ")],
      ["Funding", "التمويل", app.fundingSource]);
    if (app.researchType) rows.push(["Study type", "نوع الدراسة", researchTypeLabel(app.researchType, false), researchTypeLabel(app.researchType, true)]);
    if (app.irbCategory) rows.push(["Review path", "مسار المراجعة", ...reviewPath(app)]);
  }
  // Older records have no recorded committee, method or signer. Leave those
  // lines out. Never fill them with a guess.
  rows.push(["Issuing committee", "اللجنة المصدرة", app.decisionCommittee],
    ["How it was decided", "طريقة اتخاذ القرار", decisionRouteLabel(app.decisionMethod), decisionRouteLabel(app.decisionMethod, true)]);
  if (!redactForPublic) rows.push(["Decided by", "صاحب القرار", app.decisionSignerName]);
  if (!rejected) rows.push(["Approval date", "تاريخ الموافقة", riyadh(app.approvedAt!), riyadh(app.approvedAt!, true)]);
  if (rejected) rows.push(["Decision date", "تاريخ القرار", riyadh(app.humanDecisionAt!), riyadh(app.humanDecisionAt!, true)]);
  if (retracted) rows.push(["Withdrawal date", "تاريخ السحب", riyadh(app.retractedAt!), riyadh(app.retractedAt!, true)]);
  rows.push(retracted ? ["Status", "الحالة", "Withdrawn, no longer valid", "مسحوبة وغير سارية"]
    : rejected ? ["Status", "الحالة", "Rejected, no approval recorded", "مرفوض ولا توجد موافقة"]
    : ["Status", "الحالة", "Approved. No expiry date is recorded.", "موافق عليها. لا يوجد تاريخ انتهاء مسجّل."]);

  const notices: Notice[] = [
    retracted ? ["This approval was withdrawn. Stop the research activity it covered.", "سُحبت الموافقة. أوقف أنشطة البحث التي شملتها."]
      : rejected ? ["No authorization to conduct this research is given. Sign in to read the reasons and your appeal options.", "لا يجيز هذا الإشعار إجراء البحث. سجّل الدخول لمعرفة الأسباب وخيارات التظلم."]
      : ["This approval covers the submitted protocol only. Ask the committee before you change it, and report any serious event.", "تشمل هذه الموافقة البروتوكول المقدّم فقط. راجع اللجنة قبل أي تعديل، وأبلغ عن أي حدث خطير."],
    ["The researcher's institution and the National Committee of BioEthics (NCBE) may audit this decision and its record.", "يحق لمؤسسة الباحث واللجنة الوطنية للأخلاقيات الحيوية تدقيق هذا القرار وسجله."],
  ];
  if (redactForPublic && !rejected) notices.push(["This public copy leaves out the study and the investigator.", "لا تذكر هذه النسخة العامة الدراسة ولا الباحث."]);
  return {
    number, rows: rows.filter(([, , value]) => value), notices,
    status: retracted ? "RETRACTED" : rejected ? "REJECTED" : "APPROVED",
    statusLabel: retracted ? "RETRACTED · سحب الموافقة" : rejected ? "REJECTED · رفض الطلب" : "APPROVED · موافقة",
    title: retracted ? "Notice of Withdrawn Ethics Approval" : rejected ? "Research Ethics Decision" : "Certificate of Research Ethics Approval",
    titleAr: retracted ? "إشعار سحب موافقة أخلاقيات البحث" : rejected ? "قرار أخلاقيات البحث" : "شهادة موافقة أخلاقيات البحث",
    reason: redactForPublic ? "" : retracted ? app.retractionReason : rejected ? app.rejectionReason : "",
    verify: (rejected ? ["Sign in to view this decision", "سجّل الدخول للاطلاع على القرار"]
      : ["Scan to check this certificate", "امسح الرمز للتحقق من الشهادة"]) as Notice,
    footer: ["A person made this decision. AI checks were advisory. Issued electronically with no handwritten signature. Not an NCBE accreditation.",
      "اتخذ هذا القرار شخص، وكان فحص الذكاء الاصطناعي استشارياً. صدرت إلكترونياً دون توقيع يدوي، ولا تُعد اعتماداً من اللجنة الوطنية."] as Notice,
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
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 8} ${size + 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${path}" fill="${BRAND.forest}"/></svg>`;
}

export function renderCertificateHtml(data: CertData): string {
  const record = certificateRecord(data);
  const approved = record.status === "APPROVED";
  const replacements: Record<string, string> = {
    DOCUMENT_TITLE: escapeHtml(record.title), DOCUMENT_TITLE_AR: escapeHtml(record.titleAr),
    PLATFORM_NAME: escapeHtml(PLATFORM.nameEn), PLATFORM_NAME_AR: escapeHtml(PLATFORM.nameAr),
    MARK: approved ? STAMPED_TICK_SVG : "",
    IRB_NUMBER: escapeHtml(record.number), STATUS_COLOR: approved ? BRAND.forest : "#991b1b",
    STATUS_LABEL: escapeHtml(record.statusLabel),
    ROWS: record.rows.map(([label, labelAr, value, valueAr]) => `<tr><th lang="en">${escapeHtml(label)}</th><td>${valueAr
      ? `<div class="pair"><span>${escapeHtml(value)}</span><span class="ar" lang="ar">${escapeHtml(valueAr)}</span></div>`
      : `<div dir="auto">${escapeHtml(value)}</div>`}</td><th class="ar" lang="ar">${escapeHtml(labelAr)}</th></tr>`).join(""),
    REASON: record.reason ? `<p dir="auto" class="reason">${escapeHtml(record.reason)}</p>` : "",
    NOTICES: record.notices.map(([en, ar]) => `<div class="pair"><p>${escapeHtml(en)}</p><p class="ar" lang="ar">${escapeHtml(ar)}</p></div>`).join(""),
    QR_SVG: qrSvg(record.verifyUrl), VERIFY_URL: escapeHtml(record.verifyUrl),
    VERIFY_LABEL: escapeHtml(record.verify[0]), VERIFY_LABEL_AR: escapeHtml(record.verify[1]),
    FOOTER: escapeHtml(record.footer[0]), FOOTER_AR: escapeHtml(record.footer[1]),
    PRINTED_AT: escapeHtml(riyadh(new Date())),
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
  const { AlignmentType, BorderStyle, Document, HeadingLevel, ImageRun, LineRuleType, Packer, Paragraph, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType } = await import("docx");
  const record = certificateRecord(data);
  const qr = await QRCode.toBuffer(record.verifyUrl, { errorCorrectionLevel: "M", width: 420, margin: 4 });
  const green = BRAND.forest.slice(1);
  const color = record.status === "APPROVED" ? green : "991B1B";
  const line = { style: BorderStyle.SINGLE, size: 4, color: "DBE4DF" };
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const rtl = (value: unknown, run: { bold?: boolean; size?: number; color?: string } = {}, alignment?: (typeof AlignmentType)[keyof typeof AlignmentType]) =>
    new Paragraph({ bidirectional: true, alignment, children: [new TextRun({ text: documentText(value), rightToLeft: true, ...run })] });
  const ltr = (value: unknown, run: { bold?: boolean; size?: number; color?: string } = {}) =>
    new Paragraph({ children: [new TextRun({ text: documentText(value), ...run })] });
  const isArabic = (value: string) => /^[^\p{L}]*\p{Script=Arabic}/u.test(value);
  const cell = (width: number, children: InstanceType<typeof Paragraph>[]) => new TableCell({
    width: { size: width, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, children,
    margins: { top: 50, bottom: 50, left: 80, right: 80 }, borders: { top: none, bottom: line, left: none, right: none } });
  const label = { bold: true, size: 18, color: "57655F" };
  const doc = new Document({
    creator: PLATFORM.nameEn, title: record.title,
    styles: { default: { document: { run: { font: "Arial", size: 20, color: "18382D" }, paragraph: { spacing: { after: 60, line: 264 } } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 850, bottom: 850, left: 1000, right: 1000 } } }, children: [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${PLATFORM.nameEn}  |  `, color: "57655F" }), new TextRun({ text: PLATFORM.nameAr, color: "57655F", rightToLeft: true })] }),
      new Paragraph({ heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER, spacing: { before: 100, after: 40 }, children: [new TextRun({ text: record.title, bold: true, color: green, size: 34 })] }),
      rtl(record.titleAr, { bold: true, size: 32, color: green }, AlignmentType.CENTER),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: record.statusLabel, bold: true, size: 25, color })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, border: { bottom: { style: BorderStyle.SINGLE, size: 10, space: 7, color: green } },
        children: [new TextRun({ text: record.number, bold: true, size: 26 })] }),
      new Table({ width: { size: 9900, type: WidthType.DXA }, columnWidths: [2050, 5900, 1950],
        rows: record.rows.map(([en, ar, value, valueAr]) => new TableRow({ cantSplit: true, children: [
          cell(2050, [ltr(en, label)]),
          cell(5900, valueAr ? [ltr(value), rtl(valueAr)] : [isArabic(value!) ? rtl(value) : ltr(value)]),
          cell(1950, [rtl(ar, label)]),
        ] })) }),
      ...(record.reason ? [isArabic(record.reason) ? rtl(record.reason) : ltr(record.reason)] : []),
      ...record.notices.flatMap(([en, ar]) => [new Paragraph({ spacing: { before: 120, after: 20 }, children: [new TextRun(en)] }), rtl(ar)]),
      new Paragraph({ keepNext: true, spacing: { before: 160 }, children: [new TextRun({ text: `${record.verify[0]}  `, bold: true }), new TextRun({ text: record.verify[1], bold: true, rightToLeft: true })] }),
      new Paragraph({ keepNext: true, children: [new TextRun({ text: record.verifyUrl, size: 18 })] }),
      new Paragraph({ keepNext: true, spacing: { line: 240, lineRule: LineRuleType.AUTO }, children: [new ImageRun({ type: "png", data: qr, transformation: { width: 116, height: 116 } })] }),
      ltr(record.footer[0], { size: 16, color: "57655F" }), rtl(record.footer[1], { size: 16, color: "57655F" }),
    ] }] });
  return Buffer.from(await Packer.toBuffer(doc));
}
