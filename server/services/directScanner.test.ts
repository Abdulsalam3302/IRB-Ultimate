import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dns, health } = vi.hoisted(() => ({ dns: vi.fn(), health: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: dns }));
vi.mock("../../scripts/scanner-worker-core.mjs", () => ({ engineHealth: health }));
import { verifyPrivateScanner } from "./directScanner";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CLAMAV_PORT", "3310");
  vi.stubEnv("SCANNER_EXPECTED_ENGINE", "1.5.4");
});
afterEach(() => vi.unstubAllEnvs());

describe("private scanner addressing", () => {
  it("pins the scan destination to the exact address checked for engine readiness", async () => {
    dns.mockResolvedValueOnce([{ address: "172.18.0.2" }]).mockResolvedValue([{ address: "192.0.2.1" }]);
    const target = await verifyPrivateScanner("clamav");
    expect(target).toEqual({ host: "172.18.0.2", port: 3310 });
    expect(dns).toHaveBeenCalledExactlyOnceWith("clamav", { all: true });
    expect(health).toHaveBeenCalledExactlyOnceWith({ ...target, engine: "1.5.4" }, expect.any(AbortSignal));
  });

  it("blocks mixed public and private responses or an empty answer before contact", async () => {
    dns.mockResolvedValueOnce([{ address: "10.0.0.2" }, { address: "192.0.2.1" }]).mockResolvedValueOnce([]);
    await expect(verifyPrivateScanner("clamav")).rejects.toThrow("Private scanner unavailable");
    await expect(verifyPrivateScanner("clamav")).rejects.toThrow("Private scanner unavailable");
    expect(health).not.toHaveBeenCalled();
  });

  it("does not open late sockets after cancellation or DNS timeout", async () => {
    let finish!: (value: unknown) => void;
    dns.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const pending = verifyPrivateScanner("clamav", controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow("Private scanner unavailable");
    finish([{ address: "10.1.0.1" }]);
    await expect(verifyPrivateScanner("clamav", undefined, 25)).rejects.toThrow("Private scanner unavailable");
    finish([{ address: "10.1.0.1" }]);
    await Promise.resolve();
    expect(health).not.toHaveBeenCalled();
  });
});
