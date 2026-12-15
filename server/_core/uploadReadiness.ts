import type { RequestHandler, Response } from "express";
import { ENV } from "./env";
import { scannerPort, verifyPrivateScanner } from "../services/directScanner";
import { remoteScannerStatus } from "../services/remoteScanner";
import { getStorageBinding } from "../storage";
import { verifySupabasePrivateBucket } from "../storage.supabase";

export const UPLOAD_READINESS_PATH = "/api/uploads/ready";

/** Never expose provider diagnostics, capacity, configuration or worker details. */
export function sendUploadReadiness(res: Response, ready: boolean): void {
  res.setHeader("Cache-Control", "no-store");
  if (!ready) res.setHeader("Retry-After", "60");
  res.status(ready ? 200 : 503).json({ ready });
}

async function verifyBucket(provider: "supabase" | "s3") {
  if (provider === "supabase") return verifySupabasePrivateBucket();
  const { verifyS3PrivateBucket } = await import("../storage.s3");
  return verifyS3PrivateBucket();
}

/** The monitor checks a private bucket and a current scanner. A successful
 * probe does not assert write access. Uploads recheck both independently. */
export function createUploadReadiness(): RequestHandler {
  let cached: { key: string; ready: boolean; until: number } | undefined;
  let pending: { key: string; result: Promise<boolean> } | undefined;
  function storageReady(): Promise<boolean> {
    const binding = getStorageBinding();
    const provider = binding.storageProvider;
    // Binding the pilot volume rechecks its mount and permissions each time.
    if (provider === "vps-private") return Promise.resolve(true);
    if (provider !== "supabase" && provider !== "s3") return Promise.resolve(false);
    const key = JSON.stringify(binding);
    if (cached?.key === key && cached.until > Date.now()) return Promise.resolve(cached.ready);
    if (pending?.key === key) return pending.result;
    const result = verifyBucket(provider)
      .then(() => true, () => false)
      .then(ready => {
        cached = { key, ready, until: Date.now() + (ready ? 300_000 : 60_000) };
        return ready;
      })
      .finally(() => { if (pending?.result === result) pending = undefined; });
    pending = { key, result };
    return result;
  }

  // Coalesce concurrent probes, but do not cache engine health between polls.
  let checking: Promise<boolean> | undefined;
  function scannerReady(mode: "remote" | "clamav"): Promise<boolean> {
    scannerPort();
    if (mode === "remote") {
      const { available, connected, active } = remoteScannerStatus();
      if (connected > 0 && (available > 0 || active > 0)) return Promise.resolve(true);
    }
    const primary = mode === "clamav" ? process.env.CLAMAV_HOST?.trim() : undefined;
    const standby = process.env.CLAMAV_FALLBACK_HOST?.trim();
    if (!primary && !standby) return Promise.resolve(false);
    checking ??= (async () => {
      for (const host of new Set([primary, standby])) {
        if (!host) continue;
        try {
          await verifyPrivateScanner(host);
          return true;
        } catch { /* only unavailability permits a standby check */ }
      }
      return false;
    })().finally(() => { checking = undefined; });
    return checking;
  }

  return async (_req, res) => {
    let ready = false;
    try {
      const policy = process.env.UPLOAD_SCAN_REQUIRED;
      const required = ENV.isProduction ? policy !== "false" : policy === "true";
      const mode = process.env.UPLOAD_SCANNER_MODE || "clamav";
      if (required && ((mode === "remote" && process.env.SCANNER_WORKER_TOKENS?.trim()) ||
          (mode === "clamav" && process.env.CLAMAV_HOST?.trim())) && await storageReady()) {
        ready = await scannerReady(mode);
      }
    } catch { /* keep a failed probe independent of normal API readiness */ }
    sendUploadReadiness(res, ready);
  };
}
