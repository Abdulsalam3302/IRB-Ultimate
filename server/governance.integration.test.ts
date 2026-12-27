import { createHash, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applications,
  auditLog,
  committeeMembers,
  notifications,
  reviewAssignments,
  users,
  type User,
} from "../drizzle/schema";
import { emailVerifications } from "../drizzle/authSchema";
import { appeals, directory } from "../drizzle/governanceSchema";
import type { TrpcContext } from "./_core/context";

const tag = randomUUID().slice(0, 10);
const ownerSubject = `test-governance-${tag}-owner`;
process.env.OWNER_OPEN_ID = ownerSubject;

let router: typeof import("./routers").appRouter;
let db: NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
const userIds: number[] = [],
  appIds: number[] = [];
let owner: User,
  senior: User,
  candidate: User,
  applicant: User,
  voter: User,
  outsider: User;
let voterSeat: number;
const caller = (user: User) =>
  router.createCaller({
    user: { ...user, authLevel: "aal2" },
    req: { headers: {} },
    res: {},
  } as TrpcContext);
const seat = (member: User, isSenior = true) => ({
  userId: member.id,
  qualificationReference: "Synthetic training and appointment reference",
  isSenior,
});

async function account(label: string, role: User["role"] = "user") {
  const openId = `test-governance-${tag}-${label}`;
  const [created] = await db.insert(users).values({
    openId,
    role,
    name: `${label} ${tag}`,
    email: `${label}-${tag}@example.invalid`,
    loginMethod: "email",
  });
  userIds.push(created.insertId);
  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.id, created.insertId));
  // Appointments need a proven address. institutions.integration.test.ts covers the proof itself.
  await db.insert(emailVerifications).values({
    userId: row.id,
    verifiedAt: new Date(),
    verifiedEmailHash: createHash("sha256")
      .update(`verified-email:${row.email}`)
      .digest("hex"),
  });
  return row;
}
// A senior names the person by exact address.
const invite = (member: User, isSenior = false) => ({
  email: member.email!,
  isSenior,
});

async function rejected(round = 1) {
  const [result] = await db.insert(applications).values({
    applicantId: applicant.id,
    submissionCount: round,
    status: round === 1 ? "rejected" : "permanently_rejected",
    submittedAt: new Date(Date.now() - 10000),
    humanDecisionAt: new Date(),
    humanDecisionByUserId: owner.id,
    rejectionReason: "Synthetic signed rejection",
    stage1Passed: true,
    stage2Passed: true,
  });
  appIds.push(result.insertId);
  return {
    applicationId: result.insertId,
    round,
    grounds: "Synthetic objection to the stated reasons for rejection.",
  };
}

const readAppeals = (applicationId: number) =>
  db.select().from(appeals).where(eq(appeals.applicationId, applicationId));
const resolution = (applicationId: number, appealId: number) => ({
  applicationId,
  appealId,
  outcome: "reopened" as const,
  resolution: "Synthetic independent review requires a fresh submission.",
  independent: true as const,
});
const forbidden = { code: "FORBIDDEN" },
  conflict = { code: "CONFLICT" };

