import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-s3", async importOriginal => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-s3")>()),
  S3Client: class {
    send = send;
  },
}));
import { s3Delete, s3GetUrl, s3Put, verifyS3PrivateBucket } from "../storage.s3";
import { createUploadReadiness } from "../_core/uploadReadiness";
import type { Request, Response } from "express";
vi.mock("./remoteScanner", () => ({ remoteScannerStatus: () => ({ connected: 1, available: 1, active: 0 }) }));

const flags = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true };
const block = { PublicAccessBlockConfiguration: flags };
const policy = { PolicyStatus: { IsPublic: false } };
const unversioned = { $metadata: { httpStatusCode: 200 } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AWS_ENDPOINT_URL", "");
  vi.stubEnv("AWS_ENDPOINT_URL_S3", "");
  vi.stubEnv("S3_BUCKET", "synthetic-private");
  vi.stubEnv("AWS_REGION", "eu-central-1");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "synthetic-unused");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "synthetic-unused");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("bounded S3 lifecycle", () => {
  it("supplies an absolute 30-second write deadline and refuses overwrites", async () => {
    const deadline = vi.spyOn(AbortSignal, "timeout");
    send.mockResolvedValueOnce(block).mockResolvedValueOnce(policy).mockResolvedValueOnce(unversioned)
      .mockRejectedValueOnce(new Error("Synthetic aborted write"));
    await expect(
      s3Put("42/synthetic.txt", "Synthetic only", "text/plain")
    ).rejects.toThrow("Synthetic aborted write");
    expect(send.mock.calls[3][0].input).toMatchObject({
      Bucket: "synthetic-private",
      Key: "42/synthetic.txt",
      IfNoneMatch: "*",
    });
    expect(send.mock.calls[3][1].abortSignal).toBeInstanceOf(AbortSignal);
    expect(deadline).toHaveBeenCalledWith(30_000);
    deadline.mockRestore();
  });
  it.each(["Enabled", "Suspended"])(
    "blocks versioned bucket %s rather than report delete-marker erasure",
    async Status => {
      send.mockResolvedValueOnce({ Status });
      await expect(s3Delete("42/synthetic.txt")).rejects.toMatchObject({
        code: "unsupported_provider",
      });
      expect(send).toHaveBeenCalledOnce();
    }
  );
  it("confirms exact unversioned deletion only after HEAD reports absent", async () => {
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } });
    await s3Delete("42/synthetic.txt");
    expect(send.mock.calls.map(call => call[0].constructor.name)).toEqual([
      "GetBucketVersioningCommand",
      "DeleteObjectCommand",
      "HeadObjectCommand",
    ]);
    expect(send.mock.calls[1][0].input).toEqual({
      Bucket: "synthetic-private",
      Key: "42/synthetic.txt",
    });
    expect(new Set(send.mock.calls.map(call => call[1].abortSignal)).size).toBe(
      1
    );
  });
  it("does not turn a permissions failure or still-visible object into confirmed erasure", async () => {
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ $metadata: { httpStatusCode: 403 } });
    await expect(s3Delete("42/synthetic.txt")).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    });
    send.mockResolvedValue({});
    await expect(s3Delete("42/synthetic.txt")).rejects.toThrow(
      "cannot be verified"
    );
  });
});

describe("S3 privacy and upload readiness", () => {
  it("reads only policy metadata for the bound bucket on readiness", async () => {
    vi.stubEnv("UPLOAD_SCAN_REQUIRED", "true");
    vi.stubEnv("UPLOAD_SCANNER_MODE", "remote");
    vi.stubEnv("SCANNER_WORKER_TOKENS", "configured");
    const probe = createUploadReadiness();
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn() };
    send.mockResolvedValueOnce(block).mockResolvedValueOnce(policy).mockResolvedValueOnce(unversioned);
    await probe({} as Request, res as unknown as Response, vi.fn());
    expect(res.json).toHaveBeenCalledWith({ ready: true });
    expect(send.mock.calls.map(([command]) => command.constructor.name)).toEqual([
      "GetPublicAccessBlockCommand", "GetBucketPolicyStatusCommand", "GetBucketVersioningCommand",
    ]);
    for (const [command] of send.mock.calls) expect(command.input).toEqual({ Bucket: "synthetic-private" });
    vi.stubEnv("S3_BUCKET", "another-private-bucket");
    send.mockRejectedValue(new Error("Synthetic permission failure"));
    await probe({} as Request, res as unknown as Response, vi.fn());
    expect(res.json).toHaveBeenLastCalledWith({ ready: false });
    expect(res.status).toHaveBeenLastCalledWith(503);
  });
  it.each(Object.keys(flags))("rejects a bucket with %s off even before signing", async key => {
    send.mockResolvedValueOnce({ PublicAccessBlockConfiguration: { ...flags, [key]: false } }).mockResolvedValueOnce(policy);
    await expect(s3GetUrl("42/synthetic.txt")).rejects.toThrow("Private storage check failed");
    expect(send).toHaveBeenCalledTimes(2);
  });
  it.each([
    [block, { PolicyStatus: { IsPublic: true } }, unversioned],
    [block, {}, unversioned],
    [{}, policy, unversioned],
    [block, policy, {}],
    [block, policy, { ...unversioned, Status: "Enabled" }],
    [block, policy, { ...unversioned, Status: "Suspended" }],
  ])("never issues a write on malformed, public or versioned metadata", async (access, status, versions) => {
    send.mockResolvedValueOnce(access).mockResolvedValueOnce(status).mockResolvedValueOnce(versions);
    await expect(s3Put("42/synthetic.txt", "Synthetic only", "text/plain")).rejects.toThrow("Private storage check failed");
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("accepts explicit policy absence only with complete access blocks", async () => {
    send.mockResolvedValueOnce(block).mockRejectedValueOnce({ name: "NoSuchBucketPolicy", $metadata: { httpStatusCode: 404 } })
      .mockResolvedValueOnce(unversioned);
    await expect(verifyS3PrivateBucket()).resolves.toBeUndefined();
    send.mockResolvedValueOnce(block).mockRejectedValueOnce({ name: "AccessDenied", $metadata: { httpStatusCode: 403 } })
      .mockResolvedValueOnce(unversioned);
    await expect(verifyS3PrivateBucket()).rejects.toThrow("Private storage check failed");
  });
  it("aborts an unresponsive policy check and rejects an alternate origin", async () => {
    vi.useFakeTimers();
    send.mockImplementation(() => new Promise(() => {}));
    const check = expect(verifyS3PrivateBucket()).rejects.toThrow("Private storage check failed");
    await vi.advanceTimersByTimeAsync(5_000);
    await check;
    for (const [, options] of send.mock.calls) expect(options.abortSignal.aborted).toBe(true);
    vi.stubEnv("AWS_ENDPOINT_URL_S3", "https://example.invalid");
    await expect(verifyS3PrivateBucket()).rejects.toThrow("Invalid S3 origin");
    expect(send).toHaveBeenCalledTimes(3);
  });
});
