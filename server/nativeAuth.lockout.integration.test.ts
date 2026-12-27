import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { inArray, sql } from "drizzle-orm";
import express from "express";
import { users } from "../drizzle/schema";
import { createLocalUser, getDb } from "./db";
import { registerNativeAuthRoutes } from "./_core/nativeAuth";
import * as passwords from "./_core/passwords";
import { CapacityError } from "./_core/concurrency";

describe.skipIf(!process.env.DATABASE_URL)("wrong passwords never lock the real person out", () => {
  const password = "Synthetic-right-password";
  const ids: number[] = [];
  let server: Server, url: string, email: string, hash: string;
  let database: NonNullable<Awaited<ReturnType<typeof getDb>>>;

  beforeAll(async () => {
    database = (await getDb())!;
    await database.execute(sql`DELETE FROM request_limits`);
    hash = await passwords.hashPassword(password);
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    registerNativeAuthRoutes(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/login`;
  });
  beforeEach(async () => {
    vi.restoreAllMocks();
    email = `${randomUUID()}@example.test`;
    ids.push((await createLocalUser({ openId: `local:${randomUUID()}`, name: "Office account", email, passwordHash: hash }))!.id);
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (ids.length) await database.delete(users).where(inArray(users.id, ids));
    await database.execute(sql`DELETE FROM request_limits`);
  });
  async function login(ip: string, attempt = password, address = email) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
      body: JSON.stringify({ email: address, password: attempt }) });
    return { status: res.status, body: await res.json(), retry: res.headers.get("retry-after") };
  }
  // The guesses themselves are what is under test, not the cost of hashing them.
  const quickHashing = () => vi.spyOn(passwords, "verifyPassword").mockImplementation(async (value, stored) => value === password && stored === hash);

  it("blocks only the network that keeps guessing", async () => {
    for (let i = 0; i < 8; i++) expect((await login("203.0.113.5", "wrong-guess")).status).toBe(401);
    const blocked = await login("203.0.113.5", "wrong-guess");
    expect(blocked).toMatchObject({ status: 429, body: { code: "RATE_LIMITED", retryAfter: expect.any(Number) } });
    expect(Number(blocked.retry)).toBeGreaterThan(0);
    expect((await login("198.51.100.8")).status).toBe(200);
  });
  it("does not count correct sign-ins, so a shared office account can sign in all day", async () => {
    quickHashing();
    for (let i = 0; i < 20; i++) expect((await login("198.51.100.9")).status).toBe(200);
  });
  it("a correct password clears earlier mistakes from the same place", async () => {
    quickHashing();
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 6; i++) await login("198.51.100.10", "typing-mistake");
      expect((await login("198.51.100.10")).status).toBe(200);
    }
  });
  it("slows guessing from many networks without closing the account", async () => {
    quickHashing();
    for (let i = 0; i < 48; i++) await login(`203.0.113.${10 + Math.floor(i / 8)}`, "wrong-guess");
    const late = [];
    for (let i = 0; i < 5; i++) late.push((await login("203.0.113.200", "wrong-guess")).status);
    expect(late).toEqual([401, 401, 401, 429, 429]);
    expect((await login("198.51.100.11")).status).toBe(200);
  });
  it("parallel guesses cannot slip past the limit", async () => {
    quickHashing();
    const statuses = (await Promise.all(Array.from({ length: 24 }, () => login("203.0.113.6", "wrong-guess")))).map(r => r.status);
    expect(statuses.filter(s => s === 401)).toHaveLength(8);
  });
  it("answers an unknown email exactly like a known one", async () => {
    quickHashing();
    const unknown = `${randomUUID()}@example.test`;
    const seen = async (address: string) => {
      const answers = [];
      for (let i = 0; i < 9; i++) { const { status, body } = await login("203.0.113.7", "wrong-guess", address); answers.push([status, body.code]); }
      return answers;
    };
    expect(await seen(unknown)).toEqual(await seen(email));
  });
  it("a busy server is not a wrong password", async () => {
    vi.spyOn(passwords, "verifyPassword").mockRejectedValue(new CapacityError());
    for (let i = 0; i < 10; i++) expect((await login("198.51.100.12")).status).toBe(500);
    quickHashing();
    expect((await login("198.51.100.12")).status).toBe(200);
  });
});
