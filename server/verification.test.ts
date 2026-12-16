import { afterEach, describe, expect, it, vi } from "vitest";
import { checkedCertificatePath, verificationNumber } from "@shared/verification";
import * as db from "./db";
import { appRouter } from "./routers";
import { ENV } from "./_core/env";
import type { TrpcContext } from "./_core/context";
import type { Application } from "../drizzle/schema";

const { verify } = appRouter.createCaller({ user: null } as TrpcContext);
const irbNumber = "IRB-TEST-2026-001";
const path = `/api/export/public-certificate/${irbNumber}`;
const decision = {
  id: 7, applicantId: 10, status: "approved", irbNumber, humanDecisionByUserId: 99,
  principalInvestigator: "Private PI", researchTitle: "Private title", piInstitution: "Private institution",
  researchType: "clinical_trial", irbCategory: "full_board",
  humanDecisionAt: new Date("2026-01-01"), approvedAt: new Date("2026-01-01"),
} as Application;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("public certificate lookup and download", () => {
  it("uses the same record and public path before and after a withdrawal", async () => {
    const lookup = vi.spyOn(db, "getApplicationByIrbNumber").mockResolvedValue(decision);
    const input = { irbNumber: `  ${irbNumber.toLowerCase()}  ` };
    expect(verificationNumber(input.irbNumber)).toBe(irbNumber);
    await expect(verify.verifyIrb(input)).resolves.toEqual({
      found: true, irbNumber, retracted: false, approvedAt: decision.approvedAt, hasCertificate: true,
    });
    expect(lookup).toHaveBeenCalledWith(irbNumber);
    const approval = await verify.certificateDownload({ ...input, kind: "certificate" });
    expect(checkedCertificatePath(irbNumber, approval.url)).toBe(path);
    lookup.mockResolvedValue({
      ...decision, status: "retracted", retractionReason: "Confidential reason", retractedAt: new Date("2026-01-02"), retractedByUserId: 95,
    });
    await expect(verify.verifyIrb(input)).resolves.toEqual({
      found: true, irbNumber, retracted: true, approvedAt: decision.approvedAt,
      retractedAt: new Date("2026-01-02"), hasRetractionCertificate: true,
    });
    await expect(verify.certificateDownload({ ...input, kind: "certificate" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    const withdrawal = await verify.certificateDownload({ ...input, kind: "retraction" });
    expect(checkedCertificatePath(irbNumber, withdrawal.url)).toBe(path);
  });

  it.each(["12345", "A".repeat(65), "IRB-01/2", "IRB-01?2", "IRB-01%2F", "IRB-ſ123"])(
    "rejects malformed numbers in the browser and both API methods (%s)", async raw => {
      const lookup = vi.spyOn(db, "getApplicationByIrbNumber").mockResolvedValue(undefined);
      expect(verificationNumber(raw)).toBeNull();
      await expect(verify.verifyIrb({ irbNumber: raw })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(verify.certificateDownload({ irbNumber: raw })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(lookup).not.toHaveBeenCalled();
    }
  );

  it.each([
    "/api/export/certificate/7", path + "0", path + "?a=1", path + "#comment",
    "//example.invalid" + path, "https://example.invalid" + path,
  ])("refuses private, unrelated or redirected downloads (%s)", url => {
    expect(() => checkedCertificatePath(irbNumber, url)).toThrow();
  });

  it("distinguishes missing production configuration from an unknown record", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const production = ENV.isProduction;
    try {
      ENV.isProduction = true;
      await expect(verify.verifyIrb({ irbNumber })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      await expect(verify.certificateDownload({ irbNumber })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    } finally {
      ENV.isProduction = production;
    }
  });
});
