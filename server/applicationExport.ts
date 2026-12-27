// Application export — renders the full IRB application (Stage 1 +
// Stage 2 + authors + authorized audit log) as a printable HTML
// document. The applicant downloads this and includes it as an
// attachment to a grant proposal or institutional submission.
//
// Inspector ZIP — bundles printable HTML, the available decision record,
// the audit log (CSV) and a manifest with SHA-256 hashes
// into a single ZIP. Used for NCBE inspections.

import archiver from "archiver";
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import type { Application } from "../drizzle/schema";
import { parseStudyProfile, studyLabel } from "../shared/studyProfile";
import { hasDecisionProvenance, isCertificateEligibleStatus, renderCertificateHtml } from "./certificateV2";
import { documentText } from "./_core/documentText";

function escapeHtml(s: string | null | undefined): string {
  return documentText(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function verifiedNumber(app: Application): string | null {
  return (app.status === "approved" || app.status === "retracted") && hasDecisionProvenance(app)
    ? app.irbNumber : null;
}

function row(label: string, value: unknown, opts: { wide?: boolean } = {}): string {
  const v = value === null || value === undefined || value === "" ? "—" : escapeHtml(String(value));
  return `<tr${opts.wide ? ' class="wide"' : ""}>
    <td class="lab">${escapeHtml(label)}</td>
    <td class="val">${v.replace(/\n/g, "<br>")}</td>
  </tr>`;
}

/** Only applicant-supplied fields for the private application and proposal.
 * Keep each site's data source, permission and reference together. */
export function privateStudyDetails(json?: string | null) {
  const profile = parseStudyProfile(json);
  if (!profile) return null;
  const text = (value: string) => documentText(value).replace(/\s+/g, " ").trim();
  const label = (key: Parameters<typeof studyLabel>[0], value: string) =>
    value ? text(studyLabel(key, value, false)) : "";
  const fields = (pairs: [string, string][]) => pairs.filter(([, value]) => value);
  // An untouched draft starts with a local scope and one empty Saudi site.
  // Do not turn these defaults into a reported location or permission.
  const sites = profile.sites.filter(s => s.name || s.city || s.region || s.reference || (s.role !== "conduct" && s.source));
  const summary = fields([
    ["Research sector", label("sector", profile.sector)],
    ["Discipline or specialty", label("specialty", profile.specialty)],
    ["PI qualification", label("piQualification", profile.piQualification)],
    ["Geographic scope", sites.length ? label("scope", profile.scope) : ""],
  ]);
  const locations = sites.map((site, index) => ({
    title: `Site ${index + 1}`,
    details: fields([
      ["Site name", text(site.name)],
      ["Location", [text(site.city), label("region", site.region), text(site.country)].filter(Boolean).join(", ")],
      ["Role", label("role", site.role)],
      ["Data source", site.role === "conduct" ? "" : label("source", site.source)],
      ["Access reported by applicant", label("access", site.access)],
      ["Site reference", text(site.reference)],
    ]),
  }));
  return summary.length || locations.length ? { summary, sites: locations } : null;
}

interface ExportData {
  app: Application;
  authors: Array<{ name: string; email: string; institution?: string | null; department?: string | null; country?: string | null }>;
  audit: Array<{ action: string; details: string | null; createdAt: Date; actorRole?: string | null; userId?: number | null }> | null;
  applicantName?: string | null;
  applicantEmail?: string | null;
}

export function renderApplicationHtml(data: ExportData): string {
  const { app, authors, audit, applicantName, applicantEmail } = data;
  const study = privateStudyDetails(app.studyProfileJson);
  const unverified = isCertificateEligibleStatus(app.status) && !hasDecisionProvenance(app);
  const number = verifiedNumber(app);
  const status = unverified ? "Independent committee verification required" : String(app.status || "—");
  const created = app.createdAt ? new Date(app.createdAt).toLocaleString("en-US") : "—";
  const submitted = app.submittedAt ? new Date(app.submittedAt).toLocaleString("en-US") : "—";
  const approved = !unverified && app.approvedAt && ["approved", "retracted"].includes(app.status)
    ? new Date(app.approvedAt).toLocaleString("en-US") : "—";

  const authorRows = authors.length === 0
    ? `<tr><td colspan="2" class="empty">No co-authors registered.</td></tr>`
    : authors
        .map(
          (a, i) => `<tr>
            <td class="lab">Author ${i + 1}</td>
            <td class="val">${escapeHtml(a.name)} &lt;${escapeHtml(a.email)}&gt;
              ${a.institution ? `<br><span class="dim">${escapeHtml(a.institution)}${a.department ? ` · ${escapeHtml(a.department)}` : ""}${a.country ? ` · ${escapeHtml(a.country)}` : ""}</span>` : ""}
            </td>
          </tr>`
        )
        .join("");

  const auditRows = !audit?.length
    ? `<tr><td colspan="3" class="empty">No audit entries.</td></tr>`
    : audit
        .slice(0, 100)
        .map(
          a => `<tr>
            <td class="dim">${escapeHtml(new Date(a.createdAt).toLocaleString("en-US"))}</td>
            <td><strong>${escapeHtml(a.action)}</strong><br>${escapeHtml(a.actorRole ?? "Unattributed")} ${a.userId == null ? "" : "#" + escapeHtml(String(a.userId))}</td>
            <td class="val">${escapeHtml(a.details || "")}</td>
          </tr>`
        )
        .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>IRB Application ${escapeHtml(number || `#${app.id}`)}</title>
<style>
  @page { size: A4; margin: 18mm 14mm; }
  body { font: 11pt/1.45 -apple-system, "Segoe UI", system-ui, sans-serif; color: #111; max-width: 760px; margin: 0 auto; }
  header { border-bottom: 2px solid #064e3b; padding-bottom: 10px; margin-bottom: 16px; }
  header h1 { font-size: 18pt; margin: 0; color: #064e3b; }
  header .sub { font-size: 9pt; color: #4b5563; margin-top: 4px; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; font-size: 10pt; margin-bottom: 14px; }
  .meta div { padding: 4px 0; }
  .meta b { color: #064e3b; margin-right: 6px; }
  h2 { font-size: 12pt; color: #064e3b; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; margin: 18px 0 10px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10pt; }
  table.audit td { padding: 4px 6px; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
  td.lab { width: 32%; padding: 6px 8px 6px 0; color: #4b5563; vertical-align: top; }
  td.val { padding: 6px 0; vertical-align: top; overflow-wrap: anywhere; unicode-bidi: plaintext; }
  td.dim { color: #6b7280; font-size: 9pt; white-space: nowrap; }
  td.empty { color: #9ca3af; padding: 8px 0; font-style: italic; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 9pt; font-weight: 600; }
  .badge.ok { background: #d1fae5; color: #065f46; }
  .badge.warn { background: #fef3c7; color: #92400e; }
  .badge.bad { background: #fee2e2; color: #991b1b; }
  footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e5e7eb; font-size: 9pt; color: #6b7280; text-align: center; }
</style>
</head>
<body>
<header>
  <h1>IRB Research Application</h1>
  <div class="sub">IRB Saudi Arabia · Research ethics application record</div>
</header>

<div class="meta">
  <div><b>IRB Number:</b> ${escapeHtml(number || "—")}</div>
  <div><b>Status:</b> <span class="badge ${status === "approved" ? "ok" : status.includes("reject") ? "bad" : "warn"}">${escapeHtml(status.replace(/_/g, " "))}</span></div>
  <div><b>Application ID:</b> #${app.id}</div>
  <div><b>Submission #:</b> ${app.submissionCount}</div>
  <div><b>Created:</b> ${escapeHtml(created)}</div>
  <div><b>Submitted:</b> ${escapeHtml(submitted)}</div>
  <div><b>Approved:</b> ${escapeHtml(approved)}</div>
  <div><b>Applicant:</b> ${escapeHtml(applicantName || "—")} ${applicantEmail ? `&lt;${escapeHtml(applicantEmail)}&gt;` : ""}</div>
</div>

<h2>Stage 1 — Classification &amp; Investigators</h2>
<table>
  ${row("Research Title", app.researchTitle, { wide: true })}
  ${row("Research Type", String(app.researchType || "").replace(/_/g, " "))}
  ${row("Review Category", String(app.irbCategory || "").replace(/_/g, " "))}
  ${row("Principal Investigator", app.principalInvestigator)}
  ${row("PI Email", app.piEmail)}
  ${row("Institution", app.piInstitution)}
  ${row("Department", app.piDepartment)}
  ${study?.summary.map(([name, value]) => row(name, value)).join("") ?? ""}
  ${row("Funding Source", app.fundingSource)}
  ${row("Estimated Duration", app.estimatedDuration)}
  ${app.clinicalTrialDetails ? row("Clinical Trial Details", app.clinicalTrialDetails) : ""}
  ${app.retrospectiveDataSource ? row("Retrospective Data Source", app.retrospectiveDataSource) : ""}
</table>

${study?.sites.length ? `<h2>Study sites and data sources</h2>
${study.sites.map(site => `<table>
  <caption style="text-align:left;font-weight:bold;color:#064e3b">${site.title}</caption>
  ${site.details.map(([name, value]) => row(name, value)).join("")}
</table>`).join("")}` : ""}

<h2>Co-Investigators &amp; Authors</h2>
<table>${authorRows}</table>

<h2>Stage 2 — Detailed Ethics &amp; Methodology</h2>
<table>
  ${row("Research Objectives", app.researchObjectives, { wide: true })}
  ${row("Methodology", app.methodology, { wide: true })}
  ${row("Sample Size", app.sampleSize, { wide: true })}
  ${row("Target Population", app.targetPopulation, { wide: true })}
  ${row("Inclusion Criteria", app.inclusionCriteria, { wide: true })}
  ${row("Exclusion Criteria", app.exclusionCriteria, { wide: true })}
  ${row("Data Collection Methods", app.dataCollectionMethods, { wide: true })}
  ${row("Informed Consent Process", app.informedConsentProcess, { wide: true })}
  ${row("Risk Assessment", app.riskAssessment, { wide: true })}
  ${row("Benefit Assessment", app.benefitAssessment, { wide: true })}
  ${row("Confidentiality Measures", app.confidentialityMeasures, { wide: true })}
  ${row("Conflict of Interest", app.conflictOfInterest, { wide: true })}
</table>

${audit ? `<h2>Audit Trail (most recent 100 events)</h2>
<table class="audit">
  <thead>
    <tr><th align="left">Timestamp</th><th align="left">Action</th><th align="left">Details</th></tr>
  </thead>
  <tbody>${auditRows}</tbody>
</table>` : ""}

<footer>
  Generated ${escapeHtml(new Date().toLocaleString("en-US"))} by IRB Saudi Arabia ·
  This application summary confers no ethics approval. Verify current standing in the registry and the authorized committee record.
</footer>
</body>
</html>`;
}

// Spreadsheet applications execute formula-like CSV cells, even when quoted.
export const csvCell = (value: string) => `"${(/^[\s]*[=+@\-\t\r]/.test(value) ? "'" + value : value).replace(/"/g, '\"\"')}"`;

/**
 * Build the inspector ZIP. Streamed; the caller pipes the returned
 * stream straight to the HTTP response without buffering the whole
 * archive in memory.
 */
export function buildInspectorZip(data: ExportData & { audit: NonNullable<ExportData["audit"]> }): { stream: PassThrough; filename: string } {
  const html = renderApplicationHtml(data);
  const auditCsv = [
    "timestamp,action,details,actor_role,internal_user_id",
    ...data.audit.map(a => {
      const ts = new Date(a.createdAt).toISOString();
      return [ts, a.action, a.details || "", a.actorRole ?? "", String(a.userId ?? "")].map(csvCell).join(",");
    }),
  ].join("\n");

  const entries = [
    { path: "application.html", content: html },
    { path: "audit-log.csv", content: auditCsv },
  ];
  const decision = hasDecisionProvenance(data.app);
  if (decision) {
    entries.push({ path: "decision.html", content: renderCertificateHtml({
      app: data.app, applicantName: data.applicantName ?? null, applicantEmail: data.applicantEmail ?? null,
    }) });
  }
  entries.push({ path: "README.txt", content: `IRB Saudi Arabia — Confidential inspector export

Restrict access to authorized personnel. The manifest can detect changes to
the indexed files. Institutional review and independent authentication of
the signed committee record remain necessary.

  application.html  Application details and up to 100 recent audit events
  audit-log.csv     All exported audit events in UTC
  ${decision ? "decision.html     Current platform decision record" : "No eligible decision document is available."}
  manifest.json     Byte counts and SHA-256 hashes for all other files

Compare the SHA-256 digest of each indexed file with its entry in manifest.json.
` });
  // Checksums detect accidental changes; without an external signed digest
  // they do not prove authenticity or protect against intentional replacement.
  const hash = (buf: Buffer | string) =>
    createHash("sha256").update(typeof buf === "string" ? Buffer.from(buf, "utf8") : buf).digest("hex");
  const manifest = JSON.stringify(
    {
      bundle: "irb-inspector-export-v1",
      generatedAt: new Date().toISOString(),
      application: {
        id: data.app.id,
        irbNumber: verifiedNumber(data.app),
        decisionRecordAvailable: decision,
        status: data.app.status,
        submissionCount: data.app.submissionCount,
      },
      contents: entries.map(({path, content}) => ({ path, sha256: hash(content), bytes: Buffer.byteLength(content) })),
    },
    null,
    2
  );

  const archive = archiver("zip", { zlib: { level: 6 } });
  const stream = new PassThrough();
  archive.pipe(stream);
  archive.on("error", err => stream.destroy(err));
  stream.on("close", () => { if (!stream.readableEnded) archive.abort(); });

  for (const entry of entries) archive.append(entry.content, { name: entry.path });
  archive.append(manifest, { name: "manifest.json" });

  const filename = `irb-${verifiedNumber(data.app) || `app-${data.app.id}`}-inspector.zip`;
  void archive.finalize().catch(err => stream.destroy(err));
  return { stream, filename };
}
