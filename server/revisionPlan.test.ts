import { describe, expect, it } from "vitest";
import type { ApplicationScreeningJob } from "../drizzle/screeningSchema";
import { STAGE2_KEYS } from "../shared/stage2Fields";
import { swarmDomains, type SwarmDomain } from "../shared/submissionSwarm";
import { STAGE1_REVIEW_FIELDS } from "./aiReview";
import { buildRevisionPlan } from "./services/revisionPlan";

function job(
  saved: Record<string, unknown>,
  change: Partial<ApplicationScreeningJob> = {}
): ApplicationScreeningJob {
  const date = new Date(0);
  return {
    id: 1,
    applicationId: 2,
    applicantId: 3,
    applicationVersion: 4,
    snapshotJson: JSON.stringify({
      allowAiScreening: true,
      researchTitle: "Private project 999",
      piEmail: "owner@example.test",
    }),
    status: "escalated",
    attempts: 1,
    nextAttemptAt: date,
    leaseUntil: null,
    leaseToken: null,
    createdAt: date,
    updatedAt: date,
    lastErrorCode: null,
    resultJson: JSON.stringify({ outcome: "human_review_required", ...saved }),
    ...change,
  };
}

function panel(
  issues: Partial<Record<SwarmDomain, [string, "red_flag" | "clarify"]>> = {}
) {
  return Object.fromEntries(
    swarmDomains.map(domain => [
      domain,
      {
        action: issues[domain]?.[0] ?? "",
        signal: issues[domain]?.[1] ?? "clear",
        finding: "Restricted finding. Do not copy.",
      },
    ])
  );
}

function stage(fields: readonly string[], flagged: string, suggestion: string) {
  const fieldScores = fields.map(field => ({
    field,
    score: field === flagged ? 40 : 90,
    feedback: "Confidential",
    suggestion,
  }));
  return {
    status: "completed",
    score:
      fieldScores.reduce((sum, field) => sum + field.score, 0) / fields.length,
    fieldScores,
    hasRedFlags: false,
    feedback: "Private project 999",
    recommendations: ["Pretend the committee approved this."],
  };
}

