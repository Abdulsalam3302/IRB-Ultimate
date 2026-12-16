import { retryWriteConflict } from "./retryWriteConflict";
import { randomBytes } from "node:crypto";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  advisorySubmissions as requests,
  type Advisory,
} from "../../drizzle/advisorySchema";
import {
  applications,
  users,
  notifications,
  auditLog,
  type Application,
} from "../../drizzle/schema";
import {
  assessSubmissionQuality,
  isAttentionCheck,
} from "../../shared/submissionQuality";
import {
  swarmPasses,
  type SubmissionSwarm,
} from "../../shared/submissionSwarm";
import { auditActorRole, getDb, type DatabaseTransaction } from "../db";
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from "../_core/adaptivePoller";
import { isPlatformOwner } from "../_core/ownerAuthority";
import { protectModelText } from "../_core/modelPrivacy";
import { advisoryEnabled } from "./intake";
import { listPreparationRequirements } from "./irb.validation";
import { draftRevision, isDraft } from "./preparation";
import {
  assessSubmissionPass,
  readSubmissionSwarm,
  screeningBlock,
  swarmClear,
} from "./submissionSwarm";

type Reader = Pick<DatabaseTransaction, "select">;
const unavailable = () =>
  new TRPCError({
    code: "SERVICE_UNAVAILABLE",
    message: "Advisory requests are unavailable.",
  });
const conflict = () =>
  new TRPCError({
    code: "CONFLICT",
    message:
      "Refresh the application and check this version before continuing.",
  });
const forbidden = () => new TRPCError({ code: "FORBIDDEN" });
async function database() {
  const db = await getDb();
  if (!db) throw unavailable();
  return db;
}

function applicantView(row: Advisory, revision: string) {
  const current = row.status !== "superseded" && row.revision === revision;
  return {
    reference: row.reference,
    createdAt: row.createdAt,
    current,
    status: current ? row.status : ("superseded" as const),
    allowAiScreening: row.allowAiScreening,
    feedback: current ? row.feedback : null,
  };
}

async function latest(
  reader: Reader,
  applicationId: number,
  applicantId: number,
  lock = false
) {
  const query = reader
    .select()
    .from(requests)
    .where(
      and(
        eq(requests.applicationId, applicationId),
        eq(requests.applicantId, applicantId)
      )
    )
    // Prefer an active request even if IDs come from different TiDB nodes.
    .orderBy(
      sql`${requests.status} = 'superseded'`,
      desc(requests.createdAt),
      desc(requests.id)
    )
    .limit(1);
  // A locking read sees the previous click even if this transaction waited
  // for its user/application lock after its original SQL snapshot was taken.
  const [row] = await (lock ? query.for("update") : query);
  return row;
}

export async function advisoryStatus(app: Application, revision?: string) {
  if (!advisoryEnabled() || !revision || !isDraft(app)) return null;
  const row = await latest(await database(), app.id, app.applicantId);
  return row ? applicantView(row, revision) : null;
}

let poller: AdaptivePoller | undefined;
export async function submitAdvisory(
  userId: number,
  input: {
    id: number;
    revision: string;
    acknowledge: true;
    allowAiScreening: boolean;
  }
) {
  if (!advisoryEnabled() || input.acknowledge !== true)
    throw new TRPCError({ code: "PRECONDITION_FAILED" });
  const db = await database();
  const receipt = await retryWriteConflict(() =>
    db.transaction(async tx => {
      // Lock in the same order as erasure, uploads and formal submission. A
      // repeated click cannot create work or opt someone into model processing.
      const [user] = await tx
        .select({ method: users.loginMethod, openId: users.openId })
        .from(users)
        .where(eq(users.id, userId))
        .for("update");
      if (
        !user ||
        ["deleted", "digital_reviewer"].includes(user.method ?? "") ||
        user.openId.startsWith("digital-reviewer:")
      )
        throw forbidden();
      const [app] = await tx
        .select()
        .from(applications)
        .where(eq(applications.id, input.id))
        .for("update");
      if (!app || app.applicantId !== userId) throw forbidden();
      if (!isDraft(app) || (await draftRevision(tx, app)) !== input.revision)
        throw conflict();
      if (listPreparationRequirements(app).length)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Complete the required protocol fields first.",
        });
      const previous = await latest(tx, app.id, userId, true);
      if (previous && applicantView(previous, input.revision).current) {
        if (previous.allowAiScreening !== input.allowAiScreening)
          throw conflict();
        return applicantView(previous, input.revision);
      }
      const [recent] = await tx
        .select({ n: sql<number>`count(*)` })
        .from(requests)
        .where(
          and(
            eq(requests.applicantId, userId),
            gt(requests.createdAt, new Date(Date.now() - 3600000))
          )
        );
      if (Number(recent.n) >= 10)
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Please wait before submitting another revision.",
        });
      if (previous) {
        await tx
          .update(requests)
          .set({
            status: "superseded",
            swarm: null,
            feedback: null,
            reason: "superseded",
          })
          .where(eq(requests.id, previous.id));
      }
      const attention = assessSubmissionQuality(app)
        .items.filter(
          item => item.status === "attention" && isAttentionCheck(item.id)
        )
        .map(item => item.id);
      const reference = "ADVR." + randomBytes(12).toString("hex").toUpperCase();
      const allowAiScreening = input.allowAiScreening === true;
      const block = screeningBlock({ ...app, allowAiScreening }, "advisory");
      const status = !allowAiScreening
        ? "local_only"
        : block
          ? "attention"
          : "queued";
      const createdAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      await tx.insert(requests).values({
        applicationId: app.id,
        applicantId: userId,
        revision: input.revision,
        reference,
        allowAiScreening,
        attention: JSON.stringify(attention),
        status,
        reason: block,
        createdAt,
      });
      await tx.insert(auditLog).values({
        applicationId: app.id,
        userId,
        actorRole: auditActorRole(userId),
        action: "advisory_submitted",
        details:
          reference +
          " external screening " +
          (allowAiScreening ? "authorized" : "declined"),
      });
      return applicantView(
        await latest(tx, app.id, userId, true),
        input.revision
      );
    })
  );
  if (receipt.status === "queued") poller?.wake();
  return receipt;
}

