// Storage helpers — STORAGE_PROVIDER selects an explicit backend, or auto
// prefers configured Supabase Storage, then Forge, S3 and development disk.
// A selected remote provider never downgrades to disk on failure.
//
// The local fallback means the platform works out-of-the-box without any
// cloud credentials — useful for local dev and small private deploys.
// Files saved to ./uploads/ are served by the Express app via
// registerLocalUploadsRoute() in server/_core/index.ts.

import { ENV } from './_core/env';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { assertPrivateVpsPilot, privateVpsVolume } from "./storage.vps";

const PROJECT_ROOT = process.cwd();
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || path.join(PROJECT_ROOT, "uploads"));

type StorageConfig = { baseUrl: string; apiKey: string };

function hasForgeCredentials(): boolean {
  return Boolean(ENV.forgeApiUrl && ENV.forgeApiKey);
}

function hasS3Credentials(): boolean {
  return Boolean(
    process.env.AWS_REGION &&
    process.env.S3_BUCKET &&
    process.env.AWS_ACCESS_KEY_ID &&
    process.env.AWS_SECRET_ACCESS_KEY
  );
}

export type StorageProvider = "supabase" | "forge" | "s3" | "local" | "vps-private";
export type StorageBinding = { storageProvider: StorageProvider; storageOrigin: string; storageBucket: string };
export class StorageDeletionBlockedError extends Error {
  constructor(public readonly code: "binding_changed" | "unsupported_provider" | "invalid_scope") { super("Storage deletion requires operator review"); }
}

/** Auth and self-hosted Storage can move independently. Never send a credential
 * from one project to another, even when a migration is only half configured. */
export function supabaseStorageProject() {
  if (ENV.supabaseStorageUrl || ENV.supabaseStorageSecretKey) {
    if (!ENV.supabaseStorageUrl || !ENV.supabaseStorageSecretKey ||
        ENV.supabaseStorageSecretKey === ENV.supabaseSecretKey) {
      throw new Error("Set both a dedicated storage origin and a distinct server key");
    }
    return { origin: ENV.supabaseStorageUrl, secretKey: ENV.supabaseStorageSecretKey };
  }
  return { origin: ENV.supabaseUrl, secretKey: ENV.supabaseSecretKey };
}

