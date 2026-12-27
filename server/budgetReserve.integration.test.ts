import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import * as database from "./db";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const isolated = url && ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname.endsWith("_test");

describe.skipIf(!isolated)("screening keeps its share of the daily AI budget", () => {
  let budget: typeof import("./_core/budget");
  const reset = async () => (await database.getDb())!.execute(sql`DELETE FROM llm_usage_daily`);
  beforeAll(async () => {
    // The live limits.
    vi.stubEnv("LLM_USER_DAILY_LIMIT", "10"); vi.stubEnv("LLM_GLOBAL_DAILY_LIMIT", "60"); vi.stubEnv("LLM_SCREENING_RESERVE", "5");
    vi.resetModules();
    budget = await import("./_core/budget");
  });
  beforeEach(reset);
  afterAll(async () => { await reset(); vi.unstubAllEnvs(); await database.closeDatabase(); });

  it("stops drafting at half, then still screens six submissions", async () => {
    let drafted = 0;
    for (let user = 1; user <= 10; user++)
      for (let call = 0; call < 10; call++) if ((await budget.reserveLlmCall(user)).ok) drafted++;
    expect(drafted).toBe(30);
    expect(await budget.reserveLlmCall(99)).toMatchObject({ ok: false, reason: "global" });
    // A refused call costs the applicant nothing.
    expect(await budget.inspectLlmBudget(99)).toMatchObject({ userUsed: 0, globalUsed: 30, globalLimit: 30 });
    for (let submission = 0; submission < 6; submission++)
      for (let call = 0; call < 5; call++) expect((await budget.reserveLlmCall(100 + submission, "screening")).ok).toBe(true);
    expect(await budget.reserveLlmCall(200, "screening")).toMatchObject({ ok: false, reason: "global" });
  });
  it("does not charge screening to the applicant's own allowance, and caps one applicant", async () => {
    for (let call = 0; call < 10; call++) await budget.reserveLlmCall(1);
    expect(await budget.reserveLlmCall(1)).toMatchObject({ ok: false, reason: "user" });
    for (let call = 0; call < 15; call++) expect((await budget.reserveLlmCall(1, "screening")).ok).toBe(true);
    expect(await budget.reserveLlmCall(1, "screening")).toMatchObject({ ok: false, reason: "user" });
    expect((await budget.reserveLlmCall(2, "screening")).ok).toBe(true);
    expect((await budget.inspectLlmBudget(1)).userUsed).toBe(10);
  });
  it("never oversells a slot under concurrent requests", async () => {
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => budget.reserveLlmCall(1000 + i)));
    expect(results.filter(result => result.ok)).toHaveLength(30);
  });
});