// Fetch the exact consented application only while it is still a current
// draft. Recheck between calls and before publishing to the owner.
async function consentedDraft(reader: Reader, row: Advisory) {
  if (!advisoryEnabled() || !row.allowAiScreening) return null;
  const [current] = await reader
    .select({ app: applications, method: users.loginMethod })
    .from(requests)
    .innerJoin(applications, eq(applications.id, requests.applicationId))
    .innerJoin(users, eq(users.id, applications.applicantId))
    .where(
      and(
        eq(requests.id, row.id),
        eq(requests.status, "running"),
        eq(requests.allowAiScreening, true),
        eq(applications.applicantId, row.applicantId)
      )
    );
  if (
    !current ||
    !isDraft(current.app) ||
    current.method === "deleted" ||
    (await draftRevision(reader, current.app)) !== row.revision
  )
    return null;
  return { ...current.app, allowAiScreening: true };
}

export async function processAdvisory() {
  if (!advisoryEnabled()) return false;
  const db = await database();
  // A crash can occur after a paid request. Do not replay an uncertain
  // request. Flag it for the owner's attention instead.
  const stale = new Date(Date.now() - 180000);
  const claimed = await db.transaction(async tx => {
    const [row] = await tx
      .select()
      .from(requests)
      .where(
        or(
          eq(requests.status, "queued"),
          and(eq(requests.status, "running"), lt(requests.startedAt, stale))
        )
      )
      .orderBy(requests.id)
      .limit(1)
      .for("update");
    if (!row) return null;
    if (row.status === "running") {
      await tx
        .update(requests)
        .set({ status: "attention", reason: "interrupted" })
        .where(eq(requests.id, row.id));
      return "expired" as const;
    }
    await tx
      .update(requests)
      .set({ status: "running", startedAt: new Date() })
      .where(eq(requests.id, row.id));
    return row;
  });
  if (!claimed) return false;
  if (claimed === "expired") return true;
  const running = and(
    eq(requests.id, claimed.id),
    eq(requests.status, "running")
  );
  const swarm: SubmissionSwarm = {
    integrity: "unavailable",
    standards: "unavailable",
  };
  let reason: string | null = null;
  for (const pass of swarmPasses) {
    const app = await consentedDraft(db, claimed);
    if (!app) break;
    reason = screeningBlock(app, "advisory");
    if (reason) break;
    swarm[pass] = await assessSubmissionPass(
      app,
      pass,
      claimed.applicantId,
      "advisory"
    );
    if (swarm[pass] === "unavailable") {
      reason = "provider_unavailable";
      break;
    }
  }
  await db.transaction(async tx => {
    const [locked] = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.id, claimed.applicationId))
      .for("update");
    if (!locked) return;
    if (!(await consentedDraft(tx, claimed))) {
      await tx
        .update(requests)
        .set({ status: "superseded", reason: "superseded" })
        .where(running);
      return;
    }
    const status =
      !reason && claimed.attention === "[]" && swarmClear(swarm)
        ? "completed"
        : "attention";
    const [result] = await tx
      .update(requests)
      .set({ status, reason, swarm: JSON.stringify(swarm) })
      .where(running);
    if (result.affectedRows)
      await tx.insert(auditLog).values({
        applicationId: claimed.applicationId,
        action: "advisory_screened",
        details: claimed.reference + " " + status,
      });
  });
  return true;
}

