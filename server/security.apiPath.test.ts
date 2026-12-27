import { describe, expect, it } from "vitest";
import { clientIpKey, isAllowedCorsOrigin, isUploadRequestPath, normalizeApiPath, rateScope, requestCost, trpcProcedures } from "./_core/security";

describe("API path normalization for policy checks", () => {
  it("normalizes the case-insensitive API prefix but keeps tRPC procedure names", () => {
    expect(normalizeApiPath("/API/auth/login")).toBe("/api/auth/login");
    expect(normalizeApiPath("/Api/Trpc/application.uploadFile")).toBe("/api/trpc/application.uploadFile");
    expect(normalizeApiPath("/api")).toBe("/api");
    expect(normalizeApiPath("/apiary")).toBe("/apiary");
    expect(normalizeApiPath("/resources")).toBe("/resources");
  });
  it("applies the same rate scope regardless of prefix case", () => {
    expect(rateScope(normalizeApiPath("/API/auth/login"))).toBe(rateScope("/api/auth/login"));
    expect(rateScope(normalizeApiPath("/API/AUTH/Staff-TOTP"))).toBe("auth");
    expect(rateScope(normalizeApiPath("/API/TRPC/application.uploadFile"))).toBe(rateScope("/api/trpc/application.uploadFile"));
  });
  it("keeps admission, parser selection and rate scope aligned with tRPC batch and nested paths", () => {
    for (const path of [
      "/api/trpc/application.uploadFile",
      "/api/trpc/application.uploadChunk",
      "/API/TRPC/nested/auth.me,application.uploadChunk",
      "/API/TRPC/application.uploadFile",
      "/api/trpc/nested/application.uploadFile",
      "/api/trpc/auth.me,application.uploadFile",
      "/api/trpc/nested/application.uploadFile,auth.me",
    ]) {
      expect(isUploadRequestPath(path)).toBe(true);
      expect(rateScope(normalizeApiPath(path))).toBe("strict");
    }
    for (const path of [
      "/api/trpc/application.uploadFile/unknownProcedure",
      "/api/trpc/application.uploadFileExtra",
      "/api/trpc/application.uploadChunkExtra",
      "/api/trpc/Application.uploadFile",
      "/other/application.uploadFile",
    ]) expect(isUploadRequestPath(path)).toBe(false);
    expect(rateScope("/api/trpc/nested/application.runStage2Review")).toBe("strict");
  });
});

describe("tRPC paths are read exactly as the adapter reads them", () => {
  it("applies the strict policy to encoded procedure names and separators", () => {
    for (const path of ["support%2Ecreate", "support%2ecreate", "%73upport.create", "auth.me%2Csupport.create", "auth.me,support%2Ecreate"])
      expect(rateScope(`/api/trpc/${path}`)).toBe("strict");
    expect(isUploadRequestPath("/api/trpc/application%2EuploadFile")).toBe(true);
    expect(isUploadRequestPath("/API/TRPC/auth.me%2Capplication%2EuploadChunk")).toBe(true);
    expect(rateScope("/api/trpc/decide.act")).toBe("strict");
  });
  it("refuses broken, repeated and disguised encodings and oversized batches", () => {
    for (const path of ["support%2", "%E0%A4%A", "support%252Ecreate", "support%25252Ecreate", "a%2Fsupport.create", "support.create%00", "a,,b", "%20support.create", Array(11).fill("auth.me").join(",")])
      expect(trpcProcedures(`/api/trpc/${path}`)).toBeNull();
    expect(trpcProcedures("/api/trpc/nested/auth.me,support%2Ecreate")).toEqual(["auth.me", "support.create"]);
  });
  it("charges a batch for every procedure in it", () => {
    expect(requestCost("/api/trpc/support.create")).toEqual({ strict: 1, general: 0 });
    expect(requestCost("/api/trpc/support.create,support%2Ecreate,auth.me")).toEqual({ strict: 2, general: 1 });
    expect(requestCost("/api/trpc/auth.me,auth.me")).toEqual({ strict: 0, general: 2 });
    expect(requestCost("/api/export/42")).toEqual({ strict: 1, general: 0 });
  });
});

describe("network keys", () => {
  const key = (ip: string) => clientIpKey({ ip, socket: {} } as never);
  it("counts one IPv6 /64 as one network", () => {
    expect(key("2001:db8:1:2:3:4:5:6")).toBe(key("2001:0db8:0001:0002:ffff::1"));
    expect(key("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(key("2001:db8:1:3::1")).not.toBe(key("2001:db8:1:2::1"));
    expect(key("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(key("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });
  it("keeps IPv4 addresses whole, however they are written", () => {
    for (const ip of ["203.0.113.7", "::ffff:203.0.113.7", "::ffff:cb00:7107", "0:0:0:0:0:ffff:cb00:7107"]) expect(key(ip)).toBe("203.0.113.7");
    expect(key("203.0.113.8")).not.toBe(key("203.0.113.7"));
  });
});

describe("credentialed CORS allowlist", () => {
  const allowlist = ["https://irb-sa.org", "https://*.irb-sa.org"];
  it("accepts exact and single-label wildcard origins", () => {
    expect(isAllowedCorsOrigin("https://irb-sa.org", allowlist)).toBe(true);
    expect(isAllowedCorsOrigin("https://www.irb-sa.org", allowlist)).toBe(true);
  });
  it("rejects null, missing, non-http, path-bearing and unlisted origins", () => {
    for (const origin of [undefined, "", "null", "file://", "chrome-extension://abc", "https://irb-sa.org/x", "https://evil.example", "https://a.b.irb-sa.org", "https://irb-sa.org.evil.example"]) {
      expect(isAllowedCorsOrigin(origin, allowlist)).toBe(false);
    }
  });
});
