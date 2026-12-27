import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createTRPCClient, httpLink } from "@trpc/client";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { and, eq, inArray, sql } from "drizzle-orm";
import superjson from "superjson";
import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { chairAuthority, chairProfiles } from "../drizzle/governanceSchema";
import * as schema from "../drizzle/schema";
import { applicationScreeningJobs } from "../drizzle/screeningSchema";
import { appeals } from "../drizzle/governanceSchema";
import { STAGE2_KEYS, type Stage2Values } from "../shared/stage2Keys";
import { testProtocol } from "../shared/testProtocol";
import { swarmDomains } from "../shared/submissionSwarm";
import type { AppRouter } from "./routers";

// Run separately on a disposable migrated loopback DB. The worker polls the
// entire queue. Playwright Chromium and Poppler's pdftotext must be installed.
const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated =
  url &&
  ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
  url.pathname.endsWith("_test");
const model = vi.hoisted(() => vi.fn());
vi.mock(import("./_core/llm"), async importOriginal => ({
  ...(await importOriginal()),
  invokeLLM: model,
}));

describe.skipIf(!isolated || process.env.IRB_VERIFY_FORMAL_WORKFLOW !== "1")(
  "formal submission, automatic screening and decision records",
  () => {
    const prefix = randomUUID();
    const userIds: number[] = [],
      appIds: number[] = [];
    let dir: string, origin: string;
    let server: Server;
    let stop: (() => Promise<void>) | undefined;
    let database: typeof import("./db");
    let db: NonNullable<Awaited<ReturnType<typeof database.getDb>>>;
    const cookies = new Map<number, string>();
    const password = randomUUID();
    let passwordHash: string;
    let owner: schema.User,
      reviewer: schema.User,
      signer: schema.User,
      admin: schema.User;
    let memberId: number;
    let getSubmissionScreeningStatus: typeof import("./services/submissionScreening").getSubmissionScreeningStatus;
    let publicApi: ReturnType<typeof caller>["verify"];
    let reviewPath: "expedited" | "full_board" = "expedited";
    let flagPrivacy: boolean | "clarify" = false;
    const forbidden = { data: { code: "FORBIDDEN" } };
    const precondition = { data: { code: "PRECONDITION_FAILED" } };

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "irb-formal-"));
      vi.stubEnv("UPLOADS_DIR", dir);
      vi.stubEnv("STORAGE_PROVIDER", "local");
      vi.stubEnv("OWNER_OPEN_ID", prefix + "owner");
      vi.stubEnv("AI_ENABLED", "1");
      vi.stubEnv("IRB_INTAKE_MODE", "open");
      vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
      vi.stubEnv("IRB_SYNTHETIC_PILOT", "false");
      vi.stubEnv("PUBLIC_SITE_URL", "https://synthetic.example.invalid");
      expect(process.env.MAIL_PROVIDER).toBe("disabled");
      const { resolveStorageProvider, UPLOADS_DIR_PATH } =
        await import("./storage");
      expect(resolveStorageProvider()).toBe("local");
      expect(UPLOADS_DIR_PATH).toBe(dir);
      database = await import("./db");
      db = (await database.getDb())!;
      // Do not touch a pre-existing assignment pool or run someone else's job.
      expect(
        await db
          .select({ id: schema.committeeMembers.id })
          .from(schema.committeeMembers)
          .where(eq(schema.committeeMembers.isActive, true))
          .limit(1)
      ).toEqual([]);
      expect(
        await db
          .select({ id: applicationScreeningJobs.id })
          .from(applicationScreeningJobs)
          .where(
            inArray(applicationScreeningJobs.status, ["pending", "running"])
          )
          .limit(1)
      ).toEqual([]);
      const { appRouter } = await import("./routers");
      const { createContext } = await import("./_core/context");
      const { registerNativeAuthRoutes } = await import("./_core/nativeAuth");
      passwordHash = await (
        await import("./_core/passwords")
      ).hashPassword(password);
      const { STAGE1_REVIEW_FIELDS } = await import("./aiReview");
      model.mockImplementation(async input => {
        const name = input.response_format.json_schema.name;
        if (name === "review_path")
          return { choices: [{ message: { content: JSON.stringify({ category: reviewPath, signals: [],
            reason_en: "Synthetic reading of the study.", reason_ar: "قراءة تجريبية للدراسة." }) } }] };
        const first = name === "stage1_review";
        const body = name.startsWith("swarm_")
          ? Object.fromEntries(
              swarmDomains.map(domain => [
                domain,
                flagPrivacy &&
                name === "swarm_standards" &&
                domain === "privacy"
                  ? {
                      signal: flagPrivacy === "clarify" ? "clarify" : "red_flag",
                      finding: flagPrivacy === "clarify" ? "Verify source anonymity." : "Missing oversight.",
                      action: "Ask the committee for safeguards.",
                    }
                  : {
                      signal: "clear",
                      finding: "Synthetic evidence for " + domain,
                      action: "",
                    },
              ])
            )
          : {
              ...(first ? { score: 90 } : {}),
              feedback: "Synthetic assessment.",
              recommendations: [],
              hasRedFlags: !first && flagPrivacy === "clarify",
              fieldScores: (first ? STAGE1_REVIEW_FIELDS : STAGE2_KEYS).map(
                field => ({
                  field,
                  score: !first && flagPrivacy === "clarify" ? 61 : 90,
                  feedback: "Evidence reviewed.",
                  suggestion: "",
                })
              ),
            };
        return { choices: [{ message: { content: JSON.stringify(body) } }] };
      });
      const { registerExportRoutes } = await import("./_core/exportRoutes");
      const app = express();
      app.use(express.json());
      registerNativeAuthRoutes(app);
      app.use(
        "/api/trpc",
        createExpressMiddleware({ router: appRouter, createContext })
      );
      registerExportRoutes(app);
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw Error("Missing local listener");
      origin = "http://127.0.0.1:" + address.port;
      publicApi = caller(null).verify;
      owner = await account("owner", "admin");
      reviewer = await account("reviewer");
      signer = await account("signer");
      admin = await account("unappointed", "admin");
      // Give the independent reviewer the lightest workload, even when running
      // a single example by name or changing the order of these tests.
      const appoint = (user: schema.User, isSenior = false) =>
        database.addCommitteeMember({
          userId: user.id,
          isActive: true,
          isSenior,
          totalAssignments: isSenior ? 20 : 0,
          qualificationReference: "Synthetic appointment only",
          appointedAt: new Date(),
          appointedByUserId: owner.id,
        });
      memberId = await appoint(reviewer);
      await appoint(signer, true);
      await appoint(owner, true);
      const screening = await import("./services/submissionScreening");
      getSubmissionScreeningStatus = screening.getSubmissionScreeningStatus;
      stop = screening.startSubmissionScreeningWorker();
    }, 30_000);

    beforeEach(() => {
      vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
      flagPrivacy = false;
      model.mockClear();
    });

    afterAll(async () => {
      try {
        await stop?.();
        if (server)
          await new Promise<void>(resolve => server.close(() => resolve()));
        if (appIds.length) {
          for (const table of [
            appeals,
            applicationScreeningJobs,
            schema.reviewAssignments,
            schema.applicationVersions,
            schema.aiSwarmReviews,
            schema.notifications,
            schema.auditLog,
          ]) {
            await db.delete(table).where(inArray(table.applicationId, appIds));
          }
          await db
            .delete(schema.applications)
            .where(inArray(schema.applications.id, appIds));
        }
        if (userIds.length) {
          await db
            .delete(chairProfiles)
            .where(inArray(chairProfiles.userId, userIds));
          await db
            .delete(chairAuthority)
            .where(inArray(chairAuthority.userId, userIds));
          await db
            .delete(schema.auditLog)
            .where(inArray(schema.auditLog.userId, userIds));
          // Refund only the calls scoped to this run's synthetic accounts.
          const budget = schema.llmUsageDaily;
          const scopes = userIds.flatMap(id => ["user:" + id, "screening:" + id]);
          const reservations = await db
            .select()
            .from(budget)
            .where(inArray(budget.scope, scopes));
          for (const { day, count } of reservations) {
            await db
              .update(budget)
              .set({ count: sql`GREATEST(0, ${budget.count} - ${count})` })
              .where(and(eq(budget.scope, "global"), eq(budget.day, day)));
          }
          await db.delete(budget).where(inArray(budget.scope, scopes));
          await db
            .delete(schema.committeeMembers)
            .where(inArray(schema.committeeMembers.userId, userIds));
          await db
            .delete(schema.users)
            .where(inArray(schema.users.id, userIds));
        }
      } finally {
        vi.unstubAllEnvs();
        if (dir) await rm(dir, { recursive: true, force: true });
        await database?.closeDatabase();
      }
    });

    function caller(user: schema.User | null) {
      return createTRPCClient<AppRouter>({
        links: [
          httpLink({
            url: origin + "/api/trpc",
            transformer: superjson,
            headers: () => ({ cookie: user ? cookies.get(user.id)! : "" }),
          }),
        ],
      });
    }

    async function account(label: string, role: "admin" | "user" = "user") {
      const [row] = await db.insert(schema.users).values({
        openId: prefix + label,
        name: "Synthetic " + label,
        email: prefix + label + "@example.invalid",
        loginMethod: "password",
        role,
        passwordHash,
      });
      userIds.push(row.insertId);
      const user = (await database.getUserById(row.insertId))!;
      const res = await fetch(origin + "/api/auth/login", {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: user.email, password }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        ok: true,
        role,
        openId: user.openId,
      });
      const cookie = res.headers.get("set-cookie")!.split(";")[0];
      cookies.set(user.id, cookie);
      return user;
    }

    const fields = Object.fromEntries(
      STAGE2_KEYS.map(key => [key, testProtocol[key]])
    ) as Stage2Values;

    async function submit(
      applicant: schema.User,
      intakeChannel: "traditional" | "chatbot",
      allowAiScreening: boolean,
      claimReview = true,
      irbCategory: "expedited" | "full_board" = "expedited",
      { retrospectiveDataSource, ...protocol }: Partial<Stage2Values> & { retrospectiveDataSource?: string } = {}
    ) {
      const api = caller(applicant).application;
      const { id } = await api.create.mutate({ intakeChannel });
      appIds.push(id);
      await api.saveDeclaration.mutate({
        id,
        declarationHonesty: true,
        declarationNbceCertification: true,
        declarationConsentTruth: true,
        declarationAcceptPolicy: true,
      });
      await api.saveStage1.mutate({
        id,
        researchType: retrospectiveDataSource ? "retrospective" : "observational",
        retrospectiveDataSource,
        researchTitle: "Synthetic workflow test only",
        principalInvestigator: "Synthetic Investigator",
        piEmail: applicant.email!,
        piInstitution: "Synthetic institution",
        piDepartment: "Research",
        fundingSource: "No external funding",
        estimatedDuration: "Six months",
      });

      // Applicants cannot choose a path. Give this case the one under test.
      reviewPath = irbCategory;
      await db.update(schema.applications).set({ irbCategory }).where(eq(schema.applications.id, id));
      await api.saveStage2.mutate({ id, ...fields, ...protocol });
      const readiness = await api.getSubmissionReadiness.query({ id });
      expect(readiness).toMatchObject({ canSubmit: true });
      const revision = readiness.submissionRevision!;
      expect(revision).toMatch(/^[a-f0-9]{64}$/);
      if (!allowAiScreening) {
        await expect(
          api.submit.mutate({ id, revision, allowAiScreening: false as true })
        ).rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
        return id;
      }
      expect(
        await api.submit.mutate({ id, revision, allowAiScreening })
      ).toMatchObject({
        success: true,
        assignedMembers: 0,
        alreadySubmitted: false,
        reviewStatus: "queued",
      });
      expect(
        await api.submit.mutate({ id, revision, allowAiScreening })
      ).toMatchObject({
        alreadySubmitted: true,
      });
      if (claimReview)
        await caller(reviewer).work.act.mutate({
          applicationId: id,
          round: 1,
          action: "review",
        });
      return id;
    }

    function assertPdf(
      bytes: Buffer,
      irbNumber: string,
      status: "APPROVED" | "RETRACTED"
    ) {
      expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
      const text = execFileSync("pdftotext", ["-", "-"], {
        input: bytes,
        encoding: "utf8",
      });
      expect(text).toContain(status);
      expect(text.replace(/\s/g, "")).toContain(
        "https://synthetic.example.invalid/verify/" + irbNumber
      );
      expect(text).not.toMatch(
        /@example\.invalid|confidential withdrawal|private minutes|private authority|PRIVATE-SITE-17/i
      );
    }

    async function checkPdf(
      path: string,
      privateUrl: string,
      irbNumber: string,
      status: "APPROVED" | "RETRACTED"
    ) {
      expect(privateUrl).toMatch(/^\/uploads\/certificates\/[\w-]+\.pdf$/);
      const name = basename(privateUrl);
      const bytes = await readFile(join(dir, "certificates", name));
      assertPdf(bytes, irbNumber, status);
      const backups = join(dir, "certificate-backups");
      const days = await readdir(backups);
      const copies = await Promise.all(
        days.map(day => readFile(join(backups, day, name)).catch(() => null))
      );
      expect(copies.some(copy => copy?.equals(bytes))).toBe(true);
      expect(path).toBe("/api/export/public-certificate/" + irbNumber);
      const response = await fetch(origin + path, { redirect: "error" });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect(response.headers.get("cache-control")).toContain("no-store");
      assertPdf(Buffer.from(await response.arrayBuffer()), irbNumber, status);
    }

    const authority = {
      issuingInstitution: "Private authority synthetic institution",
      ncbeRegistrationReference: "Private authority synthetic registration",
      signatoryAuthorizationReference: "Private authority synthetic delegation",
      signatoryVerified: true,
    } as const;

    function proposal(id: number, decision: "approved" | "rejected") {
      return {
        applicationId: id,
        round: 1,
        decision,
        notes: "Synthetic committee rationale verified.",
        ...authority,
        ...(decision === "approved" && {
          approvalPacketVerified: true as const,
        }),
        minutesReference: "Synthetic private minutes",
        independent: true,
        assessedCategory: "expedited",
        confirm: "DECIDE-" + id,
      } as const;
    }

    function vote(reviewId: number, decision: "approved" | "rejected") {
      return {
        reviewId,
        decision,
        comments: "Synthetic independent recommendation.",
        independent: true,
      } as const;
    }

    async function assertUsage(applicant: schema.User, count: number) {
      expect(model).toHaveBeenCalledTimes(count);
      const usage = await db
        .select()
        .from(schema.llmUsageDaily)
        .where(inArray(schema.llmUsageDaily.scope, ["user:" + applicant.id, "screening:" + applicant.id]));
      expect(usage.reduce((sum, row) => sum + row.count, 0)).toBe(count);
      // Screening never uses the applicant's own allowance.
      expect(usage.every(row => row.scope.startsWith("screening:"))).toBe(true);
    }

    it("screens once, requires an independent vote and signer, then replaces public approval on withdrawal", async () => {
      const applicant = await account("traditional");
      const id = await submit(applicant, "traditional", true);
      await expect(
        caller(null).application.submit.mutate({
          id,
          revision: "a".repeat(64),
          allowAiScreening: true,
        })
      ).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
      await vi.waitFor(
        async () =>
          expect(await getSubmissionScreeningStatus(id)).toMatchObject({
            status: "completed",
            outcome: "ready_for_human_decision",
          }),
        { timeout: 10_000 }
      );
      expect(
        model.mock.calls.map(
          ([input]) => input.response_format.json_schema.name
        )
      ).toEqual([
        "review_path",
        "stage1_review",
        "stage2_review",
        "swarm_integrity",
        "swarm_standards",
      ]);
      expect(JSON.stringify(model.mock.calls)).not.toMatch(
        /@example\.invalid|Synthetic Investigator|Synthetic institution/
      );
      const jobs = await db
        .select()
        .from(applicationScreeningJobs)
        .where(eq(applicationScreeningJobs.applicationId, id));
      expect(jobs).toMatchObject([{ status: "completed", attempts: 1 }]);
      expect(
        (await caller(owner).application.getById.query({ id })).screening
      ).toMatchObject({
        swarm: {
          integrity: { ethics: { signal: "clear" } },
          standards: { privacy: { signal: "clear" } },
        },
      });
      expect(
        (await caller(owner).aiSwarm.formalQueue.query({})).entries
      ).toContainEqual({ id, version: 1, route: "standard" });
      expect(
        (await caller(signer).application.getById.query({ id })).decisionRoute
      ).toEqual("standard");
      expect(
        (await caller(applicant).application.getById.query({ id }))
          .decisionRoute
      ).toBeUndefined();
      for (const user of [applicant, reviewer, signer, admin]) {
        expect(
          (await caller(user).application.getById.query({ id })).screening
        ).toEqual({ status: "completed", audience: "applicant" });
        const restricted = caller(user).aiSwarm;
        await expect(restricted.formalQueue.query({})).rejects.toMatchObject(
          forbidden
        );
        await expect(
          restricted.byApplication.query({ applicationId: id })
        ).rejects.toMatchObject(forbidden);
        await expect(restricted.advisoryQueue.query({})).rejects.toMatchObject(
          forbidden
        );
        await expect(
          restricted.run.mutate({ applicationId: id })
        ).rejects.toMatchObject(forbidden);
      }
      await assertUsage(applicant, 5);
      const decide = (user: schema.User) =>
        caller(user).admin.finalDecision.mutate(proposal(id, "approved"));
      await expect(decide(signer)).rejects.toMatchObject(precondition);
      const review = (
        await caller(reviewer).review.myPendingReviews.query()
      ).find(row => row.applicationId === id)!;
      expect(review).toMatchObject({
        applicationId: id,
        committeeMemberId: memberId,
        status: "pending",
      });
      const approvalVote = vote(review.id, "approved");
      await expect(
        caller(applicant).review.submitReview.mutate(approvalVote)
      ).rejects.toMatchObject(forbidden);
      expect(
        await caller(reviewer).review.submitReview.mutate(approvalVote)
      ).toMatchObject({ success: true, approvals: 1, rejections: 0 });
      for (const user of [applicant, reviewer, admin])
        await expect(decide(user)).rejects.toMatchObject(forbidden);
      vi.stubEnv("IRB_ISSUANCE_ENABLED", "false");
      await expect(decide(signer)).rejects.toMatchObject(precondition);
      expect(await database.getApplicationById(id)).toMatchObject({
        humanDecisionAt: null,
        humanDecisionByUserId: null,
        approvedAt: null,
        irbNumber: null,
        certificateUrl: null,
      });
      vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
      const proposed = proposal(id, "approved");
      const api = caller(signer).admin.finalDecision;
      for (const field of [
        "issuingInstitution",
        "ncbeRegistrationReference",
        "signatoryAuthorizationReference",
        "minutesReference",
        "signatoryVerified",
      ] as const) {
        const incomplete = { ...proposed };
        Reflect.deleteProperty(incomplete, field);
        await expect(api.mutate(incomplete)).rejects.toMatchObject({
          data: { code: "BAD_REQUEST" },
        });
      }
      for (const invalid of [
        "    ",
        "a".repeat(201),
        "test\nentry",
        "test\u202Eentry",
      ]) {
        await expect(
          api.mutate({ ...proposed, ncbeRegistrationReference: invalid })
        ).rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
      }
      expect(
        (await database.getAuditLogByApplication(id)).some(
          row => row.action === "admin_approved"
        )
      ).toBe(false);
      await expect(
        api.mutate({ ...proposed, approvalPacketVerified: undefined })
      ).rejects.toMatchObject(precondition);
      expect(await database.availableSignerFor(applicant.id)).toBe(true);
      const result = await decide(signer);
      expect(result).toMatchObject({
        success: true,
        certificatePending: false,
      });
      const irbNumber = result.irbNumber!;
      const register = () => caller(owner).certificateRegister.list.query({ number: irbNumber });
      const { copySaved, ...original } = (await register()).entries[0];
      expect(copySaved).toBe(true);
      expect(await database.getApplicationById(id)).toMatchObject({
        status: "approved",
        humanDecisionByUserId: signer.id,
        humanDecisionAt: expect.any(Date),
        certificateUrl: result.certificateUrl,
      });

      const verification = await publicApi.verifyIrb.query({ irbNumber });
      expect(verification).toMatchObject({
        found: true,
        retracted: false,
        hasCertificate: true,
      });
      const applicantView = await caller(applicant).application.getById.query({
        id,
      });
      expect(JSON.stringify([result, applicantView, verification])).not.toMatch(
        /private minutes|private authority/i
      );
      const approval = await publicApi.certificateDownload.mutate({
        irbNumber,
        kind: "certificate",
      });
      await checkPdf(
        approval.url,
        result.certificateUrl!,
        irbNumber,
        "APPROVED"
      );

      const withdrawal = {
        applicationId: id,
        reason: "Synthetic confidential withdrawal",
        minutesReference: "Synthetic private minutes",
        independent: true,
      } as const;
      await expect(
        caller(reviewer).admin.retractApplication.mutate(withdrawal)
      ).rejects.toMatchObject(forbidden);
      const revoked =
        await caller(owner).admin.retractApplication.mutate(withdrawal);
      expect(await database.getApplicationById(id)).toMatchObject({
        status: "retracted",
        humanDecisionByUserId: signer.id,
        retractedByUserId: owner.id,
      });
      const current = await publicApi.verifyIrb.query({ irbNumber });
      expect(current).toMatchObject({
        found: true,
        retracted: true,
        hasRetractionCertificate: true,
      });
      expect(JSON.stringify(current)).not.toContain(withdrawal.reason);
      const { saveDecisionCopy, recoverDecisionCopies } = await import("./services/decisionArchive");
      const entry = (await register()).entries[0];
      expect(entry).toMatchObject({ status: "retracted", copySaved: true });
      await db.update(schema.applications).set({ retractionCertificateUrl: null }).where(eq(schema.applications.id, id));
      expect((await register()).entries[0].copySaved).toBe(false);
      await expect(caller(owner).certificateRegister.retry.mutate(original))
        .rejects.toMatchObject({ data: { code: "CONFLICT" } });
      const missing = (await database.getApplicationById(id))!;
      await expect(saveDecisionCopy({ ...missing, status: "approved", retractedAt: null, retractedByUserId: null }))
        .rejects.toThrow("Decision changed");
      expect(await recoverDecisionCopies(id - 1, new Date(missing.retractedAt!.getTime() + 61_000)))
        .toMatchObject({ saved: 1 });
      expect((await register()).entries[0].copySaved).toBe(true);
      const repaired = (await database.getApplicationById(id))!;
      expect(repaired.certificateUrl).toBe(result.certificateUrl);
      expect(repaired.retractionCertificateUrl).toBeTruthy();
      expect(await database.attachDecisionCertificate(missing, "should-not-replace")).toBe(false);
      expect(await saveDecisionCopy(missing)).toBe(repaired.retractionCertificateUrl);
      await expect(
        publicApi.certificateDownload.mutate({ irbNumber, kind: "certificate" })
      ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
      const notice = await publicApi.certificateDownload.mutate({
        irbNumber,
        kind: "retraction",
      });
      expect(notice.url).toBe(approval.url);
      await checkPdf(
        approval.url,
        revoked.retractionCertificateUrl,
        irbNumber,
        "RETRACTED"
      );
      const audit = await database.getAuditLogByApplication(id);
      const record = audit.find(row => row.action === "admin_approved");
      expect(JSON.parse(record!.details!)).toMatchObject({
        ...authority,
        minutesReference: proposed.minutesReference,
        independent: true,
      });
      const signerExport = await database.exportUserData(signer.id);
      expect(
        signerExport.auditTrail.find(row => row.id === record!.id)
      ).toMatchObject({
        action: "admin_approved",
        details: null,
      });
      expect(JSON.stringify(signerExport)).not.toMatch(/private authority/i);
      const self = caller(applicant);
      const exportData = await database.exportUserData(applicant.id);
      const detail = await self.application.getById.query({ id });
      const list = await self.application.myApplications.query();
      expect(detail).toMatchObject({
        decisionVerified: true,
        status: "retracted",
      });
      expect(list.find(item => item.id === id)).toMatchObject({
        decisionVerified: true,
      });
      for (const view of [detail, list, exportData]) {
        expect(JSON.stringify(view)).not.toMatch(
          /humanDecisionByUserId|retractedByUserId|adminNotes|private authority|private minutes|\/uploads\/certificates/i
        );
      }
      const withdrawerExport = await database.exportUserData(owner.id);
      expect(
        withdrawerExport.auditTrail.find(
          item => item.action === "admin_retracted"
        )
      ).toMatchObject({ details: null });
      expect(audit.map(row => row.action)).toEqual(
        expect.arrayContaining([
          "application_submitted",
          "ai_submission_screened",
          "admin_approved",
          "admin_retracted",
        ])
      );
    }, 60_000);

    it("escalates a flagged protocol, keeps rejection private and screens a new revision after independent appeal", async () => {
      const applicant = await account("chatbot");
      flagPrivacy = true;
      const flagged = await submit(applicant, "chatbot", true);
      await vi.waitFor(
        async () =>
          expect(await getSubmissionScreeningStatus(flagged)).toMatchObject({
            status: "escalated",
            outcome: "human_review_required",
            swarm: { standards: { privacy: { signal: "red_flag" } } },
          }),
        { timeout: 10_000 }
      );
      expect(await database.getApplicationById(flagged)).toMatchObject({
        status: "under_review",
        humanDecisionAt: null,
        irbNumber: null,
        certificateUrl: null,
      });
      await assertUsage(applicant, 5);
      // A flag alone cannot issue a decision or a public certificate.
      const second = (
        await caller(reviewer).review.myPendingReviews.query()
      ).find(row => row.applicationId === flagged)!;
      const reject = {
        ...proposal(flagged, "rejected"),
        signatoryAuthorizationReference: "Private authority synthetic updated delegation",
      };
      const chair = caller(signer);
      await expect(
        chair.admin.finalDecision.mutate(reject)
      ).rejects.toMatchObject(precondition);
      await caller(reviewer).review.submitReview.mutate(
        vote(second.id, "rejected")
      );
      expect(
        (await caller(owner).aiSwarm.formalQueue.query({})).entries
      ).toContainEqual({ id: flagged, version: 1, route: "attention" });
      expect(
        (await chair.application.getById.query({ id: flagged })).decisionRoute
      ).toEqual("attention");
      await expect(
        chair.admin.finalDecision.mutate(reject)
      ).rejects.toMatchObject(precondition);
      const escalationResolution =
        "Private escalation reviewed against the committee record.";
      await expect(
        chair.admin.finalDecision.mutate({ ...reject, escalationResolution })
      ).rejects.toMatchObject(precondition);
      const committeeVote = {
        roster: 7,
        attending: 5,
        supporting: 4,
        chairOrDelegatePresent: true,
        castingVoteForDecision: false,
      } as const;
      const negative = await chair.admin.finalDecision.mutate({
        ...reject,
        escalationResolution,
        committeeVote,
      });
      const noticeLog = (await database.getAuditLogByApplication(flagged)).find(
        row => row.action === "admin_rejected"
      );
      expect(await chair.admin.signingDefaults.query()).toEqual({
        issuingInstitution: reject.issuingInstitution,
        ncbeRegistrationReference: reject.ncbeRegistrationReference,
        signatoryAuthorizationReference: reject.signatoryAuthorizationReference,
      });
      expect(JSON.parse(noticeLog!.details!)).toMatchObject({
        screeningVersion: 1,
        screeningRoute: "attention",
        escalationResolution,
        committeeVote,
      });
      expect(
        JSON.stringify(
          await caller(applicant).application.getById.query({ id: flagged })
        )
      ).not.toContain(escalationResolution);
      expect(negative).toMatchObject({
        success: true,
        irbNumber: null,
        certificatePending: false,
      });
      expect(negative.certificateUrl).toMatch(
        /^\/uploads\/certificates\/app-\d+-\d+\.pdf$/
      );
      const denial = await readFile(
        join(dir, "certificates", basename(negative.certificateUrl!))
      );
      const denialText = execFileSync("pdftotext", ["-", "-"], {
        input: denial,
        encoding: "utf8",
      });
      expect(denialText).toContain("REJECTED");
      expect(denialText).not.toMatch(
        /private minutes|private authority|@example\.invalid|APPROVED/
      );
      expect(
        await publicApi.verifyIrb.query({ irbNumber: "APPLICATION-" + flagged })
      ).toEqual({ found: false });
      const petition = {
        applicationId: flagged,
        round: 1,
        grounds: "Please review the synthetic privacy controls again.",
      };
      expect(
        await caller(applicant).governance.appeal.mutate(petition)
      ).toEqual({ success: true });
      const [appeal] = await caller(owner).governance.pending.query();
      expect(appeal).toMatchObject({
        applicationId: flagged,
        originalSignerId: signer.id,
      });
      const resolution = {
        appealId: appeal.id,
        applicationId: flagged,
        independent: true,
        outcome: "reopened",
        resolution: "Request a full independent reassessment.",
      } as const;
      await expect(
        chair.governance.resolve.mutate(resolution)
      ).rejects.toMatchObject(forbidden);
      await caller(owner).governance.resolve.mutate(resolution);
      expect(await database.getApplicationById(flagged)).toMatchObject({
        status: "resubmission_required",
        irbNumber: null,
        certificateUrl: null,
      });

      // The revised submission receives a new job and cannot reuse the original vote.
      flagPrivacy = false;
      const revised = caller(applicant).application;
      await revised.saveStage2.mutate({
        id: flagged,
        ...fields,
        confidentialityMeasures:
          "Revised synthetic privacy controls for committee review.",
      });
      expect(
        await revised.submit.mutate({
          id: flagged,
          revision: (
            await revised.getSubmissionReadiness.query({ id: flagged })
          ).submissionRevision!,
          allowAiScreening: true,
        })
      ).toMatchObject({ alreadySubmitted: false, reviewStatus: "queued" });
      await vi.waitFor(
        async () =>
          expect(await getSubmissionScreeningStatus(flagged)).toMatchObject({
            status: "completed",
            outcome: "ready_for_human_decision",
          }),
        { timeout: 10_000 }
      );
      expect(await database.getApplicationById(flagged)).toMatchObject({
        submissionCount: 2,
        humanDecisionAt: null,
        humanDecisionByUserId: null,
        irbNumber: null,
        certificateUrl: null,
      });
      await caller(reviewer).work.act.mutate({
        applicationId: flagged,
        round: 2,
        action: "review",
      });
      expect(
        (await database.getReviewsByApplication(flagged))
          .map(row => row.status)
          .sort()
      ).toEqual(["expired", "pending"]);
      expect(JSON.stringify(model.mock.calls.slice(5))).toContain(
        "Revised synthetic privacy controls"
      );
      await expect(
        chair.admin.finalDecision.mutate(reject)
      ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
      await assertUsage(applicant, 10);
    }, 60_000);

    it("gives one editor the lease, one reviewer the slot, and one signer the delegated decision", async () => {
      const applicant = await account("shared");
      const id = await submit(applicant, "traditional", true, false, "expedited", {
        methodology: "Observational cross-sectional survey of adults in the community.",
        riskAssessment: "Minimal risk of disclosure.",
        targetPopulation: "Adult community members",
      });
      const editor = caller(signer),
        management = caller(owner),
        reader = caller(reviewer);
      const ticket = { applicationId: id, round: 1 };
      const entries = async (user: schema.User) =>
        (await caller(user).work.list.query({})).entries.filter(
          row => row.id === id
        );
      await expect(caller(applicant).work.list.query({})).rejects.toMatchObject(
        forbidden
      );
      await expect(
        reader.application.getById.query({ id })
      ).rejects.toMatchObject(forbidden);
      expect(await entries(reviewer)).toMatchObject([
        { title: null, claim: "open", canReview: true },
      ]);
      expect(await entries(admin)).toMatchObject([{ id, claim: "open" }]);
      const alerts = (
        await db
          .select()
          .from(schema.notifications)
          .where(eq(schema.notifications.applicationId, id))
      ).filter(item => item.title.startsWith("New committee work"));
      expect(alerts.map(item => item.userId).sort()).toEqual(
        [owner.id, admin.id, signer.id, reviewer.id].sort()
      );
      expect(JSON.stringify(alerts)).not.toContain(applicant.email!);
      const conflict = { data: { code: "CONFLICT" } };
      await expect(
        reader.work.act.mutate({ ...ticket, action: "take" })
      ).rejects.toMatchObject(forbidden);
      const take = { ...ticket, action: "take" as const };
      const claims = await Promise.allSettled([
        editor.work.act.mutate(take),
        management.work.act.mutate(take),
      ]);
      expect(claims.filter(r => r.status === "fulfilled")).toHaveLength(1);
      const [initial] = await entries(owner);
      const release = {
        ...ticket,
        action: "release" as const,
        expectedClaim: initial.claimToken!,
      };
      await management.work.act.mutate(release);
      await editor.work.act.mutate(take);
      await expect(management.work.act.mutate(release)).rejects.toMatchObject(
        conflict
      );
      expect(await entries(owner)).toMatchObject([{ claim: "taken" }]);
      expect(await entries(signer)).toMatchObject([{ claim: "mine" }]);
      await expect(
        management.work.plan.query({ ...ticket, lang: "en" })
      ).rejects.toMatchObject(conflict);
      const reviews = await Promise.allSettled(
        [reader, management].map(api =>
          api.work.act.mutate({ ...ticket, action: "review" })
        )
      );
      expect(reviews.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(await entries(reviewer)).toEqual([]);
      const [review] = await database.getReviewsByApplication(id);
      const assigned =
        review.committeeMemberId === memberId ? reader : management;
      await vi.waitFor(
        async () =>
          expect(await getSubmissionScreeningStatus(id)).toMatchObject({
            route: "standard",
          }),
        { timeout: 10000 }
      );
      const direct = {
        ...proposal(id, "approved"),
        decisionBasis: "delegated" as const,
      };
      await expect(
        management.admin.finalDecision.mutate(direct)
      ).rejects.toMatchObject(conflict);
      await expect(
        editor.admin.finalDecision.mutate({
          ...proposal(id, "rejected"),
          decisionBasis: "delegated",
        })
      ).rejects.toMatchObject(precondition);
      const reason = "Waiting for a signed supporting record.";
      for (const [pause, resume] of [
        ["hold", "resume"],
        ["archive", "restore"],
      ] as const) {
        await editor.work.act.mutate({ ...ticket, action: pause, reason });
        expect(await entries(signer)).toHaveLength(0);
        expect(
          (
            await management.work.list.query(
              pause === "hold" ? { held: true } : { archived: true }
            )
          ).entries
        ).toContainEqual(expect.objectContaining({ id, reason }));
        expect(
          (await assigned.review.myPendingReviews.query()).some(
            x => x.id === review.id
          )
        ).toBe(false);
        await expect(
          assigned.review.submitReview.mutate(vote(review.id, "approved"))
        ).rejects.toMatchObject(conflict);
        await expect(
          editor.admin.finalDecision.mutate(direct)
        ).rejects.toMatchObject(conflict);
        await editor.work.act.mutate({ ...ticket, action: resume });
        await editor.work.act.mutate(take);
      }
      const decisions = await Promise.allSettled([
        editor.admin.finalDecision.mutate(direct),
        editor.admin.finalDecision.mutate(direct),
      ]);
      expect(decisions.filter(r => r.status === "fulfilled")).toHaveLength(1);
      const signed = await database.getApplicationById(id);
      expect(signed).toMatchObject({
        status: "approved",
        humanDecisionByUserId: signer.id,
        irbNumber: expect.any(String),
      });
      for (const user of [owner, signer, admin, reviewer])
        expect(await entries(user)).toHaveLength(0);
      expect(
        (await assigned.review.myPendingReviews.query()).some(
          r => r.applicationId === id
        )
      ).toBe(false);
      expect(
        (await editor.work.list.query({ approved: true })).entries.some(
          row => row.id === id
        )
      ).toBe(true);
      await editor.admin.retractApplication.mutate({
        applicationId: id,
        reason: "Synthetic documented withdrawal",
        minutesReference: "Synthetic meeting record",
        independent: true,
      });
      expect(await database.getApplicationById(id)).toMatchObject({
        status: "retracted",
        retractedByUserId: signer.id,
      });
      const activity = (
        await management.memberStatistics.activity.query({ userId: signer.id })
      ).entries.filter(x => x.applicationId === id);
      expect(
        activity.filter(
          x => x.action === "admin_approved" && x.actorRole === "senior"
        )
      ).toHaveLength(1);
      expect(activity.some(x => x.action === "admin_retracted")).toBe(true);
      const notices = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.applicationId, id));
      const approved = notices.filter(item =>
        item.title.startsWith("Expedited approval")
      );
      expect(approved.map(row => row.userId).sort()).toEqual(
        [owner.id, reviewer.id, signer.id].sort()
      );
      expect(approved.every(row => row.message.includes("#" + id))).toBe(true);
      const notified = notices.filter(item =>
        item.message.includes("admin_approved")
      );
      expect(notified.map(row => row.userId).sort()).toEqual(
        [owner.id, admin.id].sort()
      );
      await assertUsage(applicant, 5);
    }, 60_000);

    it("permits a senior editor to request a revision without overwriting the submission", async () => {
      flagPrivacy = true;
      const applicant = await account("revise");
      const id = await submit(applicant, "chatbot", true, false);
      const ticket = { applicationId: id, round: 1 };
      const staff = caller(signer).work;
      await staff.act.mutate({ ...ticket, action: "take" });
      await vi.waitFor(
        async () =>
          expect(await getSubmissionScreeningStatus(id)).toMatchObject({
            route: "attention",
          }),
        { timeout: 10000 }
      );
      const original = await database.getApplicationById(id);
      const before = await database.getApplicationVersions(id);
      const { draft } = await staff.plan.query({ ...ticket, lang: "en" });
      expect(draft.length).toBeGreaterThan(20);
      await expect(
        caller(applicant).work.plan.query({ ...ticket, lang: "en" })
      ).rejects.toMatchObject(forbidden);
      await expect(
        staff.act.mutate({ ...ticket, action: "revise", reason: "Fix" })
      ).rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
      await staff.act.mutate({ ...ticket, action: "revise", reason: draft });
      expect(await database.getApplicationVersions(id)).toEqual(before);
      expect(await database.getApplicationById(id)).toMatchObject({
        status: "resubmission_required",
        methodology: original!.methodology,
        rejectionReason: draft,
        irbNumber: null,
        humanDecisionAt: null,
      });
      await expect(
        staff.act.mutate({ ...ticket, action: "take" })
      ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
      await assertUsage(applicant, 5);
    }, 60_000);

    it("preserves a draft without any job or model charge when screening consent is declined", async () => {
      const applicant = await account("private");
      const noPermission = await submit(applicant, "chatbot", false);
      expect(await database.getApplicationVersions(noPermission)).toHaveLength(
        0
      );
      expect(
        (await database.getApplicationById(noPermission))?.submittedAt
      ).toBeNull();
      expect(
        await db
          .select()
          .from(applicationScreeningJobs)
          .where(eq(applicationScreeningJobs.applicationId, noPermission))
      ).toHaveLength(0);
      await assertUsage(applicant, 0);
      expect(await database.getApplicationById(noPermission)).toMatchObject({
        humanDecisionAt: null,
        irbNumber: null,
        certificateUrl: null,
      });
    }, 60_000);
    it("lets one authorized senior confirm a screened, provisional request without fabricated minutes or votes", async () => {
      const applicant = await account("provisional");
      const editor = caller(signer);
      const id = await submit(applicant, "traditional", true, false, "full_board", {
        methodology: "Cross-sectional, non-interventional survey of adults in the community.",
        targetPopulation: "Adult community members",
        inclusionCriteria: "Residents aged 18 and older.",
        riskAssessment: "Minimal risk of disclosure.",
      });
      await vi.waitFor(async () => expect(await getSubmissionScreeningStatus(id))
        .toMatchObject({ route: "standard" }), { timeout: 10000 });
      expect((await editor.application.getById.query({ id })).approvalPlan)
        .toEqual({ mayExpedite: true });
      expect((await caller(applicant).application.getById.query({ id })).approvalPlan)
        .toBeUndefined();
      for (const user of [reviewer, owner, applicant, admin])
        await expect(caller(user).admin.signingDefaults.query()).rejects.toMatchObject(forbidden);
      const direct = {
        ...proposal(id, "approved"),
        assessedCategory: "full_board" as const,
        decisionBasis: "expedited_review" as const,
        minutesReference: "ED-" + id + "-R1",
      };
      const staffSeat = (await database.getCommitteeMemberByUserId(signer.id))!;
      expect((await editor.governance.profile.query()).appointmentKey)
        .toBe([signer.id, staffSeat.id, staffSeat.appointedAt!.getTime()].join("-"));
      expect((await caller(reviewer).governance.profile.query()).appointmentKey).toBeNull();
      await expect(editor.admin.finalDecision.mutate(direct)).rejects.toMatchObject(precondition);
      const approved = { ...direct, expeditedEligibilityVerified: true as const };
      await expect(editor.admin.finalDecision.mutate({ ...approved, decision: "rejected" }))
        .rejects.toMatchObject(precondition);
      expect((await database.getApplicationById(id))?.humanDecisionAt).toBeNull();
      const results = await Promise.allSettled([
        editor.admin.finalDecision.mutate(approved),
        editor.admin.finalDecision.mutate(approved),
      ]);
      expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
      const final = await database.getApplicationById(id);
      expect(final).toMatchObject({ status: "approved", humanDecisionByUserId: signer.id,
        irbCategory: "expedited", certificateUrl: expect.any(String) });
      expect(await editor.admin.signingDefaults.query()).toEqual({
        issuingInstitution: authority.issuingInstitution,
        signatoryAuthorizationReference: authority.signatoryAuthorizationReference,
        ncbeRegistrationReference: authority.ncbeRegistrationReference,
      });
      const audit = (await database.getAuditLogByApplication(id)).filter(e => e.action === "admin_approved");
      expect(audit).toHaveLength(1);
      const details = JSON.parse(audit[0].details!);
      expect(details).toMatchObject({ requestedCategory: "full_board", finalCategory: "expedited", expeditedEligibilityVerified: true });
      expect(details.committeeVote).toBeUndefined();
      expect(JSON.stringify(await caller(applicant).application.getById.query({ id })))
        .not.toContain(authority.signatoryAuthorizationReference);
    }, 60_000);

    it("records a chair's direct full-board decision once, against the current private authority and signed minutes", async () => {
      const chair = caller(owner);
      const conflict = { data: { code: "CONFLICT" } };
      const fixture = {
        issuingInstitution: authority.issuingInstitution,
        committeeName: "Private authority synthetic board",
        ncbeRegistrationReference: authority.ncbeRegistrationReference,
        signatoryAuthorizationReference:
          authority.signatoryAuthorizationReference,
        qualificationReference: "Private authority training and appointment",
        revision: 0,
        validFrom: "2022-01-01",
        validUntil: null,
        confirmed: true as const,
      };
      for (const user of [signer, admin, reviewer]) {
        await expect(caller(user).chair.profile.query()).rejects.toMatchObject(
          forbidden
        );
        await expect(
          caller(user).chair.record.mutate(fixture)
        ).rejects.toMatchObject(forbidden);
      }
      expect(await chair.chair.profile.query()).toMatchObject({
        active: false,
        revision: 0,
      });
      await expect(
        chair.chair.record.mutate({ ...fixture, validUntil: "2023-01-01" })
      ).rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
      const results = await Promise.allSettled(
        [1, 2].map(() => chair.chair.record.mutate(fixture))
      );
      expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
      expect(await chair.chair.profile.query()).toMatchObject({
        active: true,
        revision: 1,
        record: { committeeName: fixture.committeeName },
      });
      expect(
        await chair.chair.record.mutate({ ...fixture, revision: 1 })
      ).toMatchObject({ revision: 2 });
      expect(
        await db
          .select()
          .from(schema.committeeMembers)
          .where(eq(schema.committeeMembers.userId, owner.id))
      ).toHaveLength(1);
      // Exclude the separate legacy signer. An expired chair must not
      // appear available even if the committee seat is still active.
      expect(await database.availableSignerFor(signer.id)).toBe(true);
      const newest = and(
        eq(chairAuthority.userId, owner.id),
        eq(chairAuthority.revision, 2)
      );
      await db
        .update(chairAuthority)
        .set({ validUntil: "2022-12-31" })
        .where(newest);
      expect(await database.availableSignerFor(signer.id)).toBe(false);
      expect(await chair.chair.profile.query()).toMatchObject({
        active: false,
        revision: 2,
      });
      await db.update(chairAuthority).set({ validUntil: null }).where(newest);
      // Simulate a pre-migration installation with an existing appointment
      // and no saved-profile pointers. Reading it must have no side effects.
      await db.delete(chairProfiles).where(eq(chairProfiles.userId, owner.id));
      expect(await chair.chair.profile.query()).toMatchObject({
        active: true,
        profileId: 1,
        profiles: [{ id: 1, revision: 2 }],
      });
      const applicant = await account("board");
      flagPrivacy = true;
      const id = await submit(
        applicant,
        "traditional",
        true,
        false,
        "full_board"
      );
      await vi.waitFor(
        async () =>
          expect(await getSubmissionScreeningStatus(id)).toMatchObject({
            route: "attention",
          }),
        { timeout: 10000 }
      );
      const sign = {
        ...proposal(id, "approved"),
        assessedCategory: "full_board" as const,
        decisionBasis: "minutes" as const,
        authorityRevision: 2,
        escalationResolution:
          "The committee addressed the concerns in signed minutes.",
        committeeVote: {
          roster: 7,
          attending: 5,
          supporting: 4,
          chairOrDelegatePresent: true as const,
          castingVoteForDecision: false,
        },
      };
      const act = chair.admin.finalDecision;
      for (const partial of [
        { authorityRevision: 1 },
        { authorityRevision: undefined },
        { ncbeRegistrationReference: "other" },
      ])
        await expect(act.mutate({ ...sign, ...partial })).rejects.toMatchObject(
          conflict
        );
      await expect(
        act.mutate({ ...sign, committeeVote: undefined })
      ).rejects.toMatchObject(precondition);
      await expect(
        act.mutate({ ...sign, escalationResolution: undefined })
      ).rejects.toMatchObject(precondition);
      await expect(
        act.mutate({ ...sign, decisionBasis: "delegated" })
      ).rejects.toMatchObject(precondition);
      expect((await chair.application.getById.query({ id })).approvalPlan).toEqual({mayExpedite: false});
      const signed = { ...sign, decisionBasis: "signed_minutes" as const,
        signedMinutesVerified: true as const, committeeVote: undefined };
      for (const partial of [
        { signedMinutesVerified: undefined },
        { escalationResolution: undefined },
        { committeeVote: sign.committeeVote },
        { decision: "rejected" as const },
        { decisionBasis: "expedited_review" as const, expeditedEligibilityVerified: true as const, signedMinutesVerified: undefined },
      ]) await expect(act.mutate({ ...signed, ...partial })).rejects.toMatchObject(precondition);
      const decision = await act.mutate(signed);
      expect(decision).toMatchObject({
        success: true,
        certificatePending: false,
      });
      await expect(act.mutate(sign)).rejects.toMatchObject(conflict);
      expect(await database.getApplicationById(id)).toMatchObject({
        status: "approved",
        humanDecisionByUserId: owner.id,
      });
      const entries = (await database.getAuditLogByApplication(id)).filter(
        x => x.action === "admin_approved"
      );
      expect(entries).toHaveLength(1);
      expect(JSON.parse(entries[0].details!)).toMatchObject({
        authorityRevision: 2,
        decisionBasis: "signed_minutes",
        signedMinutesVerified: true,
      });
      expect(
        JSON.stringify(
          await caller(applicant).application.getById.query({ id })
        )
      ).not.toMatch(/private authority|private minutes/i);

      const number = decision.irbNumber!;
      const lookup = () =>
        chair.certificateRegister.list.query({ number: number.toLowerCase() });
      const result = await lookup();
      expect(result.entries).toMatchObject([
        { id, number, status: "approved", copySaved: true },
      ]);
      const { copySaved, ...retry } = result.entries[0];
      expect(copySaved).toBe(true);
      const beforeRetry = (await database.getApplicationById(id))!;
      await db.update(schema.applications).set({ certificateUrl: null }).where(eq(schema.applications.id, id));
      expect((await lookup()).entries[0].copySaved).toBe(false);
      for (const user of [signer, admin, reviewer, applicant])
        await expect(caller(user).certificateRegister.retry.mutate(retry)).rejects.toMatchObject(forbidden);
      await expect(chair.certificateRegister.retry.mutate({ ...retry, number: "IRB-STale-111" }))
        .rejects.toMatchObject(conflict);
      expect((await database.getApplicationById(id))?.certificateUrl).toBeNull();
      const saved = await Promise.all([1, 2].map(() => chair.certificateRegister.retry.mutate(retry)));
      expect(saved).toEqual([{ saved: true }, { saved: true }]);
      const afterRetry = (await database.getApplicationById(id))!;
      expect(afterRetry).toEqual({ ...beforeRetry, updatedAt: afterRetry.updatedAt, certificateUrl: expect.any(String) });
      expect((await lookup()).entries[0]).toEqual(result.entries[0]);
      expect((await database.getAuditLogByApplication(id)).filter(e => e.action === "admin_approved")).toHaveLength(1);
      expect(JSON.stringify(result)).not.toMatch(
        /private authority|private minutes/i
      );
      const approval = await publicApi.certificateDownload.mutate({
        irbNumber: number,
        kind: "certificate",
      });
      await checkPdf(
        approval.url,
        decision.certificateUrl!,
        number,
        "APPROVED"
      );
      const removal = {
        revision: 3,
        profileId: 3,
        profileRevision: 3,
        confirmed: true as const,
      };
      for (const user of [signer, admin, reviewer, applicant]) {
        await expect(
          caller(user).certificateRegister.list.query({})
        ).rejects.toMatchObject(forbidden);
        await expect(
          caller(user).chair.remove.mutate(removal)
        ).rejects.toMatchObject(forbidden);
      }
      await chair.chair.record.mutate({
        ...fixture,
        revision: 2,
        newProfile: true,
        committeeName: "Second synthetic board",
      });
      expect(await chair.chair.profile.query()).toMatchObject({
        revision: 3,
        profileId: 3,
        profiles: [
          { id: 3, revision: 3 },
          { id: 1, revision: 2 },
        ],
      });
      await expect(
        chair.chair.remove.mutate({ ...removal, profileRevision: 2 })
      ).rejects.toMatchObject(conflict);
      await chair.chair.remove.mutate(removal);
      await expect(chair.chair.remove.mutate(removal)).rejects.toMatchObject(
        conflict
      );
      await expect(
        chair.chair.record.mutate({ ...fixture, profileId: 3, revision: 3 })
      ).rejects.toMatchObject(conflict);
      expect(await chair.chair.profile.query()).toMatchObject({
        active: false,
        record: null,
        profileId: null,
        profiles: [{ id: 1, revision: 2 }],
      });
      expect(await database.availableSignerFor(signer.id)).toBe(false);
      await chair.chair.record.mutate({
        ...fixture,
        revision: 3,
        profileId: 1,
      });
      expect(await database.availableSignerFor(signer.id)).toBe(true);
      await chair.chair.record.mutate({
        ...fixture,
        revision: 4,
        newProfile: true,
      });
      await chair.chair.remove.mutate({
        revision: 5,
        profileId: 1,
        profileRevision: 4,
        confirmed: true,
      });
      expect(await chair.chair.profile.query()).toMatchObject({
        active: true,
        profileId: 5,
        profiles: [{ id: 5, revision: 5 }],
      });
      await chair.chair.remove.mutate({
        revision: 5,
        profileId: 5,
        profileRevision: 5,
        confirmed: true,
      });
      expect(await chair.chair.profile.query()).toMatchObject({
        active: false,
        record: null,
        profiles: [],
      });
      expect(await lookup()).toEqual(result);
      expect(
        await publicApi.verifyIrb.query({ irbNumber: number })
      ).toMatchObject({
        found: true,
        hasCertificate: true,
        retracted: false,
      });
      expect(await db.select().from(chairAuthority).where(newest)).toHaveLength(
        1
      );
    }, 60000);

    it("keeps escalated records on the board route until a chair verifies the source and resolves the clarification", async () => {
      const chair = caller(owner);
      const { revision } = await chair.chair.profile.query();
      const { revision: authorityRevision } = await chair.chair.record.mutate({
        revision, newProfile: true, confirmed: true,
        issuingInstitution: authority.issuingInstitution,
        committeeName: "Private authority synthetic records committee",
        ncbeRegistrationReference: authority.ncbeRegistrationReference,
        signatoryAuthorizationReference: authority.signatoryAuthorizationReference,
        qualificationReference: "Private authority synthetic appointment",
        validFrom: "2023-01-01", validUntil: null,
      });
      expect(await chair.chair.profile.query()).toMatchObject({ active: true, revision: authorityRevision });
      const applicant = await account("records");
      flagPrivacy = "clarify";
      const id = await submit(applicant, "traditional", true, false, "full_board", {
        retrospectiveDataSource: "Pre-existing anonymous routine safety reports from a synthetic hospital archive.",
        researchObjectives: "The primary objective is to compare annual reporting rates across two historical periods.",
        methodology: "Retrospective review of existing routine monitoring reports from 2021 (pre-intervention) and 2022 (post-intervention). The planned analysis compares aggregate counts.",
        sampleSize: "Census of all 120 eligible reports.",
        targetPopulation: "Anonymous safety reports.",
        inclusionCriteria: "All routine reports filed in the two calendar years.",
        exclusionCriteria: "Exclude duplicates and incomplete reports.",
        dataCollectionMethods: "The custodian will release anonymous records from the archive. No patient contact.",
        informedConsentProcess: "No patient contact. A waiver is requested because consent is impracticable for anonymous reports with minimal risk.",
        riskAssessment: "Minimal risk of disclosure, reduced by suppressing small cells.",
        confidentialityMeasures: "Anonymized at source, no linking key. Encrypted access is restricted. Delete after one year.",
      });
      await vi.waitFor(async () => expect(await getSubmissionScreeningStatus(id)).toMatchObject({
        status: "escalated", route: "attention",
        stage1: { status: "completed" }, stage2: { status: "completed", hasRedFlags: true, passed: false },
        swarm: { standards: { privacy: { signal: "clarify" } } },
      }), { timeout: 10_000 });
      const read = () => chair.application.getById.query({ id });
      const plan = { mayExpedite: false, recordsReview: true };
      expect(await read()).toMatchObject({ irbCategory: "full_board", approvalPlan: plan });
      expect((await caller(applicant).application.getById.query({ id })).approvalPlan).toBeUndefined();
      const recordsReview = {
        sourceReference: "PRIVATE-SITE-17", scopeVerified: true,
        privacyVerified: true, consentWaiverGranted: true,
      } as const;
      const sign = {
        ...proposal(id, "approved"),
        assessedCategory: "full_board", decisionBasis: "expedited_review",
        expeditedEligibilityVerified: true, authorityRevision, recordsReview,
        minutesReference: `ED-${id}-R1`,
        escalationResolution: "The custodian confirmed anonymous historical reports only, with no linkage. Contact is impossible. A waiver is granted for future aggregate analysis only.",
      } as const;
      const act = chair.admin.finalDecision;
      for (const omitted of ["scopeVerified", "privacyVerified", "consentWaiverGranted", "sourceReference"]) {
        await expect(act.mutate({ ...sign, recordsReview: { ...recordsReview, [omitted]: undefined } }))
          .rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
      }
      await expect(act.mutate({ ...sign, recordsReview: { ...recordsReview, sourceReference: "PRIVATE\nSITE" } }))
        .rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
      for (const change of [
        { recordsReview: undefined }, { expeditedEligibilityVerified: undefined },
        { escalationResolution: undefined }, { signedMinutesVerified: true as const },
      ]) await expect(act.mutate({ ...sign, ...change })).rejects.toMatchObject(precondition);

      // A stale job must lose eligibility even if the chair already opened the form.
      const [job] = await db.select().from(applicationScreeningJobs).where(eq(applicationScreeningJobs.applicationId, id));
      const receipt = JSON.parse(job.resultJson!);
      expect(receipt).toMatchObject({ attention: [], screeningReason: "completed" });
      const { hasRecordsEvidence } = await import("./services/submissionScreening");
      const record = (await database.getApplicationById(id))!;
      const frozen = (await database.getApplicationVersions(id))[0].snapshot;
      const revisionHash = JSON.parse(job.snapshotJson).submittedContent;
      const evidence = (changes: object, version = frozen) =>
        hasRecordsEvidence({ ...job, ...changes }, record, version, revisionHash);
      const updated = (changes: object) => JSON.stringify({ ...receipt, ...changes });
      expect(evidence({})).toBe(true);
      expect(evidence({}, "{}")).toBe(false);
      expect(evidence({ status: "pending" })).toBe(false);
      expect(evidence({ resultJson: updated({ swarm: {} }) })).toBe(false);
      const red = structuredClone(receipt.swarm);
      red.standards.privacy.signal = "red_flag";
      expect(evidence({ resultJson: updated({ swarm: red }) })).toBe(false);
      expect(evidence({ resultJson: updated({ screeningFingerprint: undefined }),
        createdAt: new Date("2027-01-02") })).toBe(false);
      // Legacy records require the original inputs of both stages, the same
      // frozen protocol and a completion date before whole-job receipts.
      const legacy = {
        screeningFingerprint: undefined,
        completedAt: "2025-12-18T12:00:00Z",
        stage1: { ...receipt.stage1, reviewedAt: "2025-12-18T11:55:00Z" },
        stage2: { ...receipt.stage2, reviewedAt: "2025-12-18T11:58:00Z" },
      };
      const legacyJob = { createdAt: new Date("2025-12-18T11:54:00Z"), resultJson: updated(legacy) };
      expect(evidence(legacyJob)).toBe(true);
      expect(evidence({ ...legacyJob, resultJson: updated({ ...legacy,
        stage1: { ...legacy.stage1, inputFingerprint: "" } }) })).toBe(false);
      const replace = (resultJson: string) => db.update(applicationScreeningJobs)
        .set({ resultJson }).where(eq(applicationScreeningJobs.id, job.id));
      await replace(JSON.stringify({ ...receipt, screeningFingerprint: "0".repeat(64) }));
      try {
        expect((await read()).approvalPlan).not.toMatchObject({ recordsReview: true });
        await expect(act.mutate(sign)).rejects.toMatchObject(precondition);
      } finally {
        await replace(job.resultJson!);
      }
      expect(await database.getApplicationById(id)).toMatchObject({
        irbCategory: "full_board", humanDecisionAt: null, certificateUrl: null, irbNumber: null,
      });
      expect((await read()).approvalPlan).toEqual(plan);
      const decision = await act.mutate(sign);
      expect(decision).toMatchObject({ success: true, certificatePending: false });
      const irbNumber = decision.irbNumber!;
      expect(await database.getApplicationById(id)).toMatchObject({
        status: "approved", irbCategory: "expedited", humanDecisionByUserId: owner.id,
        irbNumber, certificateUrl: decision.certificateUrl,
      });
      const audit = (await database.getAuditLogByApplication(id)).filter(e => e.action === "admin_approved");
      expect(audit).toHaveLength(1);
      const details = JSON.parse(audit[0].details!);
      expect(details).toMatchObject({
        requestedCategory: "full_board", finalCategory: "expedited", authorityRevision,
        screeningRoute: "attention", expeditedEligibilityVerified: true, recordsReview,
        decisionBasis: "expedited_review", minutesReference: sign.minutesReference,
        escalationResolution: sign.escalationResolution,
      });
      expect(details.committeeVote).toBeUndefined();
      expect(details.signedMinutesVerified).toBeUndefined();
      const verification = await publicApi.verifyIrb.query({ irbNumber });
      expect(verification).toMatchObject({ found: true, retracted: false, hasCertificate: true });
      const view = await caller(applicant).application.getById.query({ id });
      expect(JSON.stringify([verification, view])).not.toMatch(/private authority|PRIVATE-SITE-17|custodian confirmed/i);
      const approval = await publicApi.certificateDownload.mutate({ irbNumber, kind: "certificate" });
      await checkPdf(approval.url, decision.certificateUrl!, irbNumber, "APPROVED");
    }, 60_000);
  }
);
