import { safeLogError } from "./safeLog";
import { assertStaffMfa } from "./staffAuth";
import { isPlatformOwner } from "./ownerAuthority";
import { z } from "zod";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { sdk } from "./sdk";
import {
  renderApplicationHtml,
  verifiedNumber,
  buildInspectorZip,
} from "../applicationExport";
import { renderCertificateHtml, renderCertificateArtifact, renderCertificateDocx, hasDecisionProvenance, type CertData } from "../certificateV2";
import { getResourceBySlug } from "@shared/resources";
import { verificationNumber } from "@shared/verification";
import { buildPrefillMap } from "@shared/resourcePrefill";
import { isFormattableSlug } from "@shared/templateFields";
import {
  renderResourceDocx,
  renderResourcePdf,
  parseExportLang,
  resourceFilename,
  type ExportMode,
} from "./resourceExport";
import {
  generateSnihProposalDocx,
  isStage2CompleteForProposal,
  proposalFilename,
} from "../snihProposalExport";
import { reserveLlmCall } from "./budget";

function staffExportAllowed(user: { authLevel?: string }, res: Response): boolean {
  try { assertStaffMfa(user); return true; }
  catch { res.status(403).type("text/plain").send("Staff exports require multi-factor authentication"); return false; }
}

// Rendering can take seconds. Match the decision, its signer, the record owner
// and every printed detail, so a correction or a replacement decision made
// meanwhile never releases the older document.
const printed = ["researchTitle", "principalInvestigator", "piInstitution", "piDepartment", "irbCategory",
  "decisionMethod", "decisionSignerName", "decisionCommittee"] as const;
function sameDecision(before: CertData["app"], current: CertData["app"] | undefined): boolean {
  return !!current && hasDecisionProvenance(current) &&
    current.id === before.id && current.applicantId === before.applicantId &&
    current.submissionCount === before.submissionCount && current.status === before.status &&
    current.irbNumber === before.irbNumber &&
    current.humanDecisionByUserId === before.humanDecisionByUserId &&
    current.humanDecisionAt?.getTime() === before.humanDecisionAt?.getTime() &&
    current.approvedAt?.getTime() === before.approvedAt?.getTime() &&
    current.retractedByUserId === before.retractedByUserId &&
    current.retractedAt?.getTime() === before.retractedAt?.getTime() &&
    current.retractionReason === before.retractionReason &&
    current.rejectionReason === before.rejectionReason &&
    printed.every(key => current[key] === before[key]);
}

// Keep render fallbacks separate from the final database check. A failed
// recheck must never fall through to an HTML copy of an obsolete document.
async function privateCertificate(payload: CertData, format: string): Promise<{
  buffer: Buffer | string;
  contentType: string;
  disposition?: string;
}> {
  const html = () => ({ buffer: renderCertificateHtml(payload), contentType: "text/html; charset=utf-8" });
  if (format === "html") return html();
  const safeName = (payload.app.irbNumber || `app-${payload.app.id}`).replace(/[^a-zA-Z0-9_-]/g, "-");
  if (format === "docx" || format === "word") {
    try {
      return {
        buffer: await renderCertificateDocx(payload),
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        disposition: `attachment; filename="irb-certificate-${safeName}.docx"`,
      };
    } catch (err) {
      console.warn("[Export Cert] DOCX failed; trying printable document", safeLogError(err));
    }
  }
  try {
    const artifact = await renderCertificateArtifact(payload);
    return { ...artifact, disposition: `inline; filename="irb-certificate-${safeName}.${artifact.extension}"` };
  } catch (err) {
    console.error("[Export Cert] Printable document failed", safeLogError(err));
    return html();
  }
}


/**
 * Streamed export endpoints. Two formats:
 *   /api/export/application/:id       → printable HTML (browser → Save as PDF)
 *   /api/export/inspector/:id         → ZIP with HTML + audit CSV + manifest (owner only)
 *
 * Authn / authz:
 *   - HTML: applicant who owns the record OR admin, audit restricted to the owner
 *   - ZIP : owner only (the bundle is intended for regulatory inspection)
 */
