import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { clearModel, context, decisionFixtures, isolated } from "./testing/decisionFixtures";

const model = vi.hoisted(() => vi.fn());
vi.mock(import("./_core/llm"), async original => ({ ...(await original()), invokeLLM: model }));
vi.mock("./_core/budget", async original => ({ ...(await original<typeof import("./_core/budget")>()), reserveLlmCall: vi.fn(async () => ({ ok: true })) }));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => false) }));
vi.mock("./services/decisionArchive", async original => ({ ...(await original<typeof import("./services/decisionArchive")>()), saveDecisionCopy: vi.fn(async () => "/uploads/certificates/test.pdf") }));

type Home = number | null;
const ok = "ok", no = "FORBIDDEN";

/** Every staff entry point, asked by staff of every committee, about a study of every committee. */
describe.skipIf(!isolated)("tenant boundary and conflict of interest at every staff entry point", () => {
  const f = decisionFixtures();
  let api: (user: schema.User | null) => ReturnType<typeof import("./routers").appRouter.createCaller>;
  let applicant: schema.User, admin: schema.User, both: schema.User;
  const homes: Record<"main" | "A" | "B", Home> = { main: null, A: null, B: null };
  const seniors = {} as Record<"main" | "A" | "B", schema.User>, members = {} as Record<"main" | "A" | "B", schema.User>;
  const memberSeats = {} as Record<"main" | "A" | "B", number>;
  const names = ["main", "A", "B"] as const;
  const code = (call: Promise<unknown>) => call.then(() => ok, error => error.code as string);
  const list = async (user: schema.User, applicationId: number) => (await api(user).work.list({ applicationId })).entries.length;
  const remove = async (id: number) => (await f.db()).delete(schema.reviewAssignments).where(eq(schema.reviewAssignments.applicationId, id));

  beforeAll(async () => {
    for (const [name, value] of Object.entries({ IRB_ISSUANCE_ENABLED: "true", IRB_INTAKE_MODE: "open", AI_ENABLED: "1", PUBLIC_SITE_URL: "https://irb.example.test" })) vi.stubEnv(name, value);
    model.mockImplementation(async input => clearModel(input));
    const { appRouter } = await import("./routers");
    api = user => appRouter.createCaller(context(user));
    applicant = await f.user("applicant"); admin = await f.user("admin", "admin"); both = await f.user("both");
    homes.A = await f.institution("Matrix A"); homes.B = await f.institution("Matrix B");
    for (const name of names) {
      seniors[name] = await f.user(`senior-${name}`); members[name] = await f.user(`member-${name}`);
      await f.seat(seniors[name], homes[name], true);
      memberSeats[name] = await f.seat(members[name], homes[name]);
    }
    // Holds two seats. The newer one must not hide the older one.
    await f.seat(both, homes.A, true);
    await f.seat(both, homes.B);
  }, 30_000);
  afterAll(async () => {
    await f.cleanup(); vi.unstubAllEnvs();
    await (await import("./db")).closeDatabase();
  });

  it.each(names)("limits open studies of committee %s to its own staff", async home => {
    const id = await f.submitted(applicant, { institutionId: homes[home] });
    const ticket = { applicationId: id, round: 1 };
    for (const desk of names) {
      const want = desk === home ? ok : no;
      const senior = seniors[desk], member = members[desk];
      expect(await code(api(senior).application.getById({ id })), `senior ${desk}`).toBe(want);
      expect(await code(api(senior).application.getVersions({ applicationId: id }))).toBe(want);
      expect(await code(api(senior).authors.getByApplication({ applicationId: id }))).toBe(want);
      expect(await code(api(senior).review.getByApplication({ applicationId: id }))).toBe(want);
      expect(await code(api(senior).decide.card({ applicationId: id }))).toBe(want);
      expect(await code(api(member).decide.card({ applicationId: id }))).toBe(want);
      expect((await api(senior).governance.cases()).some(row => row.id === id)).toBe(desk === home);
      expect(await list(senior, id)).toBe(desk === home ? 1 : 0);
      expect(await list(member, id)).toBe(desk === home ? 1 : 0);
      // One tap from the review screen: no claim is needed to read the whole file.
      expect(await code(api(member).application.getById({ id })), `member ${desk}`).toBe(want);
      expect(await code(api(member).authors.getByApplication({ applicationId: id }))).toBe(want);
      expect(await code(api(member).work.act({ ...ticket, action: "review" }))).toBe(want);
      expect(await code(api(member).application.getById({ id }))).toBe(want);
      expect((await api(member).review.myPendingReviews()).some(row => row.applicationId === id)).toBe(desk === home);
      await remove(id);
      expect(await code(api(senior).work.act({ ...ticket, action: "take" }))).toBe(want);
      expect(await code(api(senior).work.reviewers({ applicationId: id }))).toBe(want);
      expect(await code(api(senior).work.plan({ ...ticket, lang: "en" }))).toBe(want);
      if (desk === home) {
        const pool = (await api(senior).work.reviewers({ applicationId: id })).map(row => row.id);
        expect(pool).toContain(memberSeats[home]);
        for (const other of names) if (other !== home) {
          expect(pool).not.toContain(memberSeats[other]);
          expect(await code(api(senior).work.act({ ...ticket, action: "assign", committeeMemberId: memberSeats[other] }))).toBe(no);
        }
        await api(admin).work.act({ ...ticket, action: "release", expectedClaim: (await api(admin).work.list({ applicationId: id })).entries[0].claimToken! });
      }
    }
    expect(await code(api(admin).application.getById({ id }))).toBe(ok);
    expect(await list(admin, id)).toBe(1);
  });

  it.each(names)("limits approved studies and appeals of committee %s to its own seniors", async home => {
    const approved = await f.submitted(applicant, { institutionId: homes[home] });
    await api(admin).decide.act({ applicationId: approved, round: 1, decision: "approved", revision: ((await api(admin).decide.card({ applicationId: approved })) as { revision: string }).revision });
    const refused = await f.submitted(applicant, { institutionId: homes[home] });
    await api(admin).decide.act({ applicationId: refused, round: 1, decision: "rejected", reason: "The data source is unclear.", revision: ((await api(admin).decide.card({ applicationId: refused })) as { revision: string }).revision });
    await api(applicant).governance.appeal({ applicationId: refused, round: 1, grounds: "Please look at the data source section again." });
    const [appeal] = (await api(seniors[home]).governance.pending()).filter(row => row.applicationId === refused);
    for (const desk of names) {
      const want = desk === home ? ok : no;
      expect(await code(api(seniors[desk]).application.getById({ id: approved }))).toBe(want);
      expect((await api(seniors[desk]).work.list({ approved: true, applicationId: approved })).entries).toHaveLength(desk === home ? 1 : 0);
      expect(await code(api(seniors[desk]).application.getById({ id: refused }))).toBe(want);
      expect((await api(seniors[desk]).governance.pending()).some(row => row.applicationId === refused)).toBe(desk === home);
      expect(await code(api(members[desk]).application.getById({ id: approved }))).toBe(no);
    }
    const resolve = { appealId: appeal.id, applicationId: refused, outcome: "upheld" as const, independent: true as const, resolution: "The reasons still apply after a second look." };
    for (const desk of names) if (desk !== home) {
      expect(await code(api(seniors[desk]).governance.resolve(resolve))).toBe(no);
      expect(await code(api(seniors[desk]).admin.retractApplication({ applicationId: approved, reason: "Not this committee's study." }))).toBe(no);
    }
    // The administrator signed this decision, so another person hears the appeal.
    expect(await code(api(admin).governance.resolve(resolve))).toBe(no);
    expect(await code(api(seniors[home]).governance.resolve(resolve))).toBe(ok);
    expect(await code(api(seniors[home]).admin.retractApplication({ applicationId: approved, reason: "A safety report changed the risk." }))).toBe(ok);
  });

  it("uses the seat in the right committee when one person holds two", async () => {
    const inA = await f.submitted(applicant, { institutionId: homes.A }), inB = await f.submitted(applicant, { institutionId: homes.B });
    const main = await f.submitted(applicant);
    expect(await api(both).decide.card({ applicationId: inA })).toMatchObject({ level: "senior" });
    expect(await api(both).decide.card({ applicationId: inB })).toMatchObject({ level: "member" });
    expect(await code(api(both).decide.card({ applicationId: main }))).toBe(no);
    expect(await code(api(both).application.getById({ id: inA }))).toBe(ok);
    expect(await code(api(both).application.getById({ id: inB }))).toBe(ok);
    // Senior in A gives no senior reach into B.
    expect(await code(api(both).work.act({ applicationId: inB, round: 1, action: "take" }))).toBe(no);
    expect(await list(both, inB)).toBe(0);
  });

  it("lets an ordinary member read an open study without a claim, and closes it with the outcome", async () => {
    const { loadApplicationForViewer } = await import("./routers");
    const member = members.main;
    // The upload route asks this same gate before it serves a file.
    const gate = (user: schema.User, id: number) => code(loadApplicationForViewer(context(user) as { user: schema.User }, id));
    const card = async (id: number) => ({ applicationId: id, round: 1, revision: ((await api(admin).decide.card({ applicationId: id })) as { revision: string }).revision });
    const settle = {
      approved: async (id: number) => api(admin).decide.act({ ...await card(id), decision: "approved" }),
      rejected: async (id: number) => api(admin).decide.act({ ...await card(id), decision: "rejected", reason: "The data source is unclear." }),
      changes: async (id: number) => api(admin).decide.requestChanges({ ...await card(id), reason: "Please attach the consent form." }),
    };
    for (const [name, end] of Object.entries(settle)) {
      const id = await f.submitted(applicant);
      expect(await gate(member, id), name).toBe(ok);
      expect([await gate(members.A, id), await gate(both, id)], name).toEqual([no, no]);
      // Taking part gives nothing that lasts beyond the outcome.
      await api(member).decide.act({ ...await card(id), decision: "approved" });
      expect(await gate(member, id), name).toBe(ok);
      await end(id);
      expect(await gate(member, id), name).toBe(no);
      expect(await code(api(member).application.getById({ id })), name).toBe(no);
    }
    const draft = await (await import("./db")).createApplication({ applicantId: applicant.id, status: "stage2_pending" });
    f.appIds.push(draft);
    expect(await gate(member, draft)).toBe(no);
    for (const place of [{ piEmail: member.email! }, { authorEmail: member.email! }])
      expect(await gate(member, await f.submitted(applicant, place))).toBe(no);
  });

  it("closes every door when the institution is suspended and opens them again after", async () => {
    const id = await f.submitted(applicant, { institutionId: homes.A });
    const senior = seniors.A, member = members.A;
    await api(member).work.act({ applicationId: id, round: 1, action: "review" });
    const doors = () => Promise.all([api(senior).application.getById({ id }), api(member).application.getById({ id }), api(senior).decide.card({ applicationId: id }),
      api(senior).work.act({ applicationId: id, round: 1, action: "take" }), api(senior).governance.cases(), api(senior).governance.pending()].map(code));
    await f.setInstitution(homes.A!, "suspended");
    try {
      expect(await doors()).toEqual(Array(6).fill(no));
      expect(await list(senior, id)).toBe(0);
      expect(await api(member).review.myPendingReviews()).toEqual([]);
      expect(await code(api(admin).application.getById({ id }))).toBe(ok);
      expect(await (await import("./db")).availableSignerFor(await f.one(id))).toBe(false);
    } finally { await f.setInstitution(homes.A!, "active"); }
    expect(await doors()).toEqual(Array(6).fill(ok));
  });

  it("treats a listed investigator or co-author like the applicant everywhere", async () => {
    const listed = [seniors.main, members.main];
    for (const place of ["piEmail", "author"] as const) for (const person of listed) {
      const id = await f.submitted(applicant, place === "piEmail" ? { piEmail: person.email!.toUpperCase() } : { authorEmail: ` ${person.email} ` });
      const ticket = { applicationId: id, round: 1 };
      expect(await list(person, id)).toBe(0);
      expect((await api(person).decide.queue({})).entries.some(row => row.id === id)).toBe(false);
      expect(await code(api(person).decide.card({ applicationId: id }))).toBe(no);
      expect(await code(api(person).application.getById({ id }))).toBe(no);
      expect(await code(api(person).work.act({ ...ticket, action: "review" }))).toBe(no);
      if (person === seniors.main) expect(await code(api(person).work.act({ ...ticket, action: "take" }))).toBe(no);
      if (person === members.main) expect(await code(api(admin).admin.manualAssign({ ...ticket, committeeMemberId: memberSeats.main }))).toBe(no);
      // An old vote by a listed person never counts.
      await (await f.db()).insert(schema.reviewAssignments).values({ applicationId: id, committeeMemberId: memberSeats.main, status: "approved", respondedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
      const card = await api(admin).decide.card({ applicationId: id });
      expect(card).toMatchObject({ votes: { approved: person === members.main ? 0 : 1 } });
      await api(admin).decide.act({ ...ticket, decision: "rejected", reason: "The data source is unclear.", revision: (card as { revision: string }).revision });
      await api(applicant).governance.appeal({ ...ticket, grounds: "Please look at the data source section again." });
      expect(await code(api(seniors.main).application.getById({ id }))).toBe(person === seniors.main ? no : ok);
    }
  });

  it("hides colleagues' votes from a member until their own vote is in", async () => {
    const id = await f.submitted(applicant);
    const other = await f.user("other");
    const seat = await f.seat(other, null);
    await api(members.main).work.act({ applicationId: id, round: 1, action: "review" });
    await (await f.db()).insert(schema.reviewAssignments).values({ applicationId: id, committeeMemberId: seat, status: "rejected", comments: "Colleague opinion", respondedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
    const read = async (user: schema.User) => JSON.stringify(await api(user).review.getByApplication({ applicationId: id }));
    expect(await read(members.main)).not.toContain("Colleague opinion");
    expect(await read(seniors.main)).toContain("Colleague opinion");
    const card = await api(members.main).decide.card({ applicationId: id });
    await api(members.main).decide.act({ applicationId: id, round: 1, decision: "approved", revision: (card as { revision: string }).revision });
    expect(await read(members.main)).toContain("Colleague opinion");
    expect(await read(applicant)).toBe("[]");
  });

  it("takes safety events only for submitted studies", async () => {
    const draft = await (await import("./db")).createApplication({ applicantId: applicant.id, status: "draft" });
    f.appIds.push(draft);
    const event = { occurredAt: new Date(), severity: "mild" as const, relatedToStudy: "unknown" as const, description: "Synthetic event description for a test." };
    await expect(api(applicant).adverseEvents.report({ applicationId: draft, ...event })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const id = await f.submitted(applicant);
    await expect(api(applicant).adverseEvents.report({ applicationId: id, ...event })).resolves.toMatchObject({ escalated: false });
  });
});
