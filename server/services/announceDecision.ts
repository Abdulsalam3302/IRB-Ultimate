import type { Application } from "../../drizzle/schema";
import { safeLogError } from "../_core/safeLog";
import * as emailService from "../emailService";
import { saveDecisionCopy } from "./decisionArchive";

/** The decision is already durable. Save the PDF and tell the applicant. A
 * failure here is retried by the archive and mail workers, never by a person. */
export async function announceDecision(app: Application) {
  let certificateUrl: string | null = null;
  try {
    certificateUrl = await saveDecisionCopy(app);
  } catch (error) {
    console.error("[Certificate] Decision recorded; PDF generation requires retry", safeLogError(error));
  }
  try {
    if (app.status === "approved" && app.irbNumber) {
      await emailService.notifyAdminApproved(app.applicantId, app.id, app.irbNumber);
      if (certificateUrl) await emailService.notifyCertificateIssued(app.applicantId, app.id, app.irbNumber);
    } else {
      await emailService.notifyAdminRejected(app.applicantId, app.id);
    }
  } catch (error) {
    console.error("[Decision] Applicant notice requires follow-up", safeLogError(error));
  }
  return { success: true as const, irbNumber: app.irbNumber, certificateUrl, certificatePending: !certificateUrl };
}
