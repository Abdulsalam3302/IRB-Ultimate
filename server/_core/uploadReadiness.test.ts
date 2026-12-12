import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { scanner, egress, fetchMock, env } = vi.hoisted(() => ({
  scanner: vi.fn(), egress: vi.fn(), fetchMock: vi.fn(),
  env: {
    supabaseUrl: "https://storage-test.supabase.co", supabaseStorageBucket: "irb-private",
    supabaseSecretKey: "sb_secret_" + "synthetic".repeat(5), storageProvider: "supabase", isProduction: true,
  },
}));
vi.mock("./env", () => ({ ENV: env }));
vi.mock("./ssrfGuard", () => ({ assertSafeEgress: egress }));
vi.mock("../services/remoteScanner", () => ({ remoteScannerStatus: scanner }));
import { createUploadReadiness } from "./uploadReadiness";

function endpoint() {
  const handler = createUploadReadiness();
  return async () => {
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn() };
    await handler({} as Request, response as unknown as Response, vi.fn());
    expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    return { status: response.status.mock.calls[0][0], body: response.json.mock.calls[0][0] };
  };
}
const bucket = () => Response.json({ id: "irb-private", public: false });
const available = { status: 200, body: { ready: true } };
const unavailable = { status: 503, body: { ready: false } };

describe("production upload dependency monitoring", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("UPLOAD_SCAN_REQUIRED", "true");
    vi.stubEnv("UPLOAD_SCANNER_MODE", "remote");
    vi.stubEnv("SCANNER_WORKER_TOKENS", "configured");
    vi.stubGlobal("fetch", fetchMock);
    egress.mockResolvedValue(undefined);
    fetchMock.mockImplementation(async () => bucket());
    scanner.mockReturnValue({ connected: 2, active: 0, available: 2 });
    env.storageProvider = "supabase";
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("coalesces metadata-only probes and checks the current broker even while storage is cached", async () => {
    const probe = endpoint();
    for (const result of await Promise.all(Array.from({ length: 20 }, probe))) expect(result).toEqual(available);
    expect(egress).toHaveBeenCalledWith(env.supabaseUrl);
    expect(fetchMock).toHaveBeenCalledWith(env.supabaseUrl + "/storage/v1/bucket/irb-private", expect.objectContaining({ redirect: "error" }));
    scanner.mockReturnValue({ connected: 2, active: 2, available: 0 });
    expect(await probe()).toEqual(available);
    scanner.mockReturnValue({ connected: 1, active: 0, available: 0 });
    expect(await probe()).toEqual(unavailable);
    scanner.mockReturnValue({ connected: 0, active: 0, available: 0 });
    expect(await probe()).toEqual(unavailable);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("expires healthy metadata and backs off when the project or credential becomes unavailable", async () => {
    vi.useFakeTimers();
    const probe = endpoint();
    expect(await probe()).toEqual(available);
    await vi.advanceTimersByTimeAsync(300_000);
    fetchMock.mockRejectedValueOnce(new Error("private-provider-failure"));
    expect(await probe()).toEqual(unavailable);
    expect(await probe()).toEqual(unavailable);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await probe()).toEqual(available);
  });

  it("fails closed on a public bucket, unexpected identity or upstream failure", async () => {
    for (const response of [Response.json({ id: "irb-private", public: true }),
      Response.json({ id: "other", public: false }), Response.json({ detail: env.supabaseSecretKey }, { status: 503 })]) {
      fetchMock.mockResolvedValueOnce(response);
      expect(await endpoint()()).toEqual(unavailable);
    }
  });

  it("bounds a stalled network preflight without making a late request", async () => {
    vi.useFakeTimers();
    let resume!: () => void;
    egress.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve; }));
    const pending = endpoint()();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toEqual(unavailable);
    resume();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never reports a disabled scanner or unverified provider as ready", async () => {
    vi.stubEnv("UPLOAD_SCAN_REQUIRED", "false");
    expect(await endpoint()()).toEqual(unavailable);
    vi.stubEnv("UPLOAD_SCAN_REQUIRED", "true");
    env.storageProvider = "local";
    expect(await endpoint()()).toEqual(unavailable);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
