import express from "express";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  privateRead: vi.fn(),
  binding: vi.fn(), createContext: vi.fn(), file: vi.fn(), application: vi.fn(), committee: vi.fn(), independent: vi.fn(async () => true), reviews: vi.fn(), storageGet: vi.fn(),
}));
vi.mock("./_core/env", async importOriginal => {
  const original = await importOriginal<typeof import("./_core/env")>();
  return { ...original, ENV: { ...original.ENV, isProduction: true, ownerOpenId: "synthetic:12" } };
});
vi.mock("./_core/context", () => ({ createContext: mocks.createContext }));
vi.mock("./storage", () => ({ assertDownloadBinding: mocks.binding, readPrivateVpsUpload: mocks.privateRead, storageGet: mocks.storageGet, storagePut: vi.fn() }));
vi.mock("./db", () => ({
  getFileUploadById: mocks.file, getApplicationById: mocks.application,
  seatForApplication: mocks.committee, isIndependent: mocks.independent, getReviewsByApplication: mocks.reviews,
  getUserById: vi.fn(async () => ({ name: "Synthetic researcher" })), getAuthorsByApplication: vi.fn(async () => []),
  getDb: vi.fn(async () => null),
}));
// Keep the real appRouter and application viewer authorization in this test.
import { registerIrbAgentRoutes } from "./agent/irbApiRoutes";

let server: Server, base: string;
function login(id: number, role = "user", authLevel = "aal1") {
  mocks.createContext.mockImplementation(async ({ req, res }) => ({ req, res, user: { id, role, authLevel, openId: `synthetic:${id}` } }));
}
async function download() { return fetch(`${base}/api/irb/files/123`, { redirect: "manual" }); }
beforeAll(async () => {
  const app = express(); registerIrbAgentRoutes(app);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("STAFF_MFA_REQUIRED", "true");
  login(7);
  mocks.file.mockResolvedValue({ id: 123, userId: 8, applicationId: 42, fileKey: "8/synthetic-staff-document.pdf" });
  mocks.application.mockResolvedValue({ id: 42, applicantId: 7, status: "under_review", submittedAt: new Date() });
  mocks.committee.mockResolvedValue(null); mocks.reviews.mockResolvedValue([]);
  mocks.storageGet.mockResolvedValue({ key: "8/synthetic-staff-document.pdf", url: "https://storage.example.invalid/synthetic-signed-download" });
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });

