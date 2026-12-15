import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { scanner, direct, egress, fetchMock, env } = vi.hoisted(() => ({
  scanner: vi.fn(), direct: vi.fn(), egress: vi.fn(), fetchMock: vi.fn(),
  env: {
    supabaseUrl: "https://storage-test.supabase.co", supabaseStorageBucket: "irb-private",
    supabaseSecretKey: "sb_secret_" + "synthetic".repeat(5), storageProvider: "supabase", isProduction: true,
  },
}));
vi.mock("./env", () => ({ ENV: env }));
const { volume } = vi.hoisted(() => ({ volume: vi.fn() }));
vi.mock("../storage.vps", async importOriginal => ({
  ...(await importOriginal<typeof import("../storage.vps")>()), privateVpsVolume: volume,
}));
vi.mock("./ssrfGuard", () => ({ assertSafeEgress: egress }));
vi.mock("../services/remoteScanner", () => ({ remoteScannerStatus: scanner }));
vi.mock("../services/directScanner", async importOriginal => ({
  ...(await importOriginal<typeof import("../services/directScanner")>()),
  verifyPrivateScanner: direct,
}));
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
    vi.stubEnv("CLAMAV_HOST", "");
    vi.stubEnv("CLAMAV_FALLBACK_HOST", "");
    vi.stubEnv("CLAMAV_PORT", "3310");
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

  it("coalesces private daemon checks, then checks the active engine again even with cached storage", async () => {
    vi.stubEnv("UPLOAD_SCANNER_MODE", "clamav");
    vi.stubEnv("CLAMAV_HOST", "clamav");
    vi.stubEnv("SCANNER_WORKER_TOKENS", "");
    const probe = endpoint();
    direct.mockResolvedValue({ host: "172.18.0.2", port: 3310 });
    for (const result of await Promise.all(Array.from({ length: 20 }, probe))) expect(result).toEqual(available);
    expect(direct).toHaveBeenCalledExactlyOnceWith("clamav");
    direct.mockRejectedValueOnce(new Error("Private stale signature diagnostic"));
    expect(await probe()).toEqual(unavailable);
    expect(direct).toHaveBeenCalledTimes(2);
    expect(scanner).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("requires a valid mode, configured primary and port before reporting a healthy private standby", async () => {
    vi.stubEnv("CLAMAV_FALLBACK_HOST", "standby");
    direct.mockResolvedValue({ host: "172.18.0.3", port: 3310 });
    const probe = endpoint();
    vi.stubEnv("UPLOAD_SCANNER_MODE", "unrecognized");
    expect(await probe()).toEqual(unavailable);
    vi.stubEnv("UPLOAD_SCANNER_MODE", "clamav");
    expect(await probe()).toEqual(unavailable);
    vi.stubEnv("CLAMAV_HOST", "clamav");
    vi.stubEnv("CLAMAV_PORT", "65536");
    expect(await probe()).toEqual(unavailable);
    expect(direct).not.toHaveBeenCalled();
    vi.stubEnv("CLAMAV_PORT", "3310");
    direct.mockRejectedValueOnce(new Error("Primary disconnected"));
    expect(await probe()).toEqual(available);
    expect(direct.mock.calls).toEqual([["clamav"], ["standby"]]);
    direct.mockRejectedValue(new Error("Both unavailable"));
    expect(await probe()).toEqual(unavailable);
  });

  it("uses a healthy standby for a disconnected remote pool and never for missing authentication", async () => {
    vi.stubEnv("CLAMAV_FALLBACK_HOST", "standby");
    direct.mockResolvedValue({ host: "172.18.0.3", port: 3310 });
    const probe = endpoint();
    expect(await probe()).toEqual(available);
    expect(direct).not.toHaveBeenCalled();
    scanner.mockReturnValue({ connected: 0, active: 0, available: 0 });
    expect(await probe()).toEqual(available);
    expect(direct).toHaveBeenCalledExactlyOnceWith("standby");
    vi.stubEnv("SCANNER_WORKER_TOKENS", "");
    expect(await probe()).toEqual(unavailable);
    expect(direct).toHaveBeenCalledOnce();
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

  it("rechecks a private VPS volume and requires a live scanner without calling cloud storage", async () => {
    env.storageProvider = "vps-private";
    vi.stubEnv("IRB_HOST", "vps");
    vi.stubEnv("IRB_SYNTHETIC_PILOT", "true");
    vi.stubEnv("ALLOW_LOCAL_STORAGE", "false");
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "false");
    vi.stubEnv("PUBLIC_REGISTRY_ENABLED", "false");
    const probe = endpoint();
    volume.mockReturnValue({ binding: { storageOrigin: "vps-private://synthetic", storageBucket: "test" } });
    expect(await probe()).toEqual(available);
    volume.mockImplementationOnce(() => { throw new Error("internal mount information"); });
    expect(await probe()).toEqual(unavailable);
    scanner.mockReturnValue({ connected: 0, active: 0, available: 0 });
    expect(await probe()).toEqual(unavailable);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
