import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ApplicationScreeningJob } from "../drizzle/screeningSchema";
import { swarmDomains } from "../shared/submissionSwarm";
import { STAGE1_REVIEW_FIELDS } from "./aiReview";
import { stageReviewFingerprint, stageReviewInput, STAGE_REVIEW_VERSION } from "./services/applicationStageReview";
import { STAGE2_FIELDS } from "./services/irb.validation";
import { applicantScreeningView, decodeSubmissionScreening, parseScreeningSnapshot, runSubmissionScreeningBatch } from "./services/submissionScreening";

const db = vi.hoisted(() => vi.fn());
vi.mock("./db", () => ({ getDb: db }));

function fixture() {
  const now = new Date();
  const protocol = {
    allowAiScreening: true, researchType: "retrospective", irbCategory: "expedited",
    researchTitle: "Synthetic retrospective study", principalInvestigator: "Synthetic applicant",
    piInstitution: "Synthetic institution", piDepartment: "Research",
    fundingSource: "No external funding", estimatedDuration: "Six months",
    ...Object.fromEntries(STAGE2_FIELDS.map(field => [field, `Synthetic protocol evidence for ${field}.`])),
  };
  const job: ApplicationScreeningJob = {
    id: 1, applicationId: 7, applicationVersion: 2, applicantId: 8,
    snapshotJson: JSON.stringify(protocol), status: "pending", attempts: 1, leaseToken: null, leaseUntil: null,
    resultJson: null, lastErrorCode: "notification_enqueue_unavailable", nextAttemptAt: now, createdAt: now, updatedAt: now,
  };
  const snapshot = parseScreeningSnapshot(job);
  const stage = (id: 1 | 2) => ({
    status: "completed", score: 90, passed: true, feedback: "Synthetic assessment.", hasRedFlags: false, issues: [],
    recommendations: [], reviewVersion: STAGE_REVIEW_VERSION, reviewedAt: now.toISOString(),
    inputFingerprint: stageReviewFingerprint(id, stageReviewInput(id, snapshot)),
    fieldScores: (id === 1 ? STAGE1_REVIEW_FIELDS : STAGE2_FIELDS).map(field => ({
      field, score: 90, feedback: "Synthetic finding.", suggestion: "",
    })),
  });
  const panel = () => Object.fromEntries(swarmDomains.map(domain => [domain, {
    signal: "clear", finding: `Synthetic evidence for ${domain}`, action: "",
  }]));
  const receipt = {
    stage1: stage(1), stage2: stage(2), swarm: { integrity: panel(), standards: panel() },
    attention: [] as string[], screeningReason: "completed", completedAt: now.toISOString(),
    outcome: "ready_for_human_decision", inAppNotificationsQueued: true, notifications: { status: "retry_pending" },
    screeningFingerprint: createHash("sha256").update(JSON.stringify([
      job.applicationId, job.applicationVersion, job.applicantId, job.snapshotJson,
    ])).digest("hex"),
  };
  return { job, protocol, receipt, read: () => decodeSubmissionScreening({ ...job, resultJson: JSON.stringify(receipt) }) };
}

