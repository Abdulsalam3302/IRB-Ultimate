import type { Application } from "../../drizzle/schema";

/** Clients need to know if a document is available, never the signer’s
 * account identifier or a private storage location. Use the authenticated
 * download handler to render the current record. */
export function blindApplication<T extends Application>(app: T) {
  const {
    adminNotes,
    humanDecisionByUserId,
    retractedByUserId,
    certificateUrl,
    retractionCertificateUrl,
    ...visible
  } = app;
  return visible;
}

// Older saved versions can predate the protocol-only snapshot schema.
export function blindVersion<T extends { snapshot: string }>(version: T) {
  let snapshot = "{}";
  try {
    const fields = JSON.parse(version.snapshot);
    if (fields && typeof fields === "object" && !Array.isArray(fields)) {
      snapshot = JSON.stringify(blindApplication(fields));
    }
  } catch {
    /* Never return an unparseable legacy payload verbatim. */
  }
  return { ...version, snapshot };
}
