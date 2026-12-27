import { and, asc, gt, gte, isNull, lte, or } from "drizzle-orm";
import { applications as a, type Application } from "../../drizzle/schema";
import { startAdaptivePoller } from "../_core/adaptivePoller";
import { safeLogError } from "../_core/safeLog";
import {
  generateAndStoreCertificatePdf,
  hasDecisionProvenance,
} from "../certificateV2";
import {
  attachDecisionCertificate,
  getApplicationById,
  getDb,
  reportedDecisions,
} from "../db";

// This path only copies an existing, signed decision. Never repeat a decision,
// reserve a new number, or send a second round of applicant notifications.
const pending = new Map<string, Promise<string>>();
function identity(app: Application) {
  return JSON.stringify([
    app.id,
    app.applicantId,
    app.submissionCount,
    app.status,
    app.irbNumber,
    app.humanDecisionAt,
    app.humanDecisionByUserId,
    app.approvedAt,
    app.retractedAt,
    app.retractedByUserId,
    app.decisionMethod,
    app.decisionCommittee,
    // A corrected record must not share a render that started before it.
    app.researchTitle,
    app.principalInvestigator,
    app.piInstitution,
    app.piDepartment,
  ]);
}

async function current(key: string, id: number) {
  const app = await getApplicationById(id);
  if (!app || !hasDecisionProvenance(app) || identity(app) !== key)
    throw new Error("Decision changed");
  const url =
    app.status === "retracted"
      ? app.retractionCertificateUrl
      : app.certificateUrl;
  return { app, url };
}

async function save(key: string, id: number) {
  const { app, url } = await current(key, id);
  if (url) return url;
  const generated = await generateAndStoreCertificatePdf({
    app,
    applicantName: null,
    applicantEmail: null,
    redactForPublic: true,
  });
  // No locks held during PDF rendering and storage. Only attach to this
  // exact decision if the column is still empty, even across processes.
  if (await attachDecisionCertificate(app, generated)) return generated;
  const winner = await current(key, id);
  if (!winner.url) throw new Error("Archive copy unavailable");
  return winner.url;
}

export function saveDecisionCopy(expected: Application): Promise<string> {
  const key = identity(expected);
  const active = pending.get(key);
  if (active) return active;
  const saving = save(key, expected.id).finally(() => pending.delete(key));
  pending.set(key, saving);
  return saving;
}

// Bound CPU use during a storage outage. Advance past failures to avoid
// starving later records. Older certificates can be retried in the register.
const batch = 4;
export async function recoverDecisionCopies(afterId: number, now: Date) {
  const db = await getDb();
  if (!db) throw new Error("Archive database unavailable");
  const since = new Date(now.getTime() - 48 * 60 * 60_000);
  const until = new Date(now.getTime() - 60_000);
  const rows = await db
    .select({ id: a.id })
    .from(a)
    .where(
      and(
        gt(a.id, afterId),
        gt(a.applicantId, 0),
        or(
          and(
            or(reportedDecisions.approved, reportedDecisions.rejected),
            isNull(a.certificateUrl),
            gte(a.humanDecisionAt, since),
            lte(a.humanDecisionAt, until)
          ),
          and(
            reportedDecisions.retracted,
            isNull(a.retractionCertificateUrl),
            gte(a.retractedAt, since),
            lte(a.retractedAt, until)
          )
        )
      )
    )
    .orderBy(asc(a.id))
    .limit(batch);
  let saved = 0;
  for (const { id } of rows) {
    try {
      const app = await getApplicationById(id);
      if (!app || !hasDecisionProvenance(app)) continue;
      const date =
        app.status === "retracted" ? app.retractedAt : app.humanDecisionAt;
      if (!date || date < since || date > until) continue;
      await saveDecisionCopy(app);
      saved++;
    } catch (error) {
      console.warn(
        "[archive] Could not save decision copy",
        safeLogError(error)
      );
    }
  }
  return { saved, cursor: rows.length === batch ? rows[batch - 1].id : 0 };
}

export function startDecisionArchiveWorker() {
  let cursor = 0;
  const poller = startAdaptivePoller({
    minMs: 60_000,
    maxMs: 5 * 60_000,
    initialDelayMs: 60_000,
    run: async () => {
      const result = await recoverDecisionCopies(cursor, new Date());
      cursor = result.cursor;
      return result.saved > 0;
    },
    onError: error =>
      console.warn("[archive] Recovery unavailable", safeLogError(error)),
  });
  return () => poller.stop();
}