/** Public location identifiers only; never persist credentials or signed URLs. */
export function getStorageBinding(): StorageBinding {
  const storageProvider = resolveStorageProvider();
  if (storageProvider === "vps-private") return { storageProvider, ...privateVpsVolume().binding };
  if (storageProvider === "local") return { storageProvider, storageOrigin: UPLOADS_DIR, storageBucket: "" };
  if (storageProvider === "s3") {
    const region = process.env.AWS_REGION || "";
    const bucket = process.env.S3_BUCKET || "";
    if (!/^[a-z0-9-]{3,40}$/.test(region) || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error("Invalid S3 storage binding");
    return { storageProvider, storageOrigin: `https://s3.${region}.amazonaws.com`, storageBucket: bucket };
  }
  const url = new URL(storageProvider === "supabase" ? supabaseStorageProject().origin : ENV.forgeApiUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.port || (storageProvider === "supabase" && url.pathname !== "/")) throw new Error("Invalid remote storage binding");
  const storageBucket = storageProvider === "supabase" ? ENV.supabaseStorageBucket : "";
  if (storageProvider === "supabase" && !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(storageBucket)) throw new Error("Invalid private storage binding");
  return { storageProvider, storageOrigin: url.href.replace(/\/+$/, ""), storageBucket };
}

export function assertStorageBinding(binding: StorageBinding): void {
  const current = getStorageBinding();
  if (current.storageProvider !== binding.storageProvider || current.storageOrigin !== binding.storageOrigin || current.storageBucket !== binding.storageBucket) throw new StorageDeletionBlockedError("binding_changed");
}

/** Only original installations can serve legacy, entirely unbound rows.
 * A storage migration must inventory and bind those rows before cutover. */
export function assertDownloadBinding(file: {
  storageProvider?: string | null; storageOrigin?: string | null; storageBucket?: string | null;
}): void {
  if (file.storageProvider == null && file.storageOrigin == null && file.storageBucket == null &&
      !ENV.supabaseStorageUrl && !ENV.supabaseStorageSecretKey && process.env.IRB_HOST !== "vps") return;
  const current = getStorageBinding();
  if (file.storageProvider !== current.storageProvider || file.storageOrigin !== current.storageOrigin ||
      file.storageBucket !== current.storageBucket) throw new Error("Storage binding requires review");
}

/** Exact immutable key only. Provider changes never redirect a queued deletion. */
export async function storageDeleteBound(binding: StorageBinding, relKey: string): Promise<void> {
  const key = normalizeStorageKey(relKey);
  assertStorageBinding(binding);
  if (binding.storageProvider === "vps-private") return privateVpsVolume().remove(key);
  if (binding.storageProvider === "supabase") {
    const { supabaseDelete } = await import("./storage.supabase");
    return supabaseDelete(key);
  }
  if (binding.storageProvider === "s3") {
    const { s3Delete } = await import("./storage.s3");
    return s3Delete(key);
  }
  if (binding.storageProvider === "forge") throw new StorageDeletionBlockedError("unsupported_provider");
  const target = path.resolve(UPLOADS_DIR, key);
  try {
    const root = await fs.realpath(UPLOADS_DIR);
    const parent = await fs.realpath(path.dirname(target));
    if (parent !== root && !parent.startsWith(root + path.sep)) throw new StorageDeletionBlockedError("invalid_scope");
    await fs.unlink(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function resolveStorageProvider(): StorageProvider {
  const provider = ENV.storageProvider || "auto";
  // This is never a fallback. Keep the synthetic pilot isolated even if
  // another provider has credentials or the local driver is enabled.
  if (provider === "vps-private") {
    assertPrivateVpsPilot();
    return provider;
  }
  if (provider !== "auto" && !["supabase", "forge", "s3", "local"].includes(provider)) {
    throw new Error("Invalid storage provider configuration");
  }
  if (provider === "supabase" || (provider === "auto" && (ENV.supabaseStorageBucket || ENV.supabaseSecretKey || ENV.supabaseStorageUrl || ENV.supabaseStorageSecretKey))) {
    const { origin, secretKey } = supabaseStorageProject();
    if (!origin || !ENV.supabaseStorageBucket || !secretKey) {
      throw new Error("Supabase private storage configuration is incomplete");
    }
    return "supabase";
  }
  if (provider === "forge" || (provider === "auto" && hasForgeCredentials())) {
    if (!hasForgeCredentials()) throw new Error("Forge storage configuration is incomplete");
    return "forge";
  }
  if (provider === "s3" || (provider === "auto" && hasS3Credentials())) {
    if (!hasS3Credentials()) throw new Error("S3 storage configuration is incomplete");
    return "s3";
  }
  if (ENV.isProduction && process.env.ALLOW_LOCAL_STORAGE !== "true") {
    throw new Error("Private durable storage is not configured");
  }
  return "local";
}

function getForgeConfig(): StorageConfig {
  const baseUrl = ENV.forgeApiUrl;
  const apiKey = ENV.forgeApiKey;
  if (!baseUrl || !apiKey) {
    throw new Error("Forge credentials missing");
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey };
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

export function normalizeStorageKey(relKey: string): string {
  if (!relKey || relKey.length > 512 || relKey.startsWith("/") || relKey.includes("\\") || /[^A-Za-z0-9._/-]/.test(relKey) || relKey.split("/").some(part => !part || part.startsWith("."))) {
    throw new Error("Invalid storage key");
  }
  return relKey;
}
const normalizeKey = normalizeStorageKey;

function buildUploadUrl(baseUrl: string, relKey: string): URL {
  const url = new URL("v1/storage/upload", ensureTrailingSlash(baseUrl));
  url.searchParams.set("path", normalizeKey(relKey));
  return url;
}

async function buildDownloadUrl(
  baseUrl: string,
  relKey: string,
  apiKey: string
): Promise<string> {
  const downloadApiUrl = new URL(
    "v1/storage/downloadUrl",
    ensureTrailingSlash(baseUrl)
  );
  downloadApiUrl.searchParams.set("path", normalizeKey(relKey));
  const response = await fetch(downloadApiUrl, {
    method: "GET",
    headers: buildAuthHeaders(apiKey),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Storage download failed (${response.status})`);
  const payload = await response.json();
  if (typeof payload.url !== "string" || !payload.url.startsWith("https://")) throw new Error("Storage returned an invalid URL");
  return payload.url;
}

function toFormData(
  data: Buffer | Uint8Array | string,
  contentType: string,
  fileName: string
): FormData {
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });
  const form = new FormData();
  form.append("file", blob, fileName || "file");
  return form;
}

function buildAuthHeaders(apiKey: string): HeadersInit {
  return { Authorization: `Bearer ${apiKey}` };
}

// ─── Forge driver ─────────────────────────────────────────────────────────
async function forgePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType: string
): Promise<{ key: string; url: string }> {
  const { baseUrl, apiKey } = getForgeConfig();
  const key = normalizeKey(relKey);
  const uploadUrl = buildUploadUrl(baseUrl, key);
  const formData = toFormData(data, contentType, key.split("/").pop() ?? key);
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: buildAuthHeaders(apiKey),
    body: formData,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Storage upload failed (${response.status})`);
  }
  const url = (await response.json()).url;
  if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("Storage returned an invalid URL");
  return { key, url };
}

async function forgeGet(relKey: string): Promise<{ key: string; url: string }> {
  const { baseUrl, apiKey } = getForgeConfig();
  const key = normalizeKey(relKey);
  return { key, url: await buildDownloadUrl(baseUrl, key, apiKey) };
}

// ─── Local-disk driver ────────────────────────────────────────────────────
//
// Writes to <project>/uploads/<sanitised-key>. Returned URL is
// /uploads/<sanitised-key>, served by the Express static middleware
// registered in server/_core/index.ts.

const sanitiseKey = normalizeStorageKey;

async function localPut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  _contentType: string
): Promise<{ key: string; url: string }> {
  const safeKey = sanitiseKey(relKey);
  // If the caller didn't include any path component, drop into a date
  // partition so files don't all sit in one mega-directory.
  const key = safeKey.includes("/")
    ? safeKey
    : `misc/${new Date().toISOString().slice(0, 10)}/${randomBytes(6).toString("hex")}-${safeKey}`;
  const target = path.resolve(UPLOADS_DIR, key);
  // Defence in depth: refuse to write outside UPLOADS_DIR.
  if (!target.startsWith(UPLOADS_DIR + path.sep) && target !== UPLOADS_DIR) {
    throw new Error("Refusing to write outside uploads directory");
  }
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const buf =
    typeof data === "string"
      ? Buffer.from(data, "utf8")
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
  await fs.writeFile(target, buf, { mode: 0o600, flag: "wx" });
  return { key, url: `/uploads/${key}` };
}

async function localGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = sanitiseKey(relKey);
  return { key, url: `/uploads/${key}` };
}

// ─── Public API ───────────────────────────────────────────────────────────
//
// A configured remote backend must succeed; failures never downgrade to disk.
// Production local disk requires an explicit operator setting and durable volume.

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream"
): Promise<{ key: string; url: string }> {
  normalizeStorageKey(relKey);
  const provider = resolveStorageProvider();
  if (provider === "vps-private") {
    await privateVpsVolume().put(relKey, data);
    // Only the authenticated file-id route can return these bytes.
    return { key: relKey, url: "" };
  }
  if (provider === "supabase") {
    const { supabasePut } = await import("./storage.supabase");
    return supabasePut(relKey, data, contentType);
  }
  if (provider === "forge") return forgePut(relKey, data, contentType);
  if (provider === "s3") {
    const { s3Put } = await import("./storage.s3");
    return s3Put(relKey, data, contentType);
  }
  return localPut(relKey, data, contentType);
}

export async function storageGet(
  relKey: string,
  expiresInSec?: number
): Promise<{ key: string; url: string }> {
  normalizeStorageKey(relKey);
  const provider = resolveStorageProvider();
  if (provider === "vps-private") throw new Error("Private objects have no download URL");
  if (provider === "supabase") {
    const { supabaseGetUrl } = await import("./storage.supabase");
    return supabaseGetUrl(relKey, expiresInSec);
  }
  if (provider === "forge") return forgeGet(relKey);
  if (provider === "s3") {
    const { s3GetUrl } = await import("./storage.s3");
    return s3GetUrl(relKey, expiresInSec);
  }
  return localGet(relKey);
}

/** Caller has authorized the file row against the current session. */
export async function readPrivateVpsUpload(file: {
  userId: number; fileKey: string; fileSize: number | null;
  storageProvider: string | null; storageOrigin: string | null; storageBucket: string | null;
}): Promise<Buffer> {
  assertDownloadBinding(file);
  if (file.storageProvider !== "vps-private" || !normalizeStorageKey(file.fileKey).startsWith(`${file.userId}/`) || !file.fileSize) {
    throw new Error("Private upload metadata mismatch");
  }
  return privateVpsVolume().read(file.fileKey, file.fileSize);
}

/** Extract a storage key from a stored /uploads path or signed object URL. */
export function storageKeyFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("/uploads/")) {
    return url.slice("/uploads/".length).split("?")[0] || null;
  }
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/+/, "");
    const certIdx = path.indexOf("certificates/");
    if (certIdx >= 0) return path.slice(certIdx).split("?")[0] || null;
  } catch {
    /* not a URL */
  }
  if (url.startsWith("certificates/")) return url.split("?")[0] || null;
  return null;
}

export const UPLOADS_DIR_PATH = UPLOADS_DIR;