describe("submission screening during notification retries", () => {
  it("only carries a completed all-clear into direct review for the exact assessed protocol", () => {
    const { job, receipt, read, protocol } = fixture();
    job.status = "completed";
    job.lastErrorCode = null;
    receipt.notifications.status = "queued";
    expect(read()).toMatchObject({ route: "standard", status: "completed" });
    const original = job.snapshotJson;
    job.snapshotJson = JSON.stringify({ ...protocol, clinicalTrialDetails: "New details." });
    expect(read()).toMatchObject({ route: "attention", outcome: "human_review_required" });
    job.snapshotJson = original;
    receipt.stage2.inputFingerprint = "old";
    expect(read()).toMatchObject({ route: "attention", status: "escalated" });
    receipt.screeningFingerprint = "";
    expect(read().route).toBe("attention");
  });
  it.each(["pending", "running"] as const)("keeps a validated screening visible while email is %s", status => {
    const { job, read } = fixture();
    job.status = status;
    expect(read()).toMatchObject({ route: "standard", status: "completed", outcome: "ready_for_human_decision" });
    expect(applicantScreeningView(read())).toEqual({ status: "completed", audience: "applicant" });
  });

  it("requires a human resolution for a completed panel that raised a concern", () => {
    const { receipt, read } = fixture();
    receipt.swarm.integrity.privacy = { signal: "clarify", finding: "Retention unclear.", action: "Specify retention." };
    expect(read().route).toBe("pending"); // contradictory all-clear
    receipt.outcome = "human_review_required";
    expect(read()).toMatchObject({ route: "attention", status: "escalated" });
  });

  it.each(["pending", "running"] as const)("routes a documented provider outage to people immediately while mail is %s", status => {
    const { job, receipt, read } = fixture();
    job.status = status;
    receipt.outcome = "human_review_required";
    receipt.screeningReason = "assessment_unavailable";
    Object.assign(receipt.swarm, { standards: "unavailable" });
    expect(read()).toMatchObject({ route: "attention", status: "escalated", outcome: "human_review_required" });

    receipt.outcome = "ready_for_human_decision";
    expect(read().route).toBe("pending");
    receipt.outcome = "human_review_required";
    Reflect.deleteProperty(receipt.swarm, "standards");
    expect(read().route).toBe("pending");
    Object.assign(receipt.swarm, { standards: { malformed: true } });
    expect(read().route).toBe("pending");
  });

  it("requires both stage receipts, consent and the exact version for a privacy stop", () => {
    const { job, protocol, receipt, read } = fixture();
    receipt.outcome = "human_review_required";
    receipt.screeningReason = "identifier_check";
    Object.assign(receipt.swarm, { integrity: "unavailable", standards: "unavailable" });
    for (const key of ["stage1", "stage2"] as const) {
      const { inputFingerprint, reviewVersion } = receipt[key];
      Object.assign(receipt, { [key]: {
        inputFingerprint, reviewVersion, status: "unavailable", score: null, passed: false,
        issues: [], unavailableReason: "provider_unavailable", retryable: false,
      } });
      expect(read().route).toBe(key === "stage1" ? "pending" : "attention");
    }
    expect(read()).toMatchObject({ status: "escalated", outcome: "human_review_required" });
    receipt.stage2.inputFingerprint = "stale";
    expect(read().route).toBe("pending");
    job.snapshotJson = JSON.stringify({ ...protocol, allowAiScreening: false });
    expect(read().route).toBe("blocked");
  });

  it.each([
    ["missing field", ({ receipt }) => receipt.stage2.fieldScores.pop()],
    ["unavailable stage", ({ receipt }) => { receipt.stage1.status = "unavailable"; }],
    ["wrong version", ({ receipt }) => { receipt.stage1.reviewVersion = "old"; }],
    ["changed submission version", ({ job }) => { job.applicationVersion++; }],
    ["changed swarm-only field", ({ job, protocol }) => { job.snapshotJson = JSON.stringify({ ...protocol, clinicalTrialDetails: "New details." }); }],
    ["mismatched stage receipt", ({ receipt }) => { receipt.stage1.inputFingerprint = receipt.stage2.inputFingerprint; }],
    ["wrong snapshot", ({ job, protocol }) => { job.snapshotJson = JSON.stringify({ ...protocol, methodology: "New protocol." }); }],
    ["incomplete swarm", ({ receipt }) => { delete receipt.swarm.standards.privacy; }],
    ["invalid attention", ({ receipt }) => { receipt.attention = ["unexpected"]; }],
    ["invalid completion date", ({ receipt }) => { receipt.completedAt = "invalid"; }],
    ["inconsistent verdict", ({ receipt }) => { receipt.stage1.passed = false; }],
    ["interrupted screening", ({ receipt }) => { receipt.screeningReason = "assessment_unavailable"; }],
    ["unrelated retry", ({ job }) => { job.lastErrorCode = "screening_processing_unavailable"; }],
    ["no email retry", ({ receipt }) => { receipt.notifications.status = "unavailable"; }],
    ["no in-app receipt", ({ receipt }) => { receipt.inAppNotificationsQueued = false; }],
  ] as [string, (data: ReturnType<typeof fixture>) => void][])("keeps %s pending", (_, mutate) => {
    const data = fixture();
    mutate(data);
    expect(data.read()).toMatchObject({ route: "pending", status: "pending" });
  });

  it("blocks invalid, superseded and unconsented submissions", () => {
    const { job, protocol, read } = fixture();
    job.snapshotJson = "{broken";
    expect(read().route).toBe("blocked");
    job.snapshotJson = JSON.stringify({ ...protocol, allowAiScreening: false });
    expect(read().route).toBe("blocked");
    job.snapshotJson = JSON.stringify(protocol);
    job.lastErrorCode = "submission_superseded";
    expect(read().route).toBe("blocked");
  });
});

describe("interrupted notification recovery", () => {
  // A claimed job interrupted before activeContext completes, or a third
  // attempt whose worker crashed and left an expired lease for the poller.
  async function recover(attempts: number, damaged = false) {
    const { job, receipt } = fixture();
    if (damaged) delete receipt.swarm.integrity.ethics;
    job.resultJson = JSON.stringify(receipt);
    job.attempts = attempts;
    if (attempts === 3) {
      job.status = "running";
      job.leaseToken = "expired";
    }
    const select = {
      from: () => select, where: () => select, orderBy: () => select, limit: () => select,
      for: async () => [{ ...job }],
    };
    const update = () => ({
      set: (patch: Partial<ApplicationScreeningJob>) => ({ where: async () => Object.assign(job, patch) }),
    });
    const tx = { select: () => select, update };
    db.mockResolvedValue({
      transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
      select: () => { throw new Error("Synthetic storage interruption"); },
      update,
    });
    const result = await runSubmissionScreeningBatch({ applicationId: job.applicationId });
    expect(result.processed).toBe(1);
    return { job, receipt, decoded: decodeSubmissionScreening(job) };
  }

  it.each([1, 2, 3])("retains completed evidence after %i attempts", async attempts => {
    const { job, receipt, decoded } = await recover(attempts);
    expect(job).toMatchObject({
      status: attempts === 1 ? "pending" : "completed", leaseUntil: null, leaseToken: null,
      lastErrorCode: "notification_enqueue_unavailable", resultJson: JSON.stringify(receipt),
    });
    expect(decoded).toMatchObject({ route: "standard", status: "completed" });
  });

  it.each([2, 3])("escalates incomplete evidence after the last attempt (%i)", async attempts => {
    const { job, decoded } = await recover(attempts, true);
    expect(job).toMatchObject({ status: "escalated", lastErrorCode: "screening_retry_exhausted" });
    expect(decoded).toMatchObject({ route: "attention", outcome: "human_review_required" });
  });
});
