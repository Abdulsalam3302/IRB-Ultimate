import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { engineHealth } from "../../scripts/scanner-worker-core.mjs";

const unavailable = () => new Error("Private scanner unavailable");

export function scannerPort(): number {
  const raw = process.env.CLAMAV_PORT || "3310";
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 1 || port > 65535) throw unavailable();
  return port;
}

// clamd TCP is unencrypted. Only loopback, private IPv4 and unique-local IPv6
// addresses are eligible. Never forward protocol bytes to the public Internet,
// a link-local/metadata endpoint, or a second, unverified DNS resolution.
export function privateScannerAddress(ip: string): boolean {
  switch (isIP(ip)) {
    case 4: {
      const [a, b] = ip.split(".").map(Number);
      return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
    }
    case 6: return ip === "::1" || /^f[cd][0-9a-f]{2}:/i.test(ip);
    default: return false;
  }
}

async function privateAddress(host: string): Promise<string> {
  if (isIP(host)) {
    if (privateScannerAddress(host)) return host;
    throw unavailable();
  }
  if (!/^[a-z0-9][a-z0-9_.-]{0,252}$/i.test(host)) throw unavailable();
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !privateScannerAddress(address))) throw unavailable();
  return addresses[0].address;
}

/** Verify the same version pin and 48-hour freshness rule as outbound
 * workers, even after the compose health check has passed. */
export async function verifyPrivateScanner(host: string, signal?: AbortSignal, timeoutMs = 3_000) {
  const engine = process.env.SCANNER_EXPECTED_ENGINE || "1.5.4";
  if (!/^\d+\.\d+\.\d+$/.test(engine)) throw unavailable();
  const port = scannerPort();
  const timer = AbortSignal.timeout(Math.min(3_000, timeoutMs));
  const limit = signal ? AbortSignal.any([signal, timer]) : timer;
  limit.throwIfAborted();
  // OS lookups cannot be cancelled. End the request on time and ignore any
  // late DNS response before opening a socket.
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(unavailable());
    limit.addEventListener("abort", abort, { once: true });
  });
  try {
    const address = await Promise.race([privateAddress(host), cancelled]);
    limit.throwIfAborted();
    await engineHealth({ host: address, port, engine }, limit);
    limit.throwIfAborted();
    return { host: address, port };
  } finally {
    limit.removeEventListener("abort", abort);
  }
}