describe("private downloads follow application ownership and staff authority", () => {
  it("authorizes a private volume download before returning bytes without any redirect", async () => {
    const row = { userId: 8, applicationId: 42, fileName: "synthetic.pdf", storageProvider: "vps-private" };
    mocks.file.mockResolvedValue(row);
    mocks.privateRead.mockResolvedValue(Buffer.from("Synthetic"));
    login(11, "user", "aal2");
    expect((await download()).status).toBe(403);
    expect(mocks.privateRead).not.toHaveBeenCalled();
    login(7);
    const response = await download();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Synthetic");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="synthetic.pdf"');
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("location")).toBeNull();
    expect(mocks.privateRead).toHaveBeenCalledExactlyOnceWith(row);
    expect(mocks.storageGet).not.toHaveBeenCalled();
    mocks.privateRead.mockRejectedValueOnce(new Error("sensitive storage diagnostics"));
    const unavailable = await download();
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("sensitive storage diagnostics");
  });
  it("does not sign a mismatched storage binding or disclose its location", async () => {
    mocks.binding.mockImplementationOnce(() => { throw new Error("private location"); });
    const response = await download();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private location");
    expect(response.headers.get("location")).toBeNull();
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
  it("allows the aal1 applicant to download a staff-uploaded document on their own application", async () => {
    const response = await download();
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.storageGet).toHaveBeenCalledWith("8/synthetic-staff-document.pdf", 300);
    expect(mocks.committee).not.toHaveBeenCalled();
  });
  it("allows an uploader to retrieve their own unattached document", async () => {
    mocks.file.mockResolvedValue({ userId: 7, applicationId: null, fileKey: "7/synthetic.pdf" });
    expect((await download()).status).toBe(302);
    expect(mocks.application).not.toHaveBeenCalled();
  });
  it.each(["aal1", "aal2"])("requires MFA for an administrator reading another applicant's document (%s)", async aal => {
    login(9, "admin", aal);
    expect((await download()).status).toBe(aal === "aal2" ? 302 : 403);
    expect(mocks.storageGet).toHaveBeenCalledTimes(aal === "aal2" ? 1 : 0);
  });
  it.each([42, null])("allows the appointed admin owner at aal1 to retrieve a private document with application binding %s", async applicationId => {
    login(12, "admin", "aal1");
    mocks.file.mockResolvedValue({ id: 123, userId: 8, applicationId, fileKey: "8/synthetic-staff-document.pdf" });
    const response = await download();
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.storageGet).toHaveBeenCalledOnce();
  });
  it("does not give a demoted owner subject access to another applicant's document", async () => {
    login(12, "user", "aal1");
    expect((await download()).status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
  it.each(["aal1", "aal2"])("requires MFA as well as current assignment for a reviewer (%s)", async aal => {
    login(10, "reviewer", aal);
    mocks.committee.mockResolvedValue({ id: 50, isActive: true, appointedAt: new Date(), qualificationReference: "Synthetic appointment evidence" });
    mocks.reviews.mockResolvedValue([{ committeeMemberId: 50, status: "pending", expiresAt: new Date(Date.now() + 60_000) }]);
    expect((await download()).status).toBe(aal === "aal2" ? 302 : 403);
    expect(mocks.storageGet).toHaveBeenCalledTimes(aal === "aal2" ? 1 : 0);
  });
  // Any member of the committee may decide an open study, so any may read its files.
  it.each(["unassigned", "expired"])("lets a verified reviewer with %s work read the files of an open study only", async condition => {
    mocks.committee.mockResolvedValue({ id: 50, isActive: true, appointedAt: new Date(), qualificationReference: "Synthetic appointment evidence" });
    mocks.reviews.mockResolvedValue(condition === "unassigned" ? [] : [{ committeeMemberId: 50, status: "expired", expiresAt: new Date(Date.now() - 60_000) }]);
    login(10, "reviewer", "aal1");
    expect((await download()).status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
    login(10, "reviewer", "aal2");
    expect((await download()).status).toBe(302);
    mocks.storageGet.mockClear();
    // No seat in this committee.
    mocks.committee.mockResolvedValue(null);
    expect((await download()).status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
  it("denies an assigned aal2 reviewer who is listed on the study", async () => {
    login(10, "reviewer", "aal2");
    mocks.committee.mockResolvedValue({ id: 50, isActive: true, appointedAt: new Date(), qualificationReference: "Synthetic appointment evidence" });
    mocks.reviews.mockResolvedValue([{ committeeMemberId: 50, status: "pending", expiresAt: new Date(Date.now() + 60_000) }]);
    mocks.independent.mockResolvedValueOnce(false);
    expect((await download()).status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
  it.each(["rejected", "resubmission_required", "draft"])("ends assignment access to %s even with a future expiry", async status => {
    login(10, "user", "aal2");
    mocks.application.mockResolvedValue({ id: 42, applicantId: 7, status, submittedAt: new Date() });
    mocks.committee.mockResolvedValue({ id: 50, isActive: true, appointedAt: new Date(), qualificationReference: "Synthetic appointment evidence" });
    mocks.reviews.mockResolvedValue([{ committeeMemberId: 50, status: "rejected", expiresAt: new Date(Date.now() + 60_000) }]);
    expect((await download()).status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
  it("denies an unassigned third party even with aal2", async () => {
    login(11, "user", "aal2");
    expect((await download()).status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
  it.each(["aal1", "aal2"])("requires administrator MFA for somebody else's unattached upload (%s)", async aal => {
    login(9, "admin", aal);
    mocks.file.mockResolvedValue({ userId: 8, applicationId: null, fileKey: "8/synthetic.pdf" });
    expect((await download()).status).toBe(aal === "aal2" ? 302 : 403);
    expect(mocks.storageGet).toHaveBeenCalledTimes(aal === "aal2" ? 1 : 0);
  });
  it("denies anonymous downloads before looking up storage metadata", async () => {
    mocks.createContext.mockResolvedValue({ user: null });
    expect((await download()).status).toBe(401);
    expect(mocks.file).not.toHaveBeenCalled();
    expect(mocks.storageGet).not.toHaveBeenCalled();
  });
});
