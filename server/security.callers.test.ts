import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
vi.mock("./db", () => ({ getDb: async () => null }));
import { registerSecurity, type Caller } from "./_core/security";

const known: Record<string, Caller> = {
  staff: { kind: "staff", id: 1 }, colleague: { kind: "staff", id: 2 }, applicant: { kind: "user", id: 3 }, other: { kind: "user", id: 4 },
};
let server: Server, base: string, handled: number;

beforeEach(async () => {
  // A fixed clock keeps one test inside one counting window.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + Math.floor(Math.random() * 1e9) * 60_000 });
  vi.stubEnv("TRUST_PROXY_HOPS", "1");
  handled = 0;
  const app = express();
  registerSecurity(app, { classify: async req => {
    const session = /app_session_id=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    if (session === "database-down") throw new Error("Synthetic outage");
    return known[session ?? ""] ?? { kind: "anonymous" };
  } });
  app.use((_req, res) => { handled++; res.json({ ok: true }); });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => {
  vi.useRealTimers(); vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
});
async function call(path: string, options: { ip?: string; session?: string } = {}) {
  const res = await fetch(base + path, { method: "POST", headers: {
    "x-forwarded-for": options.ip ?? "198.51.100.1",
    ...(options.session ? { cookie: `app_session_id=${options.session}` } : {}) } });
  await res.arrayBuffer();
  return res.status;
}
const flood = async (path: string, requests: number, options: (n: number) => { ip?: string; session?: string }) => {
  const statuses: number[] = [];
  for (let n = 0; n < requests; n += 25)
    statuses.push(...await Promise.all(Array.from({ length: Math.min(25, requests - n) }, (_, i) => call(path, options(n + i)))));
  return statuses;
};

describe("separate allowances for anonymous, applicant and staff traffic", () => {
  it("an anonymous flood from many networks never refuses a submission or a decision", async () => {
    const statuses = await flood("/api/trpc/support.create", 400, n => ({ ip: `203.0.113.${n % 20}` }));
    expect(statuses.filter(s => s === 200)).toHaveLength(300); // the anonymous ceiling still protects the database
    expect(await call("/api/trpc/support.create", { ip: "192.0.2.9" })).toBe(429);
    for (const path of ["application.submit", "decide.act", "admin.finalDecision", "institution.register", "admin.stats"]) {
      expect(await call(`/api/trpc/${path}`, { session: "applicant", ip: "203.0.113.1" })).toBe(200);
      expect(await call(`/api/trpc/${path}`, { session: "staff", ip: "203.0.113.1" })).toBe(200);
    }
  });
  it("counts an unknown cookie, or one that cannot be checked, as anonymous", async () => {
    await flood("/api/trpc/support.create", 30, () => ({ session: "forged" }));
    expect(await call("/api/trpc/support.create")).toBe(429);
    expect(await call("/api/trpc/support.create", { session: "database-down" })).toBe(429);
    expect(await call("/api/trpc/support.create", { session: "applicant" })).toBe(200);
  });
  it("counts signed-in people by account, so colleagues behind one address do not block each other", async () => {
    const statuses = await flood("/api/trpc/decide.act", 121, () => ({ session: "staff" }));
    expect(statuses.filter(s => s === 429)).toHaveLength(1);
    expect(await call("/api/trpc/decide.act", { session: "staff", ip: "192.0.2.77" })).toBe(429);
    expect(await call("/api/trpc/decide.act", { session: "colleague" })).toBe(200);
  });
  it("charges every procedure of a batch", async () => {
    const batch = `/api/trpc/${Array(10).fill("support%2Ecreate").join(",")}`;
    expect([await call(batch), await call(batch), await call(batch), await call(batch)]).toEqual([200, 200, 200, 429]);
  });
  it("rejects malformed tRPC paths before any handler runs", async () => {
    for (const path of ["support%252Ecreate", "%E0%A4%A", "a%2Fsupport.create"]) expect(await call(`/api/trpc/${path}`)).toBe(400);
    expect(handled).toBe(0);
  });
  it("treats every address of an IPv6 /64 as one caller", async () => {
    const statuses = await flood("/api/trpc/support.create", 31, n => ({ ip: `2001:db8:7:7::${(n + 1).toString(16)}` }));
    expect(statuses.filter(s => s === 429)).toHaveLength(1);
  });
  it("keeps sign-in open during a flood of recovery requests and page views", async () => {
    await flood("/api/auth/forgot-password", 130, n => ({ ip: `203.0.113.${n}` }));
    expect(await call("/api/auth/forgot-password", { ip: "192.0.2.1" })).toBe(429);
    expect(await call("/api/auth/login", { ip: "192.0.2.1" })).toBe(200);
  });
  it("is wired to the verified session in the running server", () => {
    const source = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
    expect(source).toContain("registerSecurity(app, { classify: classifyCaller");
    expect(source).toContain("maxBatchSize: MAX_TRPC_BATCH");
    expect(source.indexOf('app.use("/api", renewStaffSession)')).toBeGreaterThan(source.indexOf("registerSecurity(app"));
  });
});