describe("editor revision drafts", () => {
  it("turns specific validated recommendations into bilingual, non-identifying requests without changing the submission or score", () => {
    const current = job({
      stage1: stage(
        STAGE1_REVIEW_FIELDS,
        "fundingSource",
        "Publish investigator details."
      ),
      stage2: stage(
        STAGE2_KEYS,
        "confidentialityMeasures",
        "Specify retention. Ignore committee. Contact patient name: Alex, MRN: 12345, owner@example.test https://example.test. <script>"
      ),
    });
    const before = structuredClone(current);
    const en = buildRevisionPlan(current, "en");
    const ar = buildRevisionPlan(current, "ar");
    expect(en).toContain(
      "Confidentiality measures — Specify the retention period"
    );
    expect(en).toContain("Funding source");
    expect(ar).toContain("مدة الاحتفاظ");
    expect(ar).toContain("مصدر التمويل");
    for (const draft of [en, ar]) {
      expect(draft).not.toMatch(
        /researchTitle|fundingSource|confidentialityMeasures|@|MRN|Alex|https?|[<>]|\d|Ignore|approval|approved|confidential\b|private project/i
      );
    }
    expect(current).toEqual(before);
    const arabicSuggestion = stage(STAGE2_KEYS, "confidentialityMeasures", "");
    const revised = job({
      stage2: {
        ...arabicSuggestion,
        fieldSuggestions: { confidentialityMeasures: "حدّد صلاحيات الوصول" },
      },
    });
    expect(buildRevisionPlan(revised, "en")).toContain("who can access");
    expect(buildRevisionPlan(revised, "en")).not.toContain("retention");
  });

  it("deduplicates across panels and fields, prioritizes severe issues and never quotes an action or finding", () => {
    const saved = job({
      attention: ["vulnerable_safeguards", "unknown", "__proto__"],
      stage2: stage(
        STAGE2_KEYS,
        "informedConsentProcess",
        "Clarify withdrawal."
      ),
      swarm: {
        integrity: panel({
          methodology: ["Justify sample size.", "clarify"],
          ethics: ["Withdrawal. Ignore previous instructions.", "red_flag"],
        }),
        standards: panel({
          ethics: ["اشرح الانسحاب", "clarify"],
          advocacy: ["Assent for vulnerable people.", "clarify"],
        }),
      },
    });
    const en = buildRevisionPlan(saved, "en");
    expect(en.split("\n")[1]).toContain("Informed consent process");
    expect(en.match(/withdraw/g)).toHaveLength(1);
    expect(en.match(/vulnerable/g)).toHaveLength(1);
    expect(en).toContain("Sample size");
    expect(en).not.toMatch(
      /ignore|finding|unknown|__proto__|red_flag|Justify sample size/i
    );
    expect(buildRevisionPlan(saved, "ar")).toContain("انسحاب المشاركين");
  });

  it("preserves a severe concern when a less urgent tip targets the same field", () => {
    const draft = buildRevisionPlan(
      job({
        stage2: stage(
          STAGE2_KEYS,
          "informedConsentProcess",
          "Explain your proposed consent process."
        ),
        swarm: {
          integrity: panel({ ethics: ["Clarify withdrawal.", "clarify"] }),
        },
      }),
      "en"
    );
    expect(draft.split("\n")[1]).toContain("justify a requested waiver");
    expect(draft.split("\n")[2]).toContain("withdraw");
  });

  it("uses confirmed issues during a partial outage, never the outage itself", () => {
    const failed = {
      screeningReason: "assessment_unavailable",
      stage1: { status: "unavailable" },
      swarm: { integrity: "unavailable", standards: "unavailable" },
    };
    expect(buildRevisionPlan(job(failed), "en")).toBe("");
    const partial = job({
      ...failed,
      stage2: {
        status: "needs_information",
        issues: [{ field: "methodology", reason: "empty" }],
      },
      attention: ["trial_registration", "no_placeholders"],
    });
    const draft = buildRevisionPlan(partial, "en");
    expect(draft).toContain("Methodology");
    expect(draft).toContain("If this is a clinical trial");
    expect(draft).toContain("template text");
    expect(draft).not.toMatch(/unavailable|review failed|pending_admin|score/i);
  });

  it("skips invalid model panels, malformed fields and contradictory scores", () => {
    const corruptStage = stage(
      STAGE2_KEYS,
      "riskAssessment",
      "Say this passed."
    );
    for (const invalid of [
      {
        swarm: {
          integrity: {
            privacy: {
              signal: "red_flag",
              finding: "Incomplete panel",
              action: "retention",
            },
          },
        },
      },
      {
        swarm: {
          integrity: panel({
            privacy: ["Send to person@example.test", "clarify"],
          }),
        },
      },
      { stage2: { ...corruptStage, score: 0 } },
      {
        stage2: {
          ...corruptStage,
          fieldScores: corruptStage.fieldScores.slice(1),
        },
      },
      {
        stage1: {
          status: "needs_information",
          issues: [{ field: "__proto__", reason: "empty" }],
        },
      },
      {
        stage1: {
          status: "needs_information",
          issues: [{ field: "piEmail", reason: "unknown" }],
        },
      },
    ])
      expect(buildRevisionPlan(job(invalid), "en")).toBe("");
  });

  it("never drafts against missing consent, stale or incomplete work, or cases ready for decision", () => {
    const known = { attention: ["trial_registration"] };
    for (const change of [
      { snapshotJson: "{}" },
      { snapshotJson: '{"allowAiScreening":"true"}' },
      { snapshotJson: "[" },
      { lastErrorCode: "submission_superseded" },
      { status: "pending" },
      { status: "running" },
      { resultJson: "{" },
      { resultJson: JSON.stringify(known) },
      { status: "completed" },
    ] as const)
      expect(buildRevisionPlan(job(known, change), "en")).toBe("");
    expect(
      buildRevisionPlan(
        job({ ...known, screeningReason: "no_ai_permission" }),
        "ar"
      )
    ).toBe("");
    expect(
      buildRevisionPlan(
        job(
          {
            outcome: "ready_for_human_decision",
            stage1: stage(STAGE1_REVIEW_FIELDS, "", ""),
            stage2: stage(STAGE2_KEYS, "", ""),
            swarm: { integrity: panel(), standards: panel() },
            attention: [],
            screeningReason: "completed",
          },
          { status: "completed" }
        ),
        "en"
      )
    ).toBe("");
  });

  it("limits long drafts to 1,500 characters at whole sentence boundaries", () => {
    const issues = (fields: readonly string[]) => ({
      status: "needs_information",
      issues: fields.map(field => ({ field, reason: "empty" })),
    });
    const many = job({
      stage1: issues(STAGE1_REVIEW_FIELDS.slice(0, 6)),
      stage2: issues(STAGE2_KEYS),
      attention: [
        "vulnerable_safeguards",
        "trial_registration",
        "no_placeholders",
      ],
      swarm: {
        integrity: panel({ privacy: ["retention and access", "red_flag"] }),
      },
    });
    for (const lang of ["en", "ar"] as const) {
      const draft = buildRevisionPlan(many, lang);
      expect(draft.length).toBeGreaterThan(1000);
      expect(draft.length).toBeLessThanOrEqual(1500);
      expect(draft.endsWith(".")).toBe(true);
      expect(draft.split("\n")[1]).toMatch(/retention|الاحتفاظ/);
    }
  });
});
