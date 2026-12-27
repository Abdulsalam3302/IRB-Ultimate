import { readdir, rm } from "node:fs/promises";
import type { Pool, PoolConnection } from "mysql2";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../drizzle/schema";
import { appeals } from "../drizzle/governanceSchema";
import { reviewInvitations } from "../drizzle/institutionSchema";
import { workClaims } from "../drizzle/workSchema";
import { clearModel, context, decisionFixtures, isolated } from "./testing/decisionFixtures";

// Storage reads its folder once, at import. Point it at a temporary one first.
const dir = await vi.hoisted(async () => {
  const [{ mkdtemp }, { tmpdir }, { join }] = await Promise.all([import("node:fs/promises"), import("node:os"), import("node:path")]);
  return (process.env.UPLOADS_DIR = await mkdtemp(join(tmpdir(), "irb-quick-")));
});
const model = vi.hoisted(() => vi.fn());
vi.mock(import("./_core/llm"), async original => ({ ...(await original()), invokeLLM: model }));
vi.mock("./_core/budget", async original => ({ ...(await original<typeof import("./_core/budget")>()), reserveLlmCall: vi.fn(async () => ({ ok: true })) }));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => false) }));

const forbidden = { code: "FORBIDDEN" }, conflict = { code: "CONFLICT" }, precondition = { code: "PRECONDITION_FAILED" }, bad = { code: "BAD_REQUEST" };

