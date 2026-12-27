import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import * as database from "../db";
import type { TrpcContext } from "../_core/context";
import * as schema from "../../drizzle/schema";
import { appeals, directory } from "../../drizzle/governanceSchema";
import { institutions, reviewInvitations } from "../../drizzle/institutionSchema";
import { applicationScreeningJobs } from "../../drizzle/screeningSchema";
import { STAGE1_REVIEW_FIELDS } from "../aiReview";
import { STAGE2_KEYS } from "../../shared/stage2Keys";
import { swarmDomains } from "../../shared/submissionSwarm";
import { formalSubmissionRevision } from "../services/submissionRevision";
import { runSubmissionScreeningBatch } from "../services/submissionScreening";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
export const isolated = !!url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname.endsWith("_test");

/** A clean answer from every AI pass. No request leaves the test. */
export function clearModel(input: { response_format?: { json_schema: { name: string } } }) {
  const name = input.response_format?.json_schema.name ?? "";
  const body = name.startsWith("swarm_")
    ? Object.fromEntries(swarmDomains.map(domain => [domain, { signal: "clear", finding: `Evidence for ${domain}`, action: "" }]))
    : { ...(name === "stage1_review" ? { score: 90 } : {}), feedback: "Synthetic assessment.", recommendations: [], hasRedFlags: false,
      fieldScores: (name === "stage1_review" ? STAGE1_REVIEW_FIELDS : STAGE2_KEYS).map(field => ({ field, score: 90, feedback: "Reviewed.", suggestion: "" })) };
  return { choices: [{ message: { content: JSON.stringify(body) } }] };
}

const protocol = {
  declarationHonesty: true, declarationNbceCertification: true, declarationConsentTruth: true, declarationAcceptPolicy: true,
  researchType: "survey_questionnaire" as const, questionnaireFileUrl: "/uploads/synthetic-questionnaire.pdf", irbCategory: "full_board" as const,
  researchTitle: "Sleep quality among adult hospital staff: an anonymous survey", principalInvestigator: "Dr Synthetic Investigator",
  piInstitution: "Synthetic University Hospital", piDepartment: "Anesthesia", stage1Passed: true, stage2Passed: true,
  fundingSource: "No external funding", estimatedDuration: "Six months",
  researchObjectives: "Measure self-reported sleep quality among adult hospital staff and compare it between day and night shifts.",
  methodology: "Cross-sectional observational survey using one validated questionnaire completed once by each participant.",
  sampleSize: "A sample of 280 adults gives a 6 percent margin of error at 95 percent confidence.",
  targetPopulation: "Adults aged 18 years or older who work at the hospital.",
  inclusionCriteria: "Adult staff aged 18 or older who agree to take part.", exclusionCriteria: "Staff on leave during the study period.",
  dataCollectionMethods: "An anonymous online questionnaire with no names, staff numbers or contact details.",
  informedConsentProcess: "Participants read an information page and agree before the first question. They can stop at any time.",
  riskAssessment: "Minimal risk. Some questions may cause mild discomfort and can be skipped.",
  benefitAssessment: "No direct benefit. Findings may improve shift planning.",
  confidentialityMeasures: "Answers are anonymous, encrypted and deleted after two years.", conflictOfInterest: "None.",
};

export function decisionFixtures(tag = randomUUID().slice(0, 8)) {
  const userIds: number[] = [], appIds: number[] = [], homes: number[] = [];
  const db = async () => (await database.getDb())!;
  const one = async (id: number) => (await database.getApplicationById(id))!;
  return {
    db, one, userIds, appIds,
    async user(label: string, role: "admin" | "user" = "user", over: Partial<schema.InsertUser> = {}) {
      const [row] = await (await db()).insert(schema.users).values({ openId: `decision-${tag}-${label}-${userIds.length}`, name: `Dr ${label}`,
        email: `${label}-${tag}-${userIds.length}@example.test`.toLowerCase(), loginMethod: "password", role, ...over });
      userIds.push(row.insertId);
      return (await database.getUserById(row.insertId))!;
    },
    async institution(name: string, status: "active" | "suspended" | "pending" = "active") {
      const [row] = await (await db()).insert(institutions).values({ name, committeeName: `${name} Ethics Committee`, kind: "university",
        contactRole: "Chair", contactEmail: "chair@example.test", requestedByUserId: 1, status });
      homes.push(row.insertId);
      return row.insertId;
    },
    setInstitution: async (id: number, status: "active" | "suspended") =>
      (await db()).update(institutions).set({ status }).where(eq(institutions.id, id)),
    seat: (user: schema.User, institutionId: number | null, isSenior = false) => database.addCommitteeMember({ userId: user.id, institutionId, isSenior,
      isActive: true, appointedAt: new Date(), qualificationReference: "Synthetic appointment reference" }),
    /** A real submission through the real submit transaction. */
    async submitted(applicant: schema.User, { screened = true, aiCategory = "exempt", authorEmail, ...over }: Partial<schema.InsertApplication> & { screened?: boolean; authorEmail?: string } = {}) {
      const id = await database.createApplication({ ...protocol, declarationCompletedAt: new Date(), piEmail: applicant.email!, applicantId: applicant.id, status: "stage2_pending", ...over });
      appIds.push(id);
      const reader = await db();
      if (authorEmail) await reader.insert(schema.researchAuthors).values({ applicationId: id, name: "Listed", email: authorEmail });
      await database.submitApplicationForReview(id, applicant.id, { allowAiScreening: true, revision: await formalSubmissionRevision(reader, await one(id)) });
      if (screened) await runSubmissionScreeningBatch({ applicationId: id });
      await reader.update(schema.applications).set({ aiCategory }).where(eq(schema.applications.id, id));
      return id;
    },
    audit: async (id: number, action: string) => (await database.getAuditLogByApplication(id)).filter(row => row.action === action)
      .map(row => ({ ...row, details: JSON.parse(row.details!) })),
    async cleanup() {
      const reader = await db();
      if (appIds.length) {
        for (const table of [appeals, applicationScreeningJobs, reviewInvitations, schema.researchAuthors, schema.reviewAssignments,
          schema.applicationVersions, schema.adverseEvents, schema.fileUploads, schema.notifications, schema.auditLog])
          await reader.delete(table).where(inArray(table.applicationId, appIds));
        await reader.delete(schema.emailOutbox).where(inArray(schema.emailOutbox.userId, userIds));
        await reader.delete(schema.applications).where(inArray(schema.applications.id, appIds));
      }
      if (homes.length) await reader.delete(institutions).where(inArray(institutions.id, homes));
      if (userIds.length) {
        await reader.delete(schema.notifications).where(inArray(schema.notifications.userId, userIds));
        await reader.delete(schema.auditLog).where(inArray(schema.auditLog.userId, userIds));
        await reader.delete(schema.committeeMembers).where(inArray(schema.committeeMembers.userId, userIds));
        await reader.delete(directory).where(inArray(directory.userId, userIds));
        await reader.delete(schema.users).where(inArray(schema.users.id, userIds));
      }
    },
  };
}

export const context = (user: schema.User | null) =>
  ({ user: user && { ...user, authLevel: "aal2" }, req: { protocol: "http", headers: {} }, res: {} }) as unknown as TrpcContext;
