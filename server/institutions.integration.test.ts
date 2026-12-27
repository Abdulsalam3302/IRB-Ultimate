import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emailVerifications } from "../drizzle/authSchema";
import { directory } from "../drizzle/governanceSchema";
import { institutions } from "../drizzle/institutionSchema";
import { applicationScreeningJobs } from "../drizzle/screeningSchema";
import {
  applications, applicationVersions, auditLog, committeeMembers, emailOutbox, notifications, reviewAssignments, users, type User,
} from "../drizzle/schema";
import { workClaims } from "../drizzle/workSchema";
import { institutionMessages } from "../shared/institutions";
import type { TrpcContext } from "./_core/context";
import { STAGE2_KEYS } from "../shared/stage2Keys";
import { testProtocol } from "../shared/testProtocol";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => false) }));
// Quotas have their own test. Shared counters would make these tests depend on the hour.
const quota = vi.hoisted(() => ({ allowed: true, calls: [] as string[] }));
vi.mock("./_core/requestLimits", () => ({ consumeRateLimit: vi.fn(async (scope: string) => {
  quota.calls.push(scope);
  return { allowed: quota.allowed, retryAfter: 1 };
}) }));

const connection = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isolated = connection && ["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname) && connection.pathname.endsWith("_test");
const tag = randomUUID().slice(0, 8);

describe.skipIf(!isolated)("institutions, their members and the applicant's choice", () => {
  let router: typeof import("./routers").appRouter;
  let db: NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
  let owner: User, admin: User, mainSenior: User;
  const userIds: number[] = [];
  let ip = 0;
  let files: string;

  const caller = (user: User | null, authLevel: "aal1" | "aal2" = "aal2") => router.createCaller({
    user: user && { ...user, authLevel }, req: { ip: `192.0.2.${++ip % 250}`, headers: {} }, res: {},
  } as TrpcContext);
  const refusal = (key: keyof typeof institutionMessages) => ({ message: institutionMessages[key].en });

  async function account(label: string, { role = "user", verified = true }: { role?: User["role"]; verified?: boolean } = {}) {
    const openId = `inst-${tag}-${label}`;
    const [created] = await db.insert(users).values({ openId, role, name: `${label} ${tag}`, email: `${label}-${tag}@example.test`, loginMethod: "password" });
    userIds.push(created.insertId);
    const [row] = await db.select().from(users).where(eq(users.id, created.insertId));
    if (verified) await verify(row);
    return row;
  }
  async function code(userId: number) {
    const { decryptMail } = await import("./email/crypto");
    const { mailConfig } = await import("./email/config");
    const rows = await db.select().from(emailOutbox).where(and(eq(emailOutbox.userId, userId), eq(emailOutbox.kind, "email_verification"), eq(emailOutbox.status, "queued")));
    expect(rows).toHaveLength(1);
    const payload = decryptMail(rows[0].payload!, rows[0].id, mailConfig()!) as { text: string; to: string };
    return { value: payload.text.match(/code is (\d{6})/)![1], payload, row: rows[0] };
  }
  async function verify(user: User) {
    await caller(user).account.verifyEmailSend();
    await caller(user).account.verifyEmailConfirm({ code: (await code(user.id)).value });
  }
  const form = (name: string, extra: object = {}) => ({
    name, kind: "healthcare" as const, city: "Dammam", committeeName: `${name} Research Ethics Committee`,
    contactRole: "Research director", contactEmail: "office@example.test", ...extra,
  });
  async function active(label: string) {
    const lead = await account(`${label}-lead`);
    const { id } = await caller(lead).institution.register(form(`${label} hospital ${tag}`));
    await caller(admin).institution.decide({ id, action: "activate" });
    return { id, lead };
  }
  const seats = (userId: number) => db.select().from(committeeMembers).where(eq(committeeMembers.userId, userId));
  const notes = (userId: number) => db.select().from(notifications).where(eq(notifications.userId, userId));

  /** A complete draft, ready to submit. */
  async function draft(applicant: User, institutionId?: number) {
    const api = caller(applicant).application;
    const { id } = await api.create({ institutionId });
    await api.saveDeclaration({ id, declarationHonesty: true, declarationNbceCertification: true, declarationConsentTruth: true, declarationAcceptPolicy: true });
    await api.saveStage1({ id, researchType: "observational", irbCategory: "expedited", researchTitle: `Synthetic study ${tag}`,
      principalInvestigator: "Synthetic Investigator", piEmail: applicant.email!, piInstitution: "Synthetic institution", piDepartment: "Research",
      fundingSource: "No external funding", estimatedDuration: "Six months" });
    await api.saveStage2({ id, ...Object.fromEntries(STAGE2_KEYS.map(key => [key, testProtocol[key]])) } as never);
    return id;
  }
  async function submit(applicant: User, id: number) {
    const { submissionRevision } = await caller(applicant).application.getById({ id });
    return caller(applicant).application.submit({ id, revision: submissionRevision!, allowAiScreening: true });
  }
  const read = async (id: number) => (await db.select().from(applications).where(eq(applications.id, id)))[0];

  beforeAll(async () => {
    files = await mkdtemp(join(tmpdir(), "irb-institutions-"));
    vi.stubEnv("UPLOADS_DIR", files);
    vi.stubEnv("STORAGE_PROVIDER", "local");
    vi.stubEnv("IRB_INTAKE_MODE", "open");
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
    vi.stubEnv("MAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key-never-used");
    vi.stubEnv("MAIL_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("PUBLIC_APP_URL", "https://irb.example.test");
    vi.stubEnv("OWNER_OPEN_ID", `inst-${tag}-owner`);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("No network in tests"); }));
    db = (await (await import("./db")).getDb())!;
    ({ appRouter: router } = await import("./routers"));
    owner = await account("owner", { role: "admin" });
    admin = await account("admin", { role: "admin" });
    mainSenior = await account("main-senior");
    await caller(admin).admin.addCommitteeMember({ email: mainSenior.email!, isSenior: true });
  }, 60_000);
  beforeEach(() => { quota.allowed = true; quota.calls.length = 0; });
  afterAll(async () => {
    vi.unstubAllGlobals();
    if (userIds.length) {
      const apps = (await db.select({ id: applications.id }).from(applications).where(inArray(applications.applicantId, userIds))).map(row => row.id);
      if (apps.length) {
        for (const table of [reviewAssignments, applicationVersions, applicationScreeningJobs, notifications, auditLog, workClaims])
          await db.delete(table).where(inArray(table.applicationId, apps));
        await db.delete(applications).where(inArray(applications.id, apps));
      }
      for (const table of [notifications, auditLog, committeeMembers, emailOutbox, directory])
        await db.delete(table).where(inArray(table.userId, userIds));
      await db.delete(institutions).where(inArray(institutions.requestedByUserId, userIds));
      await db.delete(users).where(inArray(users.id, userIds));
    }
    await rm(files, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  describe("email verification", () => {
    it("proves the mailbox with a single-use code that only this account can use", async () => {
      const person = await account("verify", { verified: false }), other = await account("verify-other", { verified: false });
      expect(await caller(person).account.verifyEmailStatus()).toMatchObject({ verified: false, email: person.email });
      await caller(person).account.verifyEmailSend();
      const { value, payload, row } = await code(person.id);
      expect(payload.to).toBe(person.email);
      expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60_000 + 1000);
      const [stored] = await db.select().from(emailVerifications).where(eq(emailVerifications.userId, person.id));
      expect(JSON.stringify(stored)).not.toContain(value);
      await caller(other).account.verifyEmailSend();
      if ((await code(other.id)).value !== value)
        await expect(caller(other).account.verifyEmailConfirm({ code: value })).rejects.toMatchObject(refusal("codeWrong"));
      const results = await Promise.allSettled([1, 2].map(() => caller(person).account.verifyEmailConfirm({ code: value })));
      expect(results.some(result => result.status === "fulfilled")).toBe(true);
      expect(await caller(person).account.verifyEmailStatus()).toMatchObject({ verified: true });
      expect(await caller(person).account.verifyEmailSend()).toEqual({ status: "verified" });
      await expect(caller(null).account.verifyEmailSend()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    });
    it("stops guessing, expires codes, replaces older ones and follows a changed address", async () => {
      const person = await account("guess", { verified: false });
      await caller(person).account.verifyEmailSend();
      const first = await code(person.id);
      const wrong = first.value === "000000" ? "111111" : "000000";
      for (let n = 0; n < 5; n++) await expect(caller(person).account.verifyEmailConfirm({ code: wrong })).rejects.toMatchObject(refusal("codeWrong"));
      await expect(caller(person).account.verifyEmailConfirm({ code: first.value })).rejects.toMatchObject(refusal("codeWrong"));
      await caller(person).account.verifyEmailSend();
      const second = await code(person.id);
      expect((await db.select().from(emailOutbox).where(eq(emailOutbox.id, first.row.id)))[0]).toMatchObject({ status: "cancelled", payload: null });
      await db.update(emailVerifications).set({ codeExpiresAt: new Date(Date.now() - 1000) }).where(eq(emailVerifications.userId, person.id));
      await expect(caller(person).account.verifyEmailConfirm({ code: second.value })).rejects.toMatchObject(refusal("codeWrong"));
      await verify(person);
      await db.update(users).set({ email: `changed-${tag}@example.test` }).where(eq(users.id, person.id));
      expect(await caller(person).account.verifyEmailStatus()).toMatchObject({ verified: false });
    });
    it("applies quotas and reports a mail outage without claiming a code was sent", async () => {
      const person = await account("quota", { verified: false });
      quota.allowed = false;
      await expect(caller(person).account.verifyEmailSend()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      await expect(caller(person).account.verifyEmailConfirm({ code: "123456" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      await expect(caller(person).institution.register(form("Quota"))).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      quota.allowed = true;
      vi.stubEnv("MAIL_PROVIDER", "disabled");
      try { await expect(caller(person).account.verifyEmailSend()).rejects.toMatchObject(refusal("mailUnavailable")); }
      finally { vi.stubEnv("MAIL_PROVIDER", "resend"); }
    });
    it("lets only appointing staff send a code to someone else", async () => {
      const person = await account("invitee", { verified: false }), outsider = await account("invite-outsider");
      await expect(caller(outsider).account.verifyEmailInvite({ email: person.email! })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await caller(admin).account.verifyEmailInvite({ email: person.email!.toUpperCase() })).toEqual({ status: "sent" });
      await caller(person).account.verifyEmailConfirm({ code: (await code(person.id)).value });
      await expect(caller(admin).account.verifyEmailInvite({ email: `nobody-${tag}@example.test` })).rejects.toMatchObject(refusal("notFound"));
    });
  });

  describe("registration and activation", () => {
    it("keeps one waiting request per person, tells administrators and grants nothing", async () => {
      const person = await account("register", { verified: false });
      await expect(caller(null).institution.register(form("Anonymous"))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      const sent = await Promise.allSettled([1, 2].map(() => caller(person).institution.register(form(`Double tap ${tag}`, { nameAr: "", contactPhone: "", ncbeReference: "" }))));
      expect(sent.filter(result => result.status === "fulfilled")).toHaveLength(1);
      await expect(caller(person).institution.register(form("Second"))).rejects.toMatchObject(refusal("pendingExists"));
      const mine = await caller(person).institution.mine();
      expect(mine).toMatchObject({ seat: null, emailVerified: false, requests: [{ status: "pending" }] });
      expect(await seats(person.id)).toEqual([]);
      const { id } = mine.requests[0];
      expect((await caller(null).institution.options()).some(option => option.id === id)).toBe(false);
      for (const staff of [admin, owner]) {
        expect((await notes(staff.id)).some(note => note.message.includes(`Double tap ${tag}`))).toBe(true);
        expect((await db.select().from(emailOutbox).where(and(eq(emailOutbox.userId, staff.id), eq(emailOutbox.kind, "institution_update")))).length).toBeGreaterThan(0);
      }
      await expect(caller(person).institution.adminList()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(person).institution.decide({ id, action: "activate" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(mainSenior).institution.decide({ id, action: "activate" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
    it.each([{ name: "https://spam.example" }, { name: "A\nB" }, { kind: "bank" }, { contactEmail: "not-an-email" }, { contactPhone: "call me" }, { city: "" }, { status: "active" }])("rejects unusable details %j", async change => {
      await expect(caller(admin).institution.register({ ...form("Valid name"), ...change } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
    it("needs a verified requester, creates the senior seat once, and never changes the account role", async () => {
      const person = await account("activate", { verified: false });
      const { id } = await caller(person).institution.register(form(`Activation ${tag}`));
      await expect(caller(admin).institution.decide({ id, action: "activate" })).rejects.toMatchObject(refusal("requesterUnverified"));
      expect((await caller(admin).institution.adminList({ status: "pending" })).find(row => row.id === id)).toMatchObject({ requester: { verified: false } });
      await verify(person);
      const results = await Promise.allSettled([1, 2].map(() => caller(admin).institution.decide({ id, action: "activate" })));
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
      const own = await seats(person.id);
      expect(own).toEqual([expect.objectContaining({ institutionId: id, isSenior: true, isActive: true, appointedByUserId: admin.id })]);
      expect(own[0].qualificationReference!.length).toBeGreaterThanOrEqual(10);
      expect((await db.select().from(users).where(eq(users.id, person.id)))[0].role).toBe("user");
      expect((await notes(person.id)).some(note => note.title.includes("active"))).toBe(true);
      expect(await db.select().from(emailOutbox).where(and(eq(emailOutbox.userId, person.id), eq(emailOutbox.kind, "institution_update")))).toHaveLength(1);
      expect((await db.select().from(auditLog).where(and(eq(auditLog.userId, admin.id), eq(auditLog.action, "institution_activated")))).some(row => row.details?.includes(`"institutionId":${id}`))).toBe(true);
      expect((await caller(null).institution.options()).find(option => option.id === id)).toEqual({ id, name: `Activation ${tag}`, nameAr: null, committeeName: `Activation ${tag} Research Ethics Committee` });
    });
    it("refuses a requester who already serves elsewhere, or is an administrator unless the owner decides", async () => {
      const request = await caller(mainSenior).institution.register(form(`Conflicted ${tag}`));
      await expect(caller(admin).institution.decide({ id: request.id, action: "activate" })).rejects.toMatchObject(refusal("requesterSeated"));
      expect((await caller(mainSenior).institution.mine()).requests[0]).toMatchObject({ status: "pending" });
      expect((await seats(mainSenior.id)).filter(seat => seat.isActive)).toEqual([expect.objectContaining({ institutionId: null })]);
      const own = await caller(admin).institution.register(form(`Self approved ${tag}`));
      await expect(caller(admin).institution.decide({ id: own.id, action: "activate" })).rejects.toMatchObject(refusal("adminRequester"));
    });
    it("retires an old seat that never gave access instead of blocking activation", async () => {
      const person = await account("legacy");
      await db.insert(committeeMembers).values({ userId: person.id, isActive: true });
      const { id } = await caller(person).institution.register(form(`Legacy ${tag}`));
      await caller(admin).institution.decide({ id, action: "activate" });
      expect((await seats(person.id)).filter(seat => seat.isActive)).toEqual([expect.objectContaining({ institutionId: id })]);
    });
    it("declines with a note, allows a new request and flags likely duplicates", async () => {
      const person = await account("decline"), twin = await account("twin");
      const first = await caller(person).institution.register(form(`The University of Example ${tag}`, { nameAr: `جامعة المثال ${tag}` }));
      const second = await caller(twin).institution.register(form(`example ${tag} UNIVERSITY`));
      const listed = (await caller(admin).institution.adminList()).find(row => row.id === second.id)!;
      expect(listed.duplicates.map(row => row.id)).toEqual([first.id]);
      await caller(admin).institution.decide({ id: first.id, action: "reject", note: "Please use the hospital account." });
      expect((await caller(person).institution.mine()).requests[0]).toMatchObject({ status: "rejected", note: "Please use the hospital account." });
      expect((await notes(person.id)).some(note => note.message.includes("Please use the hospital account."))).toBe(true);
      await expect(caller(admin).institution.decide({ id: first.id, action: "suspend" })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(caller(person).institution.register(form(`Second try ${tag}`))).resolves.toMatchObject({ status: "pending" });
    });
  });

  describe("members and isolation", () => {
    it("lets a senior add people by exact verified address only", async () => {
      const { id, lead } = await active("members");
      const colleague = await account("colleague"), unverified = await account("unverified", { verified: false });
      const api = caller(lead).institution;
      const added = await api.addMember({ email: ` ${colleague.email!.toUpperCase()} ` });
      expect(await seats(colleague.id)).toEqual([expect.objectContaining({ id: added.id, institutionId: id, isSenior: false, appointedByUserId: lead.id })]);
      expect((await seats(colleague.id))[0].qualificationReference!.length).toBeGreaterThanOrEqual(10);
      await expect(api.addMember({ email: colleague.email! })).rejects.toMatchObject(refusal("seatedHere"));
      await expect(api.addMember({ email: mainSenior.email! })).rejects.toMatchObject(refusal("seatedElsewhere"));
      await expect(api.addMember({ email: admin.email! })).rejects.toMatchObject(refusal("administrator"));
      await expect(api.addMember({ email: unverified.email! })).rejects.toMatchObject(refusal("unverified"));
      await expect(api.addMember({ email: `missing-${tag}@example.test` })).rejects.toMatchObject(refusal("notFound"));
      await expect(api.addMember({ email: unverified.email!.slice(0, 8) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await api.members()).members.map(member => [member.email, member.isSenior, member.isMe])).toEqual([[lead.email, true, true], [colleague.email, false, false]]);
      for (const outsider of [colleague, mainSenior, unverified]) {
        await expect(caller(outsider).institution.members()).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(caller(outsider).institution.addMember({ email: unverified.email! })).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
      // Someone with the same address who never proved it cannot take the seat.
      const [copy] = await db.insert(users).values({ openId: `inst-${tag}-copy`, name: "Impostor", email: unverified.email, loginMethod: "email", lastSignedIn: new Date(Date.now() + 60_000) });
      userIds.push(copy.insertId);
      await verify(unverified);
      await api.addMember({ email: unverified.email!, isSenior: true });
      expect(await seats(copy.insertId)).toEqual([]);
      expect(await seats(unverified.id)).toEqual([expect.objectContaining({ isSenior: true, institutionId: id })]);
    });
    it("keeps every institution and the main committee out of each other's reach", async () => {
      const a = await active("isolated-a"), b = await active("isolated-b");
      const memberB = await account("member-b"), person = await account("shared-person");
      const seatB = await caller(b.lead).institution.addMember({ email: memberB.email! });
      const [mainSeat] = await seats(mainSenior.id);
      const [leadB] = await seats(b.lead.id);
      for (const memberId of [seatB.id, mainSeat.id, leadB.id, 2_000_000_000])
        await expect(caller(a.lead).institution.removeMember({ memberId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await caller(a.lead).institution.members()).members).toHaveLength(1);
      await expect(caller(a.lead).institution.addMember({ email: memberB.email! })).rejects.toMatchObject(refusal("seatedElsewhere"));
      // The older route takes the committee from the seat too, and never from the request.
      await caller(a.lead).admin.addCommitteeMember({ email: person.email! });
      expect(await seats(person.id)).toEqual([expect.objectContaining({ institutionId: a.id, isSenior: false })]);
      await expect(caller(a.lead).admin.addCommitteeMember({ userId: memberB.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(a.lead).admin.addCommitteeMember({ email: person.email!, institutionId: null } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      for (const staff of [a.lead, mainSenior]) await expect(caller(staff).governance.search({ query: "example" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      // Applications follow the same line.
      const applicant = await account("isolated-applicant");
      const id = await draft(applicant, a.id);
      await submit(applicant, id);
      for (const outsider of [b.lead, memberB, mainSenior, applicant]) await expect(caller(outsider).decide.card({ applicationId: id })).rejects.toMatchObject({ code: "FORBIDDEN" });
      const card = await caller(a.lead).decide.card({ applicationId: id });
      expect(card).toMatchObject({ open: true, level: "senior", institutionId: a.id });
      if (!card.open) throw new Error("Expected an open card");
      const vote = { applicationId: id, round: 1, decision: "rejected" as const, revision: card.revision, reason: "Synthetic reason for the applicant." };
      for (const outsider of [b.lead, mainSenior]) await expect(caller(outsider).decide.act(vote)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await caller(a.lead).decide.act(vote);
      expect(await read(id)).toMatchObject({ status: "rejected", decisionMethod: "senior", decisionCommittee: `isolated-a hospital ${tag} Research Ethics Committee` });
    }, 30_000);
    it("removes a member and their open work, but never yourself", async () => {
      const { id, lead } = await active("removal");
      const colleague = await account("removed");
      const seat = await caller(lead).institution.addMember({ email: colleague.email! });
      const applicant = await account("removal-applicant");
      const app = await draft(applicant, id);
      await submit(applicant, app);
      const [work] = await db.insert(reviewAssignments).values({ applicationId: app, committeeMemberId: seat.id, status: "pending", expiresAt: new Date(Date.now() + 3_600_000) });
      await expect(caller(lead).institution.removeMember({ memberId: (await seats(lead.id))[0].id })).rejects.toMatchObject(refusal("self"));
      await caller(lead).institution.removeMember({ memberId: seat.id });
      expect((await db.select().from(reviewAssignments).where(eq(reviewAssignments.id, work.insertId)))[0].status).toBe("expired");
      await expect(caller(colleague).decide.card({ applicationId: app })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect((await caller(colleague).institution.mine()).seat).toBeNull();
      // A new appointment is a new seat, not the old one with its history.
      expect((await caller(lead).institution.addMember({ email: colleague.email! })).id).not.toBe(seat.id);
    }, 30_000);
    it("cuts access at once on suspension and restores it on reactivation", async () => {
      const { id, lead } = await active("suspended");
      const applicant = await account("suspended-applicant");
      const app = await draft(applicant, id);
      await submit(applicant, app);
      const waiting = await draft(applicant, id);
      await caller(admin).institution.decide({ id, action: "suspend", note: "Annual check" });
      await expect(caller(lead).institution.members()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(lead).institution.addMember({ email: applicant.email! })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(lead).admin.addCommitteeMember({ email: applicant.email! })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(lead).decide.card({ applicationId: app })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect((await caller(lead).institution.mine()).seat).toMatchObject({ status: "suspended" });
      expect((await notes(lead.id)).some(note => note.message.includes("Annual check"))).toBe(true);
      expect((await caller(null).institution.options()).some(option => option.id === id)).toBe(false);
      expect((await caller(admin).institution.adminList({ status: "suspended" })).find(row => row.id === id)).toMatchObject({ openApplications: 1, members: 1, seniors: 1 });
      // The draft is safe. Submission explains the way forward.
      await expect(submit(applicant, waiting)).rejects.toMatchObject(refusal("committeeInactive"));
      expect((await read(waiting)).submittedAt).toBeNull();
      await expect(caller(applicant).application.create({ institutionId: id })).rejects.toMatchObject(refusal("committeeInactive"));
      await caller(applicant).application.setCommittee({ id: waiting, institutionId: null });
      await expect(submit(applicant, waiting)).resolves.toMatchObject({ success: true });
      await caller(admin).institution.decide({ id, action: "reactivate" });
      await expect(caller(lead).decide.card({ applicationId: app })).resolves.toMatchObject({ open: true });
      expect((await seats(lead.id))).toHaveLength(1);
    }, 30_000);
  });

  describe("the applicant's choice", () => {
    it("belongs to the applicant, works on a draft only and is part of what they consent to", async () => {
      const { id: institutionId } = await active("choice");
      const applicant = await account("choice-applicant"), stranger = await account("choice-stranger");
      const id = await draft(applicant);
      expect((await read(id)).institutionId).toBeNull();
      const before = (await caller(applicant).application.getById({ id })).submissionRevision!;
      for (const other of [stranger, admin, mainSenior]) await expect(caller(other).application.setCommittee({ id, institutionId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(caller(applicant).application.setCommittee({ id, institutionId: 2_000_000_000 })).rejects.toMatchObject(refusal("committeeInactive"));
      expect(await caller(applicant).application.setCommittee({ id, institutionId })).toMatchObject({ institutionId });
      const chosen = (await caller(applicant).application.getById({ id })).submissionRevision!;
      expect(chosen).not.toBe(before);
      await expect(caller(applicant).application.submit({ id, revision: before, allowAiScreening: true })).rejects.toMatchObject({ code: "CONFLICT" });
      // Choosing the main committee again gives the exact original hash.
      await caller(applicant).application.setCommittee({ id, institutionId: null });
      expect((await caller(applicant).application.getById({ id })).submissionRevision).toBe(before);
      await caller(applicant).application.setCommittee({ id, institutionId });
      await submit(applicant, id);
      await expect(caller(applicant).application.setCommittee({ id, institutionId: null })).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await read(id)).institutionId).toBe(institutionId);
      const [version] = await db.select().from(applicationVersions).where(eq(applicationVersions.applicationId, id));
      expect(JSON.parse(version.snapshot)).toMatchObject({ institutionId });
    }, 30_000);
    it("never carries votes, assignments or claims into another committee's round", async () => {
      const first = await active("round-one"), second = await active("round-two");
      const applicant = await account("round-applicant"), voter = await account("round-voter");
      const seat = await caller(first.lead).institution.addMember({ email: voter.email! });
      const id = await draft(applicant, first.id);
      await submit(applicant, id);
      const card = await caller(voter).decide.card({ applicationId: id });
      if (!card.open) throw new Error("Expected an open card");
      await caller(voter).decide.act({ applicationId: id, round: 1, decision: "rejected", revision: card.revision, reason: "Synthetic reason for the applicant." });
      const [leadSeat] = await seats(first.lead.id);
      await db.insert(reviewAssignments).values({ applicationId: id, committeeMemberId: leadSeat.id, status: "pending", expiresAt: new Date(Date.now() + 3_600_000) });
      await db.insert(workClaims).values({ applicationId: id, round: 1, token: randomUUID(), userId: first.lead.id, state: "claimed", expiresAt: new Date(Date.now() + 3_600_000) } as never);
      await db.update(applications).set({ status: "resubmission_required" }).where(eq(applications.id, id));
      await caller(applicant).application.setCommittee({ id, institutionId: second.id });
      await submit(applicant, id);
      expect(await read(id)).toMatchObject({ institutionId: second.id, submissionCount: 2, status: "pending_admin" });
      const left = await db.select().from(reviewAssignments).where(eq(reviewAssignments.applicationId, id)).orderBy(desc(reviewAssignments.id));
      expect(left).toHaveLength(2);
      expect(left.every(row => row.status === "expired")).toBe(true);
      expect(await db.select().from(workClaims).where(eq(workClaims.applicationId, id))).toEqual([]);
      for (const old of [first.lead, voter]) await expect(caller(old).decide.card({ applicationId: id })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(second.lead).decide.card({ applicationId: id })).resolves.toMatchObject({ open: true, round: 2, votes: { approved: 0, rejected: 0 } });
      expect(seat.id).toBeGreaterThan(0);
    }, 30_000);
  });

  describe("main committee appointments", () => {
    it("needs only an address and a level, and a verified account", async () => {
      const person = await account("main-new", { verified: false });
      const api = caller(admin).admin;
      await expect(api.addCommitteeMember({ email: person.email!, isSenior: true })).rejects.toMatchObject(refusal("unverified"));
      expect(await seats(person.id)).toEqual([]);
      await verify(person);
      await api.addCommitteeMember({ email: person.email!, isSenior: true });
      const [seat] = await seats(person.id);
      expect(seat).toMatchObject({ institutionId: null, isSenior: true, isActive: true });
      expect(seat.qualificationReference).toContain(`account #${admin.id}`);
      await expect(api.addCommitteeMember({ email: person.email!, isSenior: true })).rejects.toMatchObject(refusal("seatedHere"));
      await expect(api.addCommitteeMember({ email: `missing-${tag}@example.test` })).rejects.toMatchObject(refusal("notFound"));
      await expect(api.addCommitteeMember({ isSenior: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      // Lowering access never waits for a proof of address.
      await db.delete(emailVerifications).where(eq(emailVerifications.userId, person.id));
      await api.addCommitteeMember({ userId: person.id, isSenior: false, expectedSeat: { id: seat.id, isSenior: true } });
      expect((await seats(person.id))[0].isSenior).toBe(false);
    });
    it("never moves an institution's member, and keeps their committee when the level changes", async () => {
      const { id, lead } = await active("kept");
      await expect(caller(admin).admin.addCommitteeMember({ email: lead.email!, isSenior: false })).rejects.toMatchObject(refusal("seatedElsewhere"));
      const [seat] = await seats(lead.id);
      await caller(admin).admin.addCommitteeMember({ userId: lead.id, isSenior: false, expectedSeat: { id: seat.id, isSenior: true } });
      expect(await seats(lead.id)).toEqual([expect.objectContaining({ institutionId: id, isSenior: false })]);
    });
  });

  it("removes contact details when the requester closes their account", async () => {
    const { id, lead } = await active("erased");
    const { eraseUserAccount, exportUserData } = await import("./db");
    expect((await exportUserData(lead.id)).institutionRequests).toEqual([expect.objectContaining({ id, contactEmail: "office@example.test" })]);
    await eraseUserAccount(lead.id);
    expect((await db.select().from(institutions).where(eq(institutions.id, id)))[0]).toMatchObject({ contactEmail: "", contactPhone: null, contactRole: "", status: "active" });
    expect(await db.select().from(emailVerifications).where(eq(emailVerifications.userId, lead.id))).toEqual([]);
    expect((await caller(admin).institution.adminList({ status: "active" })).find(row => row.id === id)).toMatchObject({ seniors: 0, requester: { closed: true } });
  });
});