export function registerExportRoutes(app: Express) {
  // Protocols and decision documents must not enter shared caches or execute
  // active content when viewed inline on the application's authenticated origin.
  app.use("/api/export", (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    next();
  });

  app.get("/api/export/public-certificate/:irbNumber", async (req, res) => {
    try {
      const number = verificationNumber(req.params.irbNumber);
      if (!number) { res.status(404).send("not found"); return; }
      const application = await db.getApplicationByIrbNumber(number);
      if (!application || !["approved", "retracted"].includes(application.status) || !hasDecisionProvenance(application)) { res.status(404).send("not found"); return; }
      const artifact = await renderCertificateArtifact({ app: application, applicantName: null, applicantEmail: null, redactForPublic: true });
      // A withdrawal can commit while Chromium renders. Never release the
      // earlier extract if the public record changed during that work.
      const current = await db.getApplicationByIrbNumber(number);
      if (!sameDecision(application, current)) {
        res.status(409).type("text/plain").send("Decision changed. Check the record again.");
        return;
      }
      res.setHeader("Content-Type", artifact.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="irb-record-${number}.${artifact.extension}"`);
      res.send(artifact.buffer);
    } catch {
      if (!res.headersSent) res.status(503).type("text/plain").send("Decision document temporarily unavailable");
    }
  });
  app.get("/api/export/application/:id", async (req: Request, res: Response) => {
    try {
      const id = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) {
        res.status(400).type("text/plain").send("invalid id");
        return;
      }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).type("text/plain").send("authentication required");
        return;
      }
      const application = await db.getApplicationById(id);
      if (!application) {
        res.status(404).type("text/plain").send("not found");
        return;
      }
      if (application.applicantId !== user.id && user.role !== "admin") {
        res.status(403).type("text/plain").send("forbidden");
        return;
      }
      if (application.applicantId !== user.id && !staffExportAllowed(user, res)) return;

      const [authors, audit, applicant] = await Promise.all([
        db.getAuthorsByApplication(id),
        isPlatformOwner(user) ? db.getAuditLogByApplication(id) : null,
        db.getUserById(application.applicantId),
      ]);

      const html = renderApplicationHtml({
        app: application,
        authors: authors.map(a => ({
          name: a.name,
          email: a.email,
          institution: a.institution,
          department: a.department,
          country: a.country,
        })),
        audit,
        applicantName: applicant?.name ?? null,
        applicantEmail: applicant?.email ?? null,
      });

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="irb-${verifiedNumber(application) || `app-${id}`}.html"`
      );
      res.send(html);
    } catch (err) {
      console.error("[Export HTML] failed:", safeLogError(err));
      if (!res.headersSent) res.status(500).type("text/plain").send("export failed");
    }
  });

  app.get("/api/export/inspector/:id", async (req: Request, res: Response) => {
    try {
      const id = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) {
        res.status(400).type("text/plain").send("invalid id");
        return;
      }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).type("text/plain").send("authentication required");
        return;
      }
      if (!isPlatformOwner(user)) {
        res.status(403).type("text/plain").send("forbidden");
        return;
      }
      if (!staffExportAllowed(user, res)) return;
      const application = await db.getApplicationById(id);
      if (!application) {
        res.status(404).type("text/plain").send("not found");
        return;
      }

      const [authors, audit, applicant] = await Promise.all([
        db.getAuthorsByApplication(id),
        db.getAuditLogByApplication(id),
        db.getUserById(application.applicantId),
      ]);

      const { stream, filename } = buildInspectorZip({
        app: application,
        authors: authors.map(a => ({
          name: a.name,
          email: a.email,
          institution: a.institution,
          department: a.department,
          country: a.country,
        })),
        audit,
        applicantName: applicant?.name ?? null,
        applicantEmail: applicant?.email ?? null,
      });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      stream.on("error", () => {
        if (!res.headersSent) res.status(500).end("Archive generation failed");
        else res.destroy();
      });
      res.on("close", () => { if (!res.writableEnded) stream.destroy(); });
      stream.pipe(res);
    } catch (err) {
      console.error("[Export ZIP] failed:", safeLogError(err));
      if (!res.headersSent) res.status(500).type("text/plain").send("export failed");
    }
  });

  // Regenerate private extracts for the applicant or an authenticated admin.
  // Use the same 404 for missing records and signed-in users without access.
  app.get("/api/export/certificate/:id", async (req: Request, res: Response) => {
    try {
      const id = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) {
        res.status(400).type("text/plain").send("invalid id"); return;
      }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).type("text/plain").send("authentication required"); return;
      }
      const application = await db.getApplicationById(id);
      if (!application || (application.applicantId !== user.id && user.role !== "admin")) {
        res.status(404).type("text/plain").send("not found"); return;
      }
      if (application.applicantId !== user.id && !staffExportAllowed(user, res)) return;
      if (!hasDecisionProvenance(application)) {
        res.status(409).type("text/plain").send("The decision record requires independent human verification.");
        return;
      }
      const applicant = await db.getUserById(application.applicantId);
      const payload = {
        app: application,
        applicantName: applicant?.name ?? null,
        applicantEmail: applicant?.email ?? null,
      };
      const fmt = String(req.query.format || "").toLowerCase();
      const artifact = await privateCertificate(payload, fmt);
      const current = await db.getApplicationById(id);
      if (!sameDecision(application, current)) {
        res.status(409).type("text/plain").send("Decision changed. Check the record again.");
        return;
      }
      res.setHeader("Content-Type", artifact.contentType);
      if (artifact.disposition) res.setHeader("Content-Disposition", artifact.disposition);
      res.send(artifact.buffer);
    } catch (err) {
      console.error("[Export Cert] failed:", safeLogError(err));
      if (res.headersSent) return;
      res.status(500).type("text/html; charset=utf-8").send(
        "<!doctype html><html><head><meta charset='utf-8'><title>Certificate</title></head><body><p>Unable to generate this certificate right now. Please retry or contact support.</p></body></html>",
      );
    }
  });

  // ─── Resource downloads: /api/export/resource/:slug.:format?lang=en|ar ──
  //
  // Public blank templates in English OR Arabic (not bilingual in one file).
  // Optional query: lang=en (default) | lang=ar
  app.get("/api/export/resource/:fileName", async (req: Request, res: Response) => {
    try {
      const fileName = req.params.fileName || "";
      const m = fileName.match(/^([a-z0-9-]{1,64})\.(pdf|docx)$/i);
      if (!m) {
        res.status(400).type("text/plain").send("expected <slug>.<pdf|docx>");
        return;
      }
      const [, slug, fmt] = m;
      const item = getResourceBySlug(slug);
      if (!item) {
        res.status(404).type("text/plain").send("resource not found");
        return;
      }
      const lang = parseExportLang(req.query.lang);
      const mode: ExportMode = "blank";
      const opts = { item, lang, mode };
      const safeName = resourceFilename(item.slug, fmt.toLowerCase(), lang, mode);

      if (fmt.toLowerCase() === "docx") {
        const buf = await renderResourceDocx(opts);
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.send(buf);
        return;
      }

      const pdf = await renderResourcePdf(opts);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(pdf);
    } catch (err) {
      console.error("[Export Resource] failed:", safeLogError(err));
      if (!res.headersSent)
        res.status(500).type("text/plain").send("resource generation failed");
    }
  });

  // ─── Format from application: /api/export/application/:id/format/:fileName ──
  // Generates a pre-filled template from the applicant's saved data.
  app.get("/api/export/application/:id/format/:fileName", async (req: Request, res: Response) => {
    try {
      const id = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) {
        res.status(400).type("text/plain").send("invalid id");
        return;
      }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).type("text/plain").send("authentication required");
        return;
      }
      const application = await db.getApplicationById(id);
      if (!application) {
        res.status(404).type("text/plain").send("not found");
        return;
      }
      if (application.applicantId !== user.id && user.role !== "admin") {
        res.status(403).type("text/plain").send("forbidden");
        return;
      }
      if (application.applicantId !== user.id && !staffExportAllowed(user, res)) return;

      const fileName = req.params.fileName || "";
      const m = fileName.match(/^([a-z0-9-]{1,64})\.(pdf|docx)$/i);
      if (!m) {
        res.status(400).type("text/plain").send("expected <slug>.<pdf|docx>");
        return;
      }
      const [, slug, fmt] = m;
      if (!isFormattableSlug(slug)) {
        res.status(400).type("text/plain").send("this resource cannot be formatted from application data");
        return;
      }
      const item = getResourceBySlug(slug);
      if (!item) {
        res.status(404).type("text/plain").send("resource not found");
        return;
      }

      const authors = await db.getAuthorsByApplication(id);
      const prefill = buildPrefillMap(
        slug,
        application,
        authors.map(a => ({
          name: a.name,
          email: a.email,
          institution: a.institution,
          department: a.department,
          country: a.country,
        })),
      );
      const lang = parseExportLang(req.query.lang);
      const opts = { item, lang, mode: "filled" as ExportMode, prefill };
      const safeName = resourceFilename(item.slug, fmt.toLowerCase(), lang, "filled");

      if (fmt.toLowerCase() === "docx") {
        const buf = await renderResourceDocx(opts);
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
        res.send(buf);
        return;
      }

      const pdf = await renderResourcePdf(opts);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.send(pdf);
    } catch (err) {
      console.error("[Export Format] failed:", safeLogError(err));
      if (!res.headersSent) res.status(500).type("text/plain").send("format export failed");
    }
  });

  // ─── Format wizard generate: POST /api/export/format/generate ──
  // User answers questions in the wizard, then generates a stamped document.
  app.post("/api/export/format/generate", async (req: Request, res: Response) => {
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) { res.status(401).type("text/plain").send("authentication required"); return; }
      const parsedBody = z.object({
        slug: z.string().regex(/^[a-z0-9-]{1,64}$/),
        lang: z.enum(["en", "ar"]).optional(),
        format: z.enum(["pdf", "docx"]).optional(),
        answers: z.record(z.string().max(100), z.string().max(8000)).optional(),
        appId: z.number().int().positive().optional(),
      }).strict().safeParse(req.body);
      if (!parsedBody.success || Object.keys(parsedBody.data.answers ?? {}).length > 120 || JSON.stringify(parsedBody.data.answers ?? {}).length > 64000) {
        res.status(400).type("text/plain").send("Invalid or oversized template answers"); return;
      }
      const body = parsedBody.data;
      const slug = typeof body.slug === "string" ? body.slug : "";
      if (!isFormattableSlug(slug)) {
        res.status(400).type("text/plain").send("invalid or unsupported template slug");
        return;
      }
      const item = getResourceBySlug(slug);
      if (!item) {
        res.status(404).type("text/plain").send("resource not found");
        return;
      }

      const appId = typeof body.appId === "number" && Number.isFinite(body.appId) ? body.appId : undefined;
      if (appId) {
        const user = await sdk.authenticateRequest(req).catch(() => null);
        if (!user) {
          res.status(401).type("text/plain").send("authentication required");
          return;
        }
        const application = await db.getApplicationById(appId);
        if (!application) {
          res.status(404).type("text/plain").send("application not found");
          return;
        }
        if (application.applicantId !== user.id && user.role !== "admin") {
          res.status(403).type("text/plain").send("forbidden");
          return;
        }
        if (application.applicantId !== user.id && !staffExportAllowed(user, res)) return;
      }

      const lang = parseExportLang(body.lang);
      const fmt = body.format === "docx" ? "docx" : "pdf";
      const answers =
        body.answers && typeof body.answers === "object" && !Array.isArray(body.answers)
          ? Object.fromEntries(
              Object.entries(body.answers).map(([k, v]) => [k, typeof v === "string" ? v : String(v ?? "")]),
            )
          : {};

      const opts = { item, lang, mode: "generated" as ExportMode, prefill: answers };
      const safeName = resourceFilename(item.slug, fmt, lang, "generated");

      if (fmt === "docx") {
        const buf = await renderResourceDocx(opts);
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.send(buf);
        return;
      }

      const pdf = await renderResourcePdf(opts);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(pdf);
    } catch (err) {
      console.error("[Export Format Generate] failed:", safeLogError(err));
      if (!res.headersSent) res.status(500).type("text/plain").send("format generation failed");
    }
  });

  // SNIH combined proposal DOCX — Stage 2 must be complete (all core fields filled)
  app.get("/api/export/proposal/:id.docx", async (req: Request, res: Response) => {
    try {
      if (req.get("sec-fetch-site") === "cross-site") { res.status(403).type("text/plain").send("Open the proposal download from your application"); return; }
      const id = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) {
        res.status(400).type("text/plain").send("invalid id");
        return;
      }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).type("text/plain").send("authentication required");
        return;
      }
      const application = await db.getApplicationById(id);
      if (!application) {
        res.status(404).type("text/plain").send("not found");
        return;
      }
      if (application.applicantId !== user.id && user.role !== "admin") {
        res.status(403).type("text/plain").send("forbidden");
        return;
      }
      if (application.applicantId !== user.id && !staffExportAllowed(user, res)) return;
      if (!isStage2CompleteForProposal(application)) {
        res.status(400).type("text/plain").send("Complete Stage 2 before generating the proposal package.");
        return;
      }
      // Never call a provider without a confirmed daily reservation. A
      // source-only draft remains usable if limits or accounting block AI.
      const aiReserved = process.env.AI_ENABLED !== "0" &&
        await reserveLlmCall(user.id).then(result => result.ok, () => false);
      const buf = await generateSnihProposalDocx(application, { aiReserved });
      const name = proposalFilename(application);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(buf);
    } catch (err) {
      console.error("[Export Proposal] failed:", safeLogError(err));
      if (!res.headersSent) res.status(500).type("text/plain").send("proposal generation failed");
    }
  });
}
