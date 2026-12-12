import { createServer, type Server, type Socket } from "node:net";
import { TRPCError } from "@trpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const remote = vi.hoisted(() => vi.fn());
vi.mock("./remoteScanner", () => ({ scanWithRemoteWorker: remote }));
vi.mock("../_core/env", () => ({ ENV: { isProduction: true } }));
import { scanUploadedFile } from "./uploadScanner";
import { privateScannerAddress, verifyPrivateScanner } from "./directScanner";
const servers: Server[] = [], sockets = new Set<Socket>();
beforeEach(() => {
  remote.mockReset();
  vi.stubEnv("SCANNER_EXPECTED_ENGINE", "1.5.4");
  vi.stubEnv("CLAMAV_SCAN_TIMEOUT_MS", "15000");
  vi.stubEnv("CLAMAV_HOST", "");
  vi.stubEnv("UPLOAD_SCANNER_MODE", "remote"); vi.stubEnv("UPLOAD_SCAN_REQUIRED", "true");
  vi.stubEnv("CLAMAV_FALLBACK_HOST", ""); vi.stubEnv("CLAMAV_PORT", "3310");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const socket of sockets) socket.destroy();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});
function signature(at: number) {
  const [day, date, month, year, time] = new Date(at).toUTCString().split(" ");
  return "ClamAV 1.5.4/28114/" + day.slice(0,3) + " " + month + " " + date + " " + time + " " + year + "\0";
}
async function fallback(version = signature(Date.now()), verdict = "stream: OK\0") {
  let connections = 0;
  const server = createServer(socket => {
    connections++; sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => {});
    let pending = Buffer.alloc(0), command = false;
    socket.on("data", chunk => {
      pending = Buffer.concat([pending, chunk]);
      if (!command) {
        const end = pending.indexOf(0);
        if (end < 0) return;
        const operation = pending.subarray(0, end).toString();
        if (operation === "zPING") { socket.end("PONG\0"); return; }
        if (operation === "zVERSION") { socket.end(version); return; }
        if (operation !== "zINSTREAM") { socket.end(); return; }
        pending = pending.subarray(end + 1);
        command = true;
      }
      while (pending.length >= 4) {
        const length = pending.readUInt32BE(0); if (pending.length < length + 4) return;
        pending = pending.subarray(length + 4);
        if (!length) { socket.end(verdict); return; }
      }
    });
  });
  servers.push(server); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("CLAMAV_FALLBACK_HOST", "127.0.0.1"); vi.stubEnv("CLAMAV_PORT", String((server.address() as { port: number }).port));
  return () => connections;
}
describe("upload routing to free private workers", () => {
  it("uses a clean remote result without a TCP fallback", async () => {
    const calls = await fallback(); remote.mockResolvedValue({ status: "clean", scanner: "clamav" });
    await expect(scanUploadedFile(Buffer.from("synthetic"), undefined, 1)).resolves.toMatchObject({ status: "clean" });
    expect(calls()).toBe(0);
  });
  it("uses an explicitly configured private fallback only on unavailable", async () => {
    const calls = await fallback(); remote.mockRejectedValue(new TRPCError({ code: "SERVICE_UNAVAILABLE" }));
    await expect(scanUploadedFile(Buffer.from("synthetic"), undefined, 1)).resolves.toMatchObject({ status: "clean" });
    expect(calls()).toBe(3); // PING, VERSION, INSTREAM
    expect(remote.mock.calls[0][2]).toBe(7500);
  });
  it.each(["BAD_REQUEST", "CLIENT_CLOSED_REQUEST"] as const)("never retries terminal %s through the clean fallback", async code => {
    const calls = await fallback(); remote.mockRejectedValue(new TRPCError({ code }));
    await expect(scanUploadedFile(Buffer.from("synthetic"), undefined, 1)).rejects.toMatchObject({ code });
    expect(calls()).toBe(0);
  });
  it("keeps account concurrency protection around remote scans", async () => {
    let finish: (value: unknown) => void = () => {};
    remote.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = scanUploadedFile(Buffer.from("first"), undefined, 1);
    await expect(scanUploadedFile(Buffer.from("second"), undefined, 1)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    finish({ status: "clean", scanner: "clamav" }); await pending;
    expect(remote).toHaveBeenCalledTimes(1);
  });
});

describe("private daemon readiness before upload", () => {
  it("only permits internal network and loopback daemon addresses", async () => {
    for (const ip of ["127.0.0.1", "10.0.1.2", "172.17.0.5", "192.168.1.2", "::1", "fd00::1"]) expect(privateScannerAddress(ip)).toBe(true);
    for (const ip of ["172.15.1.1", "169.254.169.254", "8.8.8.8", "::ffff:127.0.0.1", "::", "fe80::1", "2001:db8::1"]) {
      expect(privateScannerAddress(ip)).toBe(false);
      await expect(verifyPrivateScanner(ip)).rejects.toThrow("Private scanner unavailable");
    }
    vi.stubEnv("CLAMAV_PORT", "65536");
    await expect(verifyPrivateScanner("127.0.0.1")).rejects.toThrow("Private scanner unavailable");
  });
  it("binds control and stream traffic to a checked primary IP and never retries detected malware", async () => {
    vi.stubEnv("UPLOAD_SCANNER_MODE", "clamav");
    vi.stubEnv("CLAMAV_HOST", "127.0.0.1");
    const calls = await fallback(signature(Date.now()), "stream: Synthetic.Marker FOUND\0");
    vi.stubEnv("CLAMAV_FALLBACK_HOST", "localhost");
    await expect(scanUploadedFile(Buffer.from("synthetic"))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(calls()).toBe(3);
  });
  it("uses a configured private standby after primary unavailability", async () => {
    const calls = await fallback();
    vi.stubEnv("UPLOAD_SCANNER_MODE", "clamav");
    vi.stubEnv("CLAMAV_HOST", "172.15.1.1");
    await expect(scanUploadedFile(Buffer.from("synthetic"))).resolves.toMatchObject({ status: "clean" });
    expect(calls()).toBe(3);
  });
  it.each(["stale", "future", "unexpected engine", "malformed"])("sends no document bytes on a %s signature response", async kind => {
    const version = kind === "malformed" ? "ClamAV ignored\0" :
      signature(Date.now() + (kind === "future" ? 600_000 : kind === "stale" ? -49 * 3600_000 : 0));
    const calls = await fallback(version);
    vi.stubEnv("UPLOAD_SCANNER_MODE", "clamav");
    vi.stubEnv("CLAMAV_HOST", "127.0.0.1");
    if (kind === "unexpected engine") vi.stubEnv("SCANNER_EXPECTED_ENGINE", "1.6.0");
    await expect(scanUploadedFile(Buffer.from("synthetic"))).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(calls()).toBe(2); // PING, VERSION. No INSTREAM.
  });
});
