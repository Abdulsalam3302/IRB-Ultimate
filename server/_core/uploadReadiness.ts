import type { RequestHandler, Response } from "express";
import { ENV } from "./env";
import { remoteScannerStatus } from "../services/remoteScanner";
import { resolveStorageProvider } from "../storage";
import { verifySupabasePrivateBucket } from "../storage.supabase";

export const UPLOAD_READINESS_PATH = "/api/uploads/ready";

/** Never expose provider diagnostics, capacity, configuration or worker details. */
export function sendUploadReadiness(res: Response, ready: boolean): void {
  res.setHeader("Cache-Control", "no-store");
  if (!ready) res.setHeader("Retry-After", "60");
  res.status(ready ? 200 : 503).json({ ready });
}

/** This monitor covers the deployed Supabase + private broker stack. An
 * unverified provider cannot produce a positive health signal. The cache
 * is only for the monitor. Real uploads still check their bucket each time.
 */
export function createUploadReadiness(): RequestHandler {
  let cached: { ready: boolean; until: number } | undefined;
  let pending: Promise<boolean> | undefined;
  function storageReady(): Promise<boolean> {
    if (cached && cached.until > Date.now()) return Promise.resolve(cached.ready);
    pending ??= verifySupabasePrivateBucket()
      .then(() => true, () => false)
      .then(ready => {
        cached = { ready, until: Date.now() + (ready ? 300_000 : 60_000) };
        return ready;
      })
      .finally(() => { pending = undefined; });
    return pending;
  }
  return async (_req, res) => {
    let ready = false;
    try {
      const policy = process.env.UPLOAD_SCAN_REQUIRED;
      const required = ENV.isProduction ? policy !== "false" : policy === "true";
      if (required && process.env.UPLOAD_SCANNER_MODE === "remote" && process.env.SCANNER_WORKER_TOKENS?.trim()
          && resolveStorageProvider() === "supabase" && await storageReady()) {
        // Read current heartbeats after the network check. A busy healthy
        // scanner is operational even though a new upload may need to retry.
        const { available, connected, active } = remoteScannerStatus();
        ready = connected > 0 && (available > 0 || active > 0);
      }
    } catch { /* keep a failed probe independent of normal API readiness */ }
    sendUploadReadiness(res, ready);
  };
}