describe.skipIf(!isolated)("fast decisions on real submissions", () => {
  const f = decisionFixtures();
  let api: (user: schema.User | null) => ReturnType<typeof import("./routers").appRouter.createCaller>;
  let applicant: schema.User, admin: schema.User, senior: schema.User, first: schema.User, second: schema.User, third: schema.User;
  let siteA: number, siteB: number, seniorA: schema.User, seniorB: schema.User;

  /** What the review screen would send for the version it shows. */
  async function tap(user: schema.User, id: number, over: Record<string, unknown> = {}) {
    const card = await api(admin).decide.card({ applicationId: id });
    if (!card.open) throw new Error("Not open");
    return { applicationId: id, round: card.round, revision: card.revision, decision: "approved" as const, ...over };
  }
  const act = async (user: schema.User, id: number, over: Record<string, unknown> = {}) => api(user).decide.act(await tap(user, id, over));
  const inQueue = async (user: schema.User, id: number) => (await api(user).decide.queue({})).entries.find(row => row.id === id);

  beforeAll(async () => {
    for (const [name, value] of Object.entries({ STORAGE_PROVIDER: "local", IRB_ISSUANCE_ENABLED: "true", IRB_INTAKE_MODE: "open",
      AI_ENABLED: "1", PUBLIC_SITE_URL: "https://irb.example.test", PUBLIC_APP_URL: "https://irb.example.test", MAIL_PROVIDER: "resend",
      MAIL_ENCRYPTION_KEY: "34".repeat(32), RESEND_API_KEY: "synthetic-key" })) vi.stubEnv(name, value);
    model.mockImplementation(async input => clearModel(input));
    const { appRouter } = await import("./routers");
    api = user => appRouter.createCaller(context(user));
    applicant = await f.user("applicant");
    admin = await f.user("Admin", "admin");
    [senior, first, second, third, seniorA, seniorB] = [await f.user("Senior"), await f.user("First"), await f.user("Second"), await f.user("Third"),
      await f.user("SeniorA"), await f.user("SeniorB")];
    siteA = await f.institution("Synthetic University A");
    siteB = await f.institution("Synthetic University B");
    await f.seat(senior, null, true);
    for (const member of [first, second, third]) await f.seat(member, null);
    await f.seat(seniorA, siteA, true);
    await f.seat(seniorB, siteB, true);
  }, 30_000);
  beforeEach(() => { vi.stubEnv("IRB_ISSUANCE_ENABLED", "true"); });
  afterAll(async () => {
    await f.cleanup();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
    await (await import("./db")).closeDatabase();
  });

  it("counts a vote that was committed after this transaction took its snapshot", async () => {
    // TiDB takes the snapshot at BEGIN, before the wait for the application lock.
    const { liveVotes } = await import("./services/quickDecision");
    const { retryWriteConflict } = await import("./services/retryWriteConflict");
    const id = await f.submitted(applicant);
    let voted = false;
    const seen = await retryWriteConflict(async () => (await f.db()).transaction(async tx => {
      await liveVotes(tx, [id]);
      if (!voted) expect(await act(first, id)).toMatchObject({ final: false, votes: 1 });
      voted = true;
      return liveVotes(tx, [id], true);
    }));
    expect(seen.map(vote => vote.userId)).toEqual([first.id]);
  });

  it("lets an administrator without a committee seat approve in one call", async () => {
    const id = await f.submitted(applicant);
    expect(await inQueue(admin, id)).toMatchObject({ oneTap: true, route: "standard", category: "exempt", classified: true });
    const result = await act(admin, id, { signerName: "Dr Typed Name" });
    expect(result).toMatchObject({ final: true, success: true, irbNumber: expect.stringMatching(/^IRB-SA-\d{4}-[A-F0-9]{20}$/), certificatePending: false });
    const app = await f.one(id);
    expect(app).toMatchObject({ status: "approved", irbCategory: "exempt", humanDecisionByUserId: admin.id, decisionMethod: "administrator",
      decisionSignerName: "Dr Typed Name", decisionCommittee: "IRB Saudi Arabia", certificateUrl: expect.stringMatching(/^\/uploads\/certificates\//) });
    expect((await readdir(join(dir, "certificates"))).some(name => app.certificateUrl!.endsWith(name))).toBe(true);
    const mail = await (await f.db()).select().from(schema.emailOutbox).where(eq(schema.emailOutbox.userId, applicant.id));
    expect(mail.length).toBeGreaterThan(0);
    expect(JSON.stringify(mail)).not.toContain(app.irbNumber);
    const log = await f.audit(id, "admin_approved");
    expect(log).toMatchObject([{ userId: admin.id, actorRole: "admin", details: { decisionBasis: "administrator", signer: "Dr Typed Name", requestedCategory: "full_board", finalCategory: "exempt", irbNumber: app.irbNumber } }]);
    for (const user of [admin, senior, first]) expect(await inQueue(user, id)).toBeUndefined();
  });

  it("lets a senior member approve in one call and tells every administrator", async () => {
    const id = await f.submitted(applicant, { aiCategory: "full_board" });
    expect(await inQueue(senior, id)).toMatchObject({ oneTap: false, category: "full_board" });
    expect(await act(senior, id)).toMatchObject({ final: true, irbNumber: expect.any(String) });
    expect(await f.one(id)).toMatchObject({ decisionMethod: "senior", decisionSignerName: senior.name, irbCategory: "full_board" });
    expect(await f.audit(id, "admin_approved")).toMatchObject([{ actorRole: "senior", details: { decisionBasis: "senior", signer: senior.name } }]);
    const notices = await (await f.db()).select().from(schema.notifications).where(and(eq(schema.notifications.applicationId, id), eq(schema.notifications.userId, admin.id)));
    expect(notices.some(row => row.message.includes("admin_approved"))).toBe(true);
  });

  it("needs two different members, records both typed names and hides settled work", async () => {
    const id = await f.submitted(applicant);
    expect(await act(first, id, { signerName: "Dr First Typed" })).toEqual({ final: false, votes: 1, needed: 2 });
    await expect(act(first, id)).rejects.toMatchObject(conflict);
    expect(await f.one(id)).toMatchObject({ humanDecisionAt: null, irbNumber: null });
    expect(await inQueue(first, id)).toBeUndefined();
    expect(await inQueue(second, id)).toMatchObject({ votes: { approved: 1, rejected: 0, needed: 2, mine: null } });
    expect(await act(second, id, { signerName: "Dr Second Typed" })).toMatchObject({ final: true, irbNumber: expect.any(String) });
    expect(await f.one(id)).toMatchObject({ decisionMethod: "two_members", decisionSignerName: "Dr First Typed · Dr Second Typed" });
    expect(await f.audit(id, "admin_approved")).toMatchObject([{ actorRole: "committee", details: { decisionBasis: "two_members", signer: "Dr First Typed · Dr Second Typed" } }]);
    await expect(api(third).decide.act({ applicationId: id, round: 1, revision: "a".repeat(64), decision: "approved" })).rejects.toMatchObject(conflict);
  });

  it("settles a split vote with the third member and keeps both sides", async () => {
    const id = await f.submitted(applicant);
    await act(first, id);
    expect(await act(second, id, { decision: "rejected", reason: "The consent page is missing." })).toMatchObject({ final: false });
    expect(await act(third, id, { decision: "rejected", reason: "Please add the consent page." })).toMatchObject({ final: true, irbNumber: null });
    const app = await f.one(id);
    expect(app).toMatchObject({ status: "rejected", decisionMethod: "two_members", irbNumber: null, approvedAt: null,
      decisionSignerName: `${second.name} · ${third.name}` });
    expect(app.rejectionReason).toBe("The consent page is missing.\n\nPlease add the consent page.");
    expect((await f.audit(id, "admin_rejected"))[0].details.votes).toHaveLength(3);
  });

  it("settles exactly once under a double tap or two people at the same time", async () => {
    for (const pair of [[admin, admin], [admin, senior]]) {
      const id = await f.submitted(applicant);
      const input = await tap(admin, id);
      const results = await Promise.allSettled(pair.map(user => api(user).decide.act(input)));
      expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
      expect(results.find(row => row.status === "rejected")).toMatchObject({ reason: conflict });
      expect(await f.audit(id, "admin_approved")).toHaveLength(1);
    }
    const id = await f.submitted(applicant);
    const input = await tap(admin, id);
    const votes = await Promise.all([first, second].map(user => api(user).decide.act(input)));
    expect(votes.filter(row => row.final)).toHaveLength(1);
    expect(await f.audit(id, "admin_approved")).toHaveLength(1);
  });

  it("refuses a stale round or revision, and text altered after submission", async () => {
    const id = await f.submitted(applicant);
    const input = await tap(admin, id);
    await expect(api(admin).decide.act({ ...input, revision: "b".repeat(64) })).rejects.toMatchObject(conflict);
    await expect(api(admin).decide.act({ ...input, round: 2 })).rejects.toMatchObject(conflict);
    await (await f.db()).update(schema.applications).set({ methodology: "Different methods" }).where(eq(schema.applications.id, id));
    await expect(api(admin).decide.act(input)).rejects.toMatchObject(conflict);
    expect(await inQueue(admin, id)).toMatchObject({ oneTap: false });
    const altered = await api(admin).decide.card({ applicationId: id });
    expect(altered).toMatchObject({ intact: false, oneTap: false });
    await expect(api(admin).decide.act({ ...input, revision: altered.open ? altered.revision : "" })).rejects.toMatchObject(conflict);
  });

  it("keeps everyone listed on a study away from its decision", async () => {
    const own = await f.submitted(admin);
    const asInvestigator = await f.submitted(applicant, { piEmail: `  ${admin.email!.toUpperCase()} ` });
    const asCoauthor = await f.submitted(applicant);
    // Authors join the hash, so list the co-author before the check on that row alone.
    await (await f.db()).insert(schema.researchAuthors).values([admin, senior, first].map(user =>
      ({ applicationId: asCoauthor, name: "Listed", email: user.email!.toUpperCase() })));
    for (const [user, id] of [[admin, own], [admin, asInvestigator], [admin, asCoauthor], [senior, asCoauthor], [first, asCoauthor]] as const) {
      await expect(api(user).decide.card({ applicationId: id })).rejects.toMatchObject(forbidden);
      await expect(api(user).decide.act({ applicationId: id, round: 1, revision: "a".repeat(64), decision: "approved" })).rejects.toMatchObject(forbidden);
      expect(await inQueue(user, id)).toBeUndefined();
    }
    expect(await inQueue(second, asCoauthor)).toBeDefined();
  });

  it("keeps every committee to its own studies in both directions", async () => {
    const main = await f.submitted(applicant);
    const inA = await f.submitted(applicant, { institutionId: siteA });
    for (const [user, id] of [[seniorA, main], [senior, inA], [first, inA], [seniorB, inA], [applicant, inA]] as const) {
      await expect(api(user).decide.card({ applicationId: id })).rejects.toMatchObject(forbidden);
      await expect(api(user).decide.act(await tap(user, id))).rejects.toMatchObject(forbidden);
    }
    expect(await inQueue(seniorB, inA)).toBeUndefined();
    expect(await inQueue(seniorA, main)).toBeUndefined();
    expect(await act(seniorA, inA)).toMatchObject({ final: true });
    expect(await f.one(inA)).toMatchObject({ decisionCommittee: "Synthetic University A Ethics Committee", decisionMethod: "senior" });
  });

  it("stops decisions when the institution is suspended", async () => {
    const id = await f.submitted(applicant, { institutionId: siteB });
    const input = await tap(admin, id);
    await f.setInstitution(siteB, "suspended");
    try {
      await expect(api(seniorB).decide.queue({})).resolves.toMatchObject({ entries: [] });
      await expect(api(seniorB).decide.card({ applicationId: id })).rejects.toMatchObject(forbidden);
      await expect(api(seniorB).decide.act(input)).rejects.toMatchObject(forbidden);
      await expect(api(admin).decide.act(input)).rejects.toMatchObject(conflict);
      expect(await inQueue(admin, id)).toBeUndefined();
    } finally { await f.setInstitution(siteB, "active"); }
    expect(await api(seniorB).decide.act(input)).toMatchObject({ final: true });
  });

  it("respects a hold, but another person's claim never blocks the first to decide", async () => {
    const id = await f.submitted(applicant);
    const claim = { token: "test-claim", applicationId: id, round: 1, userId: senior.id, expiresAt: new Date(Date.now() + 3600_000) };
    await (await f.db()).insert(workClaims).values({ ...claim, state: "held", reason: "Waiting for a document" });
    await expect(act(admin, id)).rejects.toMatchObject(conflict);
    expect(await inQueue(admin, id)).toBeUndefined();
    await (await f.db()).update(workClaims).set({ state: "claimed" }).where(eq(workClaims.applicationId, id));
    expect(await inQueue(admin, id)).toBeDefined();
    expect(await act(admin, id)).toMatchObject({ final: true });
  });

  it("asks for acknowledgement when the AI check is not clear, and works with issuance off only for rejections", async () => {
    const id = await f.submitted(applicant, { screened: false });
    expect(await inQueue(admin, id)).toMatchObject({ route: "pending", oneTap: false });
    for (const user of [admin, senior, first]) await expect(act(user, id)).rejects.toMatchObject(precondition);
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "false");
    await expect(act(admin, id, { acknowledged: true })).rejects.toMatchObject(precondition);
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
    expect(await act(admin, id, { acknowledged: true })).toMatchObject({ final: true });
    expect(await f.audit(id, "admin_approved")).toMatchObject([{ details: { acknowledged: true, screeningRoute: "pending" } }]);
  });

  it("requires a reason to reject", async () => {
    const id = await f.submitted(applicant);
    for (const reason of [undefined, "Too short"]) await expect(act(admin, id, { decision: "rejected", reason })).rejects.toMatchObject(bad);
    await expect(act(admin, id, { signerName: "Line\nbreak" })).rejects.toMatchObject(bad);
    expect(await act(admin, id, { decision: "rejected", reason: "The questionnaire is missing." })).toMatchObject({ final: true, irbNumber: null });
  });

  it("refuses digital reviewers, deleted accounts, inactive seats and people with no seat", async () => {
    const id = await f.submitted(applicant);
    const robot = await f.user("robot", "admin", { loginMethod: "digital_reviewer" });
    const seated = await f.user("seated", "user", { openId: `digital-reviewer:${f.userIds.length}-${id}` });
    const gone = await f.user("gone", "admin", { loginMethod: "deleted" });
    const retired = await f.user("retired");
    await f.seat(seated, null, true);
    const seat = await f.seat(retired, null, true);
    await (await f.db()).update(schema.committeeMembers).set({ isActive: false }).where(eq(schema.committeeMembers.id, seat));
    const input = await tap(admin, id);
    for (const user of [robot, seated, gone, retired, applicant]) {
      await expect(api(user).decide.act(input)).rejects.toMatchObject(forbidden);
      await expect(api(user).decide.queue({})).rejects.toMatchObject(forbidden);
    }
  });

  it("counts invited people and answers a full page with a fixed number of queries", async () => {
    const id = await f.submitted(applicant);
    // The real first wave already ran. Replace it with a known ledger.
    await (await f.db()).delete(reviewInvitations).where(eq(reviewInvitations.applicationId, id));
    await (await f.db()).insert(reviewInvitations).values([first, first, second].map((user, attempt) => ({ applicationId: id, round: 1, userId: user.id, attempt, wave: attempt, seat: "member" })));
    expect(await inQueue(admin, id)).toMatchObject({ invited: 2 });
    const pool = (await f.db() as unknown as { $client: Pool }).$client;
    const measure = async () => {
      let queries = 0;
      const spies: { mockRestore(): void }[] = [];
      const watch = (link: PoolConnection) => {
        const real = link.query.bind(link);
        spies.push(vi.spyOn(link, "query").mockImplementation(((...args: Parameters<typeof real>) => { queries++; return real(...args); }) as never));
      };
      pool.on("acquire", watch);
      try { return { rows: (await api(admin).decide.queue({})).entries.length, queries }; }
      finally { pool.off("acquire", watch); spies.forEach(spy => spy.mockRestore()); }
    };
    const before = await measure();
    const row = await f.one(id);
    const { id: _id, ...copy } = row;
    const inserted = await (await f.db()).insert(schema.applications).values(Array.from({ length: 60 }, () => copy)).$returningId();
    f.appIds.push(...inserted.map(item => item.id));
    const after = await measure();
    expect(after.rows).toBe(40);
    expect(before.queries).toBeGreaterThan(5);
    expect(after.queries).toBe(before.queries);
    await (await f.db()).delete(schema.applications).where(inArray(schema.applications.id, inserted.map(item => item.id)));
  });

  it("withdraws with a reason only, by an administrator or a senior of the same committee", async () => {
    const id = await f.submitted(applicant, { institutionId: siteA });
    await act(admin, id);
    const reason = "A safety report changed the risk.";
    for (const user of [senior, seniorB, first, applicant]) await expect(api(user).admin.retractApplication({ applicationId: id, reason })).rejects.toMatchObject(forbidden);
    await expect(api(seniorA).admin.retractApplication({ applicationId: id, reason: "short" })).rejects.toMatchObject(bad);
    const results = await Promise.allSettled([1, 2].map(() => api(seniorA).admin.retractApplication({ applicationId: id, reason, signerName: "Dr A Typed" })));
    expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
    expect(await f.one(id)).toMatchObject({ status: "retracted", retractedByUserId: seniorA.id, humanDecisionByUserId: admin.id, retractionReason: reason, retractionCertificateUrl: expect.any(String) });
    expect(await f.audit(id, "admin_retracted")).toMatchObject([{ actorRole: "senior", details: { decisionBasis: "senior", signer: "Dr A Typed", reason } }]);
    const { irbNumber } = await f.one(id);
    const lookup = await api(null).verify.verifyIrb({ irbNumber: irbNumber! });
    expect(lookup).toMatchObject({ found: true, retracted: true, committee: "Synthetic University A Ethics Committee", method: "administrator" });
    expect(JSON.stringify(lookup)).not.toContain(reason);
  });

  it("reopens a rejection with fresh votes, and waits for a pending appeal", async () => {
    const id = await f.submitted(applicant);
    for (const user of [first, second]) await act(user, id, { decision: "rejected", reason: "The data source is unclear." });
    const reason = "The applicant sent the missing document.";
    await expect(api(senior).admin.reopenDecision({ applicationId: id, reason })).rejects.toMatchObject(forbidden);
    await api(applicant).governance.appeal({ applicationId: id, round: 1, grounds: "Please look at the data source section again." });
    await expect(api(admin).admin.reopenDecision({ applicationId: id, reason })).rejects.toMatchObject(conflict);
    await (await f.db()).update(appeals).set({ outcome: "upheld", resolvedAt: new Date() }).where(eq(appeals.applicationId, id));
    await api(admin).admin.reopenDecision({ applicationId: id, reason });
    expect(await f.one(id)).toMatchObject({ status: "pending_admin", irbCategory: "full_board", humanDecisionAt: null, decisionMethod: null, decisionSignerName: null, rejectionReason: null, certificateUrl: null });
    expect(await f.audit(id, "decision_reopened")).toMatchObject([{ details: { reason, previous: { status: "rejected", method: "two_members", reason: expect.stringContaining("data source") } } }]);
    // The one-tap card still works and the earlier votes no longer count.
    expect(await inQueue(first, id)).toMatchObject({ oneTap: true, votes: { approved: 0, rejected: 0, mine: null } });
    expect(await act(first, id)).toMatchObject({ final: false, votes: 1 });
    expect(await act(second, id)).toMatchObject({ final: true });
    await expect(api(admin).admin.reopenDecision({ applicationId: id, reason })).rejects.toMatchObject(conflict);
  });

  it("corrects a certificate under the same number and keeps both values in the log", async () => {
    const id = await f.submitted(applicant);
    await act(admin, id);
    const before = await f.one(id);
    const versions = await (await import("./db")).getApplicationVersions(id);
    const input = { applicationId: id, reason: "The name was misspelled.", changes: { principalInvestigator: "Dr Corrected Name" } };
    await expect(api(senior).admin.correctRecord(input)).rejects.toMatchObject(forbidden);
    for (const changes of [{}, { principalInvestigator: " " }, { principalInvestigator: before.principalInvestigator! }, { irbNumber: "IRB-FAKE-1" }])
      await expect(api(admin).admin.correctRecord({ ...input, changes: changes as never })).rejects.toMatchObject(bad);
    const result = await api(admin).admin.correctRecord(input);
    const after = await f.one(id);
    expect(result).toMatchObject({ irbNumber: before.irbNumber, certificatePending: false });
    expect(after).toMatchObject({ principalInvestigator: "Dr Corrected Name", irbNumber: before.irbNumber, approvedAt: before.approvedAt, humanDecisionByUserId: admin.id });
    expect(after.certificateUrl).toBeTruthy();
    expect(after.certificateUrl).not.toBe(before.certificateUrl);
    expect(await (await import("./db")).getApplicationVersions(id)).toEqual(versions);
    expect(await f.audit(id, "record_corrected")).toMatchObject([{ details: { reason: input.reason, changes: { principalInvestigator: { before: before.principalInvestigator, after: "Dr Corrected Name" } } } }]);
    const open = await f.submitted(applicant);
    await expect(api(admin).admin.correctRecord({ ...input, applicationId: open })).rejects.toMatchObject(conflict);
  });

  it("shows administrators a filtered log and exports a register that cannot run formulas", async () => {
    const id = await f.submitted(applicant, { institutionId: siteA, researchTitle: "=HYPERLINK(\"https://example.test\",\"open\") study of sleep quality" });
    await act(seniorA, id, { signerName: "Dr A Typed" });
    await expect(api(seniorA).admin.decisionLog({})).rejects.toMatchObject(forbidden);
    const log = await api(admin).admin.decisionLog({ institutionId: siteA });
    expect(log.entries[0]).toMatchObject({ applicationId: id, action: "admin_approved", actorName: seniorA.name, actorLevel: "senior", signer: "Dr A Typed",
      method: "senior", committee: "Synthetic University A Ethics Committee", category: "exempt", irbNumber: (await f.one(id)).irbNumber });
    expect((await api(admin).admin.decisionLog({ institutionId: null })).entries.some(row => row.applicationId === id)).toBe(false);
    const next = await api(admin).admin.decisionLog({ before: log.entries[0].id });
    expect(next.entries.every(row => row.id < log.entries[0].id)).toBe(true);

    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Riyadh" }).format(new Date());
    await expect(api(seniorA).admin.approvalRegisterCsv({ from: today, to: today })).rejects.toMatchObject(forbidden);
    await expect(api(admin).admin.approvalRegisterCsv({ from: today, to: "2020-01-01" })).rejects.toMatchObject(bad);
    const { csv, filename } = await api(admin).admin.approvalRegisterCsv({ from: today, to: today });
    expect(filename).toBe(`approval-register-${today}-to-${today}.csv`);
    expect(csv).toContain(`"'=HYPERLINK(""https://example.test"",""open"") study of sleep quality"`);
    expect(csv).toContain("Direct decision by one senior committee member");
    expect((await api(admin).admin.approvalRegisterCsv({ from: "2020-01-01", to: "2020-01-02" })).csv.trim().split("\r\n")).toHaveLength(1);
  });
});