// Vitest configuration separately rejects any non-loopback database or name lacking the _test suffix.
describe.skipIf(!process.env.DATABASE_URL)(
  "directory, appointments and appeals",
  () => {
    beforeAll(async () => {
      ({ appRouter: router } = await import("./routers"));
      db = (await (await import("./db")).getDb())!;
      owner = await account("owner", "admin");
      senior = await account("senior");
      candidate = await account("researcher");
      applicant = await account("applicant");
      voter = await account("voter");
      outsider = await account("outsider");
      for (const user of [owner, senior, applicant, voter]) {
        const [record] = await db.insert(committeeMembers).values({
          ...seat(user),
          isActive: true,
          appointedAt: new Date(),
          appointedByUserId: owner.id,
          // Keep fixtures away from unrelated least-loaded assignment tests.
          totalAssignments: 1_000_000,
        });
        if (user === voter) voterSeat = record.insertId;
      }
    });
    afterAll(async () => {
      if (appIds.length) {
        await db.delete(appeals).where(inArray(appeals.applicationId, appIds));
        await db
          .delete(reviewAssignments)
          .where(inArray(reviewAssignments.applicationId, appIds));
        await db.delete(applications).where(inArray(applications.id, appIds));
      }
      if (!userIds.length) return;
      await db
        .delete(notifications)
        .where(inArray(notifications.userId, userIds));
      await db.delete(auditLog).where(inArray(auditLog.userId, userIds));
      await db
        .delete(committeeMembers)
        .where(inArray(committeeMembers.userId, userIds));
      await db.delete(directory).where(inArray(directory.userId, userIds));
      await db.delete(users).where(inArray(users.id, userIds));
    });

    it("reserves #1 for the boot owner and allocates one stable number per concurrent user", async () => {
      const profiles = await Promise.all(
        [senior, candidate, candidate, owner].map(user =>
          caller(user).governance.profile()
        )
      );
      expect(profiles[3]).toMatchObject({
        level: "admin",
        memberNumber: 1,
        issuanceEnabled: process.env.IRB_ISSUANCE_ENABLED === "true",
      });
      expect(profiles[0].memberNumber).toBeGreaterThan(1);
      expect(profiles[1].memberNumber).toBeGreaterThan(1);
      expect(profiles[1].memberNumber).not.toBe(profiles[0].memberNumber);
      expect(profiles[2].memberNumber).toBe(profiles[1].memberNumber);
    });

    it("limits directory lookup, normalizes Arabic digits, and never echoes phone or credentials", async () => {
      const target = await account("directory");
      await caller(target).governance.setPhone({ phone: "٠٥٥ ١٢٣ ٤٥٦٧" });
      for (const actor of [outsider, senior])
        await expect(
          caller(actor).governance.search({ query: target.email! })
        ).rejects.toMatchObject(forbidden);
      for (const query of [
        target.name!.toUpperCase(),
        target.email!,
        "+966551234567",
        "055-123-4567",
      ]) {
        const rows = await caller(owner).governance.search({ query });
        const match = rows.find(row => row.id === target.id)!;
        expect(match).toMatchObject({ email: target.email, name: target.name });
        for (const key of ["phone", "passwordHash", "openId"])
          expect(match).not.toHaveProperty(key);
      }
      await caller(target).governance.setPhone({ phone: "" });
      expect(
        await caller(owner).governance.search({ query: "+966551234567" })
      ).not.toContainEqual(expect.objectContaining({ id: target.id }));
    });

    it("permits appointment by a senior, reserves senior promotion for admin and blocks all admin promotions", async () => {
      expect(Object.keys(router._def.procedures)).not.toContain(
        "admin.updateUserRole"
      );
      const staff = caller(senior).admin;
      await expect(
        caller(outsider).admin.addCommitteeMember(invite(candidate))
      ).rejects.toMatchObject(forbidden);
      await expect(
        staff.addCommitteeMember(invite(candidate, true))
      ).rejects.toMatchObject(forbidden);
      await expect(
        staff.addCommitteeMember(invite(senior))
      ).rejects.toMatchObject(forbidden);
      // Account numbers would let a senior reach any account without knowing it.
      await expect(
        staff.addCommitteeMember(seat(candidate, false))
      ).rejects.toMatchObject(forbidden);
      await expect(
        caller(owner).admin.addCommitteeMember({
          ...seat(candidate),
          role: "admin",
        } as never)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const member = await staff.addCommitteeMember(invite(candidate));
      expect(await caller(candidate).governance.profile()).toMatchObject({
        level: "committee",
      });
      await expect(
        caller(candidate).admin.addCommitteeMember(invite(outsider))
      ).rejects.toMatchObject(forbidden);
      await expect(
        staff.addCommitteeMember(invite(candidate, true))
      ).rejects.toMatchObject(forbidden);
      expect(
        await caller(owner).admin.addCommitteeMember(seat(candidate))
      ).toEqual(member);
      expect(await caller(candidate).governance.profile()).toMatchObject({
        level: "senior",
      });
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.id, candidate.id));
      expect(row.role).toBe("user");
      await caller(owner).admin.removeCommitteeMember(member);
      await expect(
        caller(candidate).governance.pending()
      ).rejects.toMatchObject(forbidden);
    });

    it("uses scoped list projections for administrators and live review assignments", async () => {
      const hiddenReason = "A".repeat(80) + "Private text beyond the excerpt";
      const [result] = await db.insert(applications).values({
        applicantId: applicant.id,
        status: "under_review",
        submittedAt: new Date(),
        researchTitle: "Synthetic protocol " + tag,
        methodology: "Synthetic details restricted to the protocol viewer",
        piEmail: "test-pi@example.invalid",
        stage1AiFeedback: "Long-form findings",
        proceedDespiteStage1: true,
        proceedDespiteStage1Reason: hiddenReason,
      });
      const applicationId = result.insertId;
      appIds.push(applicationId);
      await db.insert(reviewAssignments).values({
        applicationId,
        committeeMemberId: voterSeat,
        status: "pending",
        expiresAt: new Date(Date.now() + 3600000),
      });
      await expect(caller(voter).admin.allApplications()).rejects.toMatchObject(
        forbidden
      );
      await expect(
        caller(voter).admin.allCommitteeMembers()
      ).rejects.toMatchObject(forbidden);
      const row = (await caller(owner).admin.allApplications()).find(
        item => item.id === applicationId
      )!;
      expect(row).toMatchObject({
        applicantEmail: applicant.email,
        applicantName: applicant.name,
        proceedDespiteStage1Reason: hiddenReason.slice(0, 80),
        researchTitle: "Synthetic protocol " + tag,
      });
      for (const field of [
        "methodology",
        "piEmail",
        "stage1AiFeedback",
        "nbceCertificateUrl",
        "adminNotes",
      ]) {
        expect(row).not.toHaveProperty(field);
      }
      const roster = await caller(owner).admin.allCommitteeMembers();
      const reviewer = roster.find(item => item.id === voterSeat)!;
      expect(reviewer).toMatchObject({
        userName: voter.name,
        userEmail: voter.email,
        isSenior: true,
        isQualified: true,
      });
      expect(reviewer).not.toHaveProperty("qualificationReference");
      expect(reviewer).not.toHaveProperty("passwordHash");
      const pending = await caller(voter).review.myPendingReviews();
      const assignment = pending.find(
        item => item.applicationId === applicationId
      )!;
      expect(assignment.application).toMatchObject({
        researchTitle: row.researchTitle,
      });
      expect(assignment.application).not.toHaveProperty("methodology");
      expect(assignment.application).not.toHaveProperty("piEmail");
      await db
        .update(applications)
        .set({ status: "resubmission_required" })
        .where(eq(applications.id, applicationId));
      expect(
        (await caller(voter).review.myPendingReviews()).some(
          item => item.applicationId === applicationId
        )
      ).toBe(false);
    });

    it("tracks promotion, demotion and revocation in both directories and rejects stale edits", async () => {
      const target = await account("managed");
      const admin = caller(owner).admin;
      const list = async () =>
        (await admin.allUsers()).find(r => r.id === target.id)!;
      const profile = () => caller(target).governance.profile();
      const reference = "Synthetic independent appointment log, entry 42";
      const first = await admin.addCommitteeMember({
        ...seat(target, false),
        expectedSeat: null,
        qualificationReference: reference,
      });
      expect(await list()).toMatchObject({
        level: "committee",
        seat: first.id,
        isQualified: true,
        role: "user",
      });
      await expect(
        admin.addCommitteeMember({ ...seat(target), expectedSeat: null })
      ).rejects.toMatchObject(conflict);
      const junior = { id: first.id, isSenior: false };
      const seniorSeat = { id: first.id, isSenior: true };
      await admin.addCommitteeMember({ ...seat(target), expectedSeat: junior });
      expect(await list()).toMatchObject({
        level: "senior",
        seat: first.id,
        role: "user",
      });
      expect(await profile()).toMatchObject({
        level: "senior",
        appointed: true,
      });
      await expect(
        admin.removeCommitteeMember({ id: first.id, expectedSenior: false })
      ).rejects.toMatchObject(conflict);
      await admin.addCommitteeMember({
        ...seat(target, false),
        expectedSeat: seniorSeat,
      });
      expect(await profile()).toMatchObject({
        level: "committee",
        appointed: true,
      });
      await expect(caller(target).governance.pending()).rejects.toMatchObject(
        forbidden
      );
      expect(
        (await admin.allCommitteeMembers()).find(r => r.id === first.id)
      ).toMatchObject({ isActive: true, isSenior: false, userRole: "user" });
      const [review] = await db.insert(reviewAssignments).values({
        applicationId: (await rejected()).applicationId,
        committeeMemberId: first.id,
        status: "pending",
        expiresAt: new Date(Date.now() + 3600000),
      });
      await admin.removeCommitteeMember({
        id: first.id,
        expectedSenior: false,
      });
      expect(await list()).toMatchObject({
        level: "user",
        seat: null,
        isQualified: false,
        role: "user",
      });
      expect(await profile()).toMatchObject({
        level: "user",
        appointed: false,
      });
      const [expired] = await db
        .select()
        .from(reviewAssignments)
        .where(eq(reviewAssignments.id, review.insertId));
      expect(expired.status).toBe("expired");
      await expect(
        admin.removeCommitteeMember({ id: first.id })
      ).rejects.toMatchObject(conflict);
      const second = await admin.addCommitteeMember({
        ...seat(target),
        expectedSeat: null,
      });
      expect(second.id).not.toBe(first.id);
      await expect(
        admin.addCommitteeMember({
          ...seat(target, false),
          expectedSeat: seniorSeat,
        })
      ).rejects.toMatchObject(conflict);
      const events = (
        await db.select().from(auditLog).where(eq(auditLog.userId, owner.id))
      ).filter(event =>
        event.details?.startsWith(
          `Account #${target.id}, appointment #${first.id}`
        )
      );
      expect(events.map(event => event.action).sort()).toEqual([
        "committee_member_added",
        "committee_member_removed",
        "senior_appointed",
        "senior_changed_to_committee",
      ]);
      expect(JSON.stringify(events)).not.toContain(reference);
    });

    it("protects administrator appointments from self-demotion and removal by another administrator", async () => {
      const second = await account("admin2", "admin");
      const [ownerSeat] = await db
        .select()
        .from(committeeMembers)
        .where(eq(committeeMembers.userId, owner.id));
      for (const actor of [owner, second]) {
        await expect(
          caller(actor).admin.removeCommitteeMember({ id: ownerSeat.id })
        ).rejects.toMatchObject(forbidden);
        await expect(
          caller(actor).admin.addCommitteeMember(seat(owner, false))
        ).rejects.toMatchObject(forbidden);
      }
      expect(await caller(owner).governance.profile()).toMatchObject({
        level: "admin",
        appointed: true,
        memberNumber: 1,
      });
      expect(
        await caller(second).governance.search({ query: owner.email! })
      ).toEqual([]);
    });

    it("accepts one appeal per signed rejection, blocks duplicates and refuses a bypass through revisions", async () => {
      const request = await rejected();
      await expect(
        caller(outsider).governance.appeal(request)
      ).rejects.toMatchObject(forbidden);
      await expect(
        caller(applicant).governance.appeal({ ...request, round: 2 })
      ).rejects.toMatchObject(conflict);
      const result = await Promise.allSettled(
        [1, 2].map(() => caller(applicant).governance.appeal(request))
      );
      expect(result.filter(row => row.status === "fulfilled")).toHaveLength(1);
      expect(await readAppeals(request.applicationId)).toHaveLength(1);
      expect(
        await caller(outsider).governance.myAppeal({
          applicationId: request.applicationId,
        })
      ).toBeNull();
      await expect(
        caller(owner).admin.allowResubmission({
          applicationId: request.applicationId,
        })
      ).rejects.toMatchObject(conflict);
    });

    it("recuses applicant, signer and original voter, then permits one independent reopening without issuing approval", async () => {
      const request = await rejected(2);
      const { applicationId } = request;
      await db.insert(reviewAssignments).values({
        applicationId,
        committeeMemberId: voterSeat,
        status: "rejected",
        respondedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      });
      const readStudy = (actor: User) =>
        caller(actor).application.getById({ id: applicationId });
      const queued = async (actor: User) =>
        (await caller(actor).governance.pending()).some(
          item => item.applicationId === applicationId
        );
      await expect(readStudy(senior)).rejects.toMatchObject(forbidden);
      await caller(applicant).governance.appeal(request);
      expect(await queued(senior)).toBe(true);
      for (const recused of [applicant, owner, voter])
        expect(await queued(recused)).toBe(false);
      await expect(readStudy(senior)).resolves.toMatchObject({
        id: applicationId,
        status: "permanently_rejected",
      });
      for (const denied of [outsider, voter])
        await expect(readStudy(denied)).rejects.toMatchObject(forbidden);
      expect(
        (await caller(voter).review.myAllReviews()).some(
          row => row.applicationId === applicationId
        )
      ).toBe(false);
      const [item] = await readAppeals(applicationId);
      const input = resolution(applicationId, item.id);
      for (const user of [applicant, owner, voter, outsider]) {
        await expect(
          caller(user).governance.resolve(input)
        ).rejects.toMatchObject(forbidden);
      }
      await caller(senior).governance.resolve(input);
      expect(await queued(senior)).toBe(false);
      await expect(readStudy(senior)).rejects.toMatchObject(forbidden);
      await expect(
        caller(senior).governance.resolve(input)
      ).rejects.toMatchObject(conflict);
      const [study] = await db
        .select()
        .from(applications)
        .where(eq(applications.id, applicationId));
      expect(study).toMatchObject({
        status: "resubmission_required",
        stage1Passed: false,
        stage2Passed: false,
        certificateUrl: null,
        irbNumber: null,
      });
      expect(
        await caller(applicant).governance.myAppeal({ applicationId })
      ).toMatchObject({ outcome: "reopened", resolution: input.resolution });
      const notices = await db.select().from(notifications).where(eq(notifications.applicationId, applicationId));
      expect(notices.filter(item => item.userId === applicant.id)).toHaveLength(1);
      expect(notices.some(item => item.userId === owner.id && item.message.includes("appeal_reopened"))).toBe(true);
      const events = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.applicationId, applicationId));
      expect(events).toContainEqual(
        expect.objectContaining({
          userId: senior.id,
          actorRole: "senior",
          action: "appeal_reopened",
        })
      );
    });

    it("upholds a rejection once and ends protocol access immediately", async () => {
      const request = await rejected();
      const { applicationId } = request;
      await caller(applicant).governance.appeal(request);
      const [item] = await readAppeals(applicationId);
      await caller(senior).governance.resolve({
        ...resolution(applicationId, item.id),
        outcome: "upheld",
        resolution: "Original reasons remain applicable after review.",
      });
      await expect(
        caller(applicant).governance.appeal(request)
      ).rejects.toMatchObject(conflict);
      await expect(
        caller(senior).application.getById({ id: applicationId })
      ).rejects.toMatchObject(forbidden);
      expect(
        await caller(applicant).governance.myAppeal({ applicationId })
      ).toMatchObject({ outcome: "upheld" });
      expect(
        await caller(applicant).application.getById({ id: applicationId })
      ).toMatchObject({ status: "rejected" });
    });

    it("does not apply an appeal to another application or a changed decision round", async () => {
      const request = await rejected(),
        other = await rejected();
      await caller(applicant).governance.appeal(request);
      const [item] = await readAppeals(request.applicationId);
      await expect(
        caller(senior).governance.resolve(
          resolution(other.applicationId, item.id)
        )
      ).rejects.toMatchObject(forbidden);
      await db
        .update(applications)
        .set({ submissionCount: 2 })
        .where(eq(applications.id, request.applicationId));
      expect(
        (await caller(senior).governance.pending()).some(a => a.id === item.id)
      ).toBe(false);
      await expect(
        caller(senior).application.getById({ id: request.applicationId })
      ).rejects.toMatchObject(forbidden);
      await expect(
        caller(senior).governance.resolve(
          resolution(request.applicationId, item.id)
        )
      ).rejects.toMatchObject(conflict);
      expect((await readAppeals(request.applicationId))[0].outcome).toBe(
        "pending"
      );
    });
  }
);