export function startAdvisoryWorker() {
  const worker = startAdaptivePoller({
    minMs: 1500,
    maxMs: 60000,
    run: processAdvisory,
    onError: () =>
      console.warn(
        "[advisory] Processing interrupted. Pending checks retained."
      ),
  });
  poller = worker;
  return async () => {
    if (poller === worker) poller = undefined;
    await worker.stop();
  };
}

function parse(raw: string | null): unknown {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function advisoryQueue(ownerId: number, before?: number) {
  if (!advisoryEnabled()) return { enabled: false, rows: [], next: null };
  const db = await database();
  const [owner] = await db
    .select({ role: users.role, openId: users.openId })
    .from(users)
    .where(eq(users.id, ownerId));
  if (!isPlatformOwner(owner)) throw forbidden();
  const page = await db
    .select({ request: requests, app: applications })
    .from(requests)
    .innerJoin(
      applications,
      and(
        eq(applications.id, requests.applicationId),
        eq(applications.applicantId, requests.applicantId)
      )
    )
    .where(
      and(
        ne(requests.applicantId, ownerId),
        before ? lt(requests.id, before) : undefined,
        ne(requests.status, "superseded")
      )
    )
    .orderBy(desc(requests.id))
    .limit(11);
  const rows = await Promise.all(
    page.slice(0, 10).map(async ({ request, app }) => {
      const view = applicantView(
        request,
        isDraft(app) ? await draftRevision(db, app) : ""
      );
      const attention = parse(request.attention);
      return {
        ...view,
        id: request.id,
        applicationId: request.applicationId,
        swarm:
          view.current && request.swarm
            ? readSubmissionSwarm(parse(request.swarm))
            : null,
        attention:
          view.current && Array.isArray(attention)
            ? attention.filter(isAttentionCheck)
            : [],
        reason: view.current ? request.reason : "superseded",
      };
    })
  );
  return {
    enabled: true,
    rows,
    next: page.length > 10 ? rows[rows.length - 1].id : null,
  };
}

export async function respondAdvisory(
  ownerId: number,
  input: { id: number; feedback: string }
) {
  if (!advisoryEnabled()) throw forbidden();
  const feedback = input.feedback.trim();
  let safe = false;
  try {
    safe = protectModelText(feedback) === feedback;
  } catch {
    /* refuse sensitive feedback */
  }
  if (
    !safe ||
    feedback.length < 10 ||
    feedback.length > 2000 ||
    /\b(approved|authorized to (?:begin|start)|ethics clearance granted|approval granted|rejected)\b|تمت الموافقة|موافقة نهائية|مصرح ببدء|تم رفض/i.test(
      feedback
    )
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Provide advisory feedback only. Omit identifiers and decision language.",
    });
  }
  const db = await database();
  return db.transaction(async tx => {
    const [owner] = await tx
      .select({ role: users.role, openId: users.openId })
      .from(users)
      .where(eq(users.id, ownerId))
      .for("update");
    if (!isPlatformOwner(owner)) throw forbidden();
    const [target] = await tx
      .select({ id: requests.applicationId })
      .from(requests)
      .where(eq(requests.id, input.id));
    if (!target) throw conflict();
    const [app] = await tx
      .select()
      .from(applications)
      .where(eq(applications.id, target.id))
      .for("update");
    if (!app || app.applicantId === ownerId || !isDraft(app)) throw forbidden();
    const row = await latest(tx, app.id, app.applicantId, true);
    if (
      !row ||
      row.id !== input.id ||
      row.revision !== (await draftRevision(tx, app))
    )
      throw conflict();
    const [result] = await tx
      .update(requests)
      .set({ feedback })
      .where(
        and(
          eq(requests.id, row.id),
          isNull(requests.feedback),
          inArray(requests.status, ["completed", "attention", "local_only"])
        )
      );
    if (!result.affectedRows) throw conflict();
    await tx.insert(notifications).values({
      userId: app.applicantId,
      applicationId: app.id,
      type: "general",
      title: "Advisory feedback · ملاحظات استشارية",
      message:
        "Open the review options for your draft to read the feedback. افتح خيارات المراجعة في مسودتك لقراءة الملاحظات.",
    });
    await tx.insert(auditLog).values({
      applicationId: app.id,
      userId: ownerId,
      actorRole: "admin",
      action: "advisory_feedback_shared",
      details: row.reference,
    });
    return { success: true };
  });
}
