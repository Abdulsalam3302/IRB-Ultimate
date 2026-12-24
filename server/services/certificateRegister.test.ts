import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../_core/context";
import { getDb } from "../db";
import { certificateRegisterRouter } from "./certificateRegister";

vi.mock("../_core/env", async importOriginal => {
  const actual = await importOriginal<typeof import("../_core/env")>();
  return { ENV: { ...actual.ENV, ownerOpenId: "synthetic-owner" } };
});
vi.mock("../db", async importOriginal => ({
  ...(await importOriginal<typeof import("../db")>()),
  getDb: vi.fn(),
}));

const db = {
  select: vi.fn().mockReturnThis(),
  from: vi.fn().mockReturnThis(),
  where: vi.fn().mockReturnThis(),
  orderBy: vi.fn().mockReturnThis(),
  limit: vi.fn(),
};
const caller = (user: unknown = { openId: "synthetic-owner", role: "admin" }) =>
  certificateRegisterRouter.createCaller({ user } as TrpcContext);
const approvedAt = new Date("2026-06-01T00:00:00Z");
const row = {
  id: 101,
  copySaved: 1,
  irbNumber: "IRB-TEST-100",
  status: "approved",
  approvedAt,
  retractedAt: null,
  applicantId: 1,
  humanDecisionByUserId: 2,
  privatePath: "secret",
};
const condition = () =>
  new MySqlDialect().sqlToQuery(db.where.mock.calls[0][0]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockResolvedValue(
    db as unknown as Awaited<ReturnType<typeof getDb>>
  );
  db.limit.mockResolvedValue([row]);
});

describe("owner certificate register", () => {
  it.each([
    null,
    { openId: "other", role: "admin" },
    { openId: "synthetic-owner", role: "user" },
  ])("denies non-owner callers before accessing records", async user => {
    await expect(caller(user).list({})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(getDb).not.toHaveBeenCalled();
  });
  it("requires recorded decisions and searches exact normalized numbers", async () => {
    const data = await caller().list({ number: " irb-test-100 " });
    expect(data).toEqual({
      entries: [
        {
          id: 101,
          copySaved: true,
          number: "IRB-TEST-100",
          status: "approved",
          approvedAt,
          retractedAt: null,
        },
      ],
      next: null,
    });
    const { sql, params } = condition();
    expect(sql).toMatch(/humanDecisionAt.*IS NOT NULL/);
    expect(sql).toMatch(/humanDecisionByUserId.*<>.*applicantId/);
    expect(sql).toMatch(/retractedByUserId/);
    expect(sql).toMatch(/irbNumber` = \?/);
    expect(params).toContain("IRB-TEST-100");
    expect(Object.keys(db.select.mock.calls[0][0]).sort()).toEqual([
      "approvedAt",
      "copySaved",
      "id",
      "irbNumber",
      "retractedAt",
      "status",
    ]);
  });
  it("uses approval time and id for stable pagination including retracted records", async () => {
    const retractedAt = new Date("2026-09-01");
    db.limit.mockResolvedValue(
      Array.from({ length: 21 }, (_, i) => ({
        ...row,
        id: 100 - i,
        irbNumber: "IRB-TEST-" + i,
        status: "retracted",
        retractedAt,
      }))
    );
    const data = await caller().list({ before: { approvedAt, id: 101 } });
    expect(condition().params).toContain(101);
    expect(db.limit).toHaveBeenCalledWith(21);
    expect(data.entries).toHaveLength(20);
    expect(data.entries[0]).toMatchObject({ status: "retracted", retractedAt });
    expect(data.next).toEqual({ approvedAt, id: 81 });
  });
  it("rejects wildcard and application ID searches and invalid cursors", async () => {
    for (const input of [
      { number: "IRB-TEST-%" },
      { number: "#60001" },
      { before: { approvedAt, id: 0 } },
    ]) {
      await expect(caller().list(input)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    }
    expect(getDb).not.toHaveBeenCalled();
  });
  it("does not turn an unavailable database into a false empty result", async () => {
    vi.mocked(getDb).mockResolvedValueOnce(null);
    await expect(caller().list({})).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
  });
});
