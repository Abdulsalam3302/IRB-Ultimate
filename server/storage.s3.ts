// Lazy-loaded S3 helper. Only imported by server/storage.ts when both
// AWS_REGION and S3_BUCKET (and credentials) are configured — keeps the
// AWS SDK off the hot startup path for local dev.

import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, GetBucketVersioningCommand, GetPublicAccessBlockCommand, GetBucketPolicyStatusCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomBytes } from "node:crypto";
import { getStorageBinding, normalizeStorageKey, StorageDeletionBlockedError } from "./storage";

let _client: S3Client | null = null;

function client(): S3Client {
  if (!_client) {
    _client = new S3Client({
      region: process.env.AWS_REGION!,
      // Storage bindings record the AWS regional origin. Never let shared
      // SDK config or an endpoint override redirect data or queued deletion.
      ignoreConfiguredEndpointUrls: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
      },
    });
  }
  return _client;
}

function bucket(): string {
  return process.env.S3_BUCKET!;
}

/** Check bucket privacy on every write and signing operation, independently
 * of the public monitor's cache. A versioned bucket cannot support this
 * driver's verified deletion contract, so do not admit new uploads to one.
 * No object data or names are read. */
export async function verifyS3PrivateBucket(forUpload = true): Promise<void> {
  const binding = getStorageBinding();
  if (binding.storageProvider !== "s3" || process.env.AWS_ENDPOINT_URL || process.env.AWS_ENDPOINT_URL_S3) {
    throw new Error("Invalid S3 origin");
  }
  const params = { Bucket: binding.storageBucket };
  const controller = new AbortController();
  const options = { abortSignal: controller.signal };
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error("S3 check timed out")); }, 5_000);
    timer.unref?.();
  });
  try {
    const [block, policy, versioning] = await Promise.race([deadline, Promise.all([
      client().send(new GetPublicAccessBlockCommand(params), options),
      client().send(new GetBucketPolicyStatusCommand(params), options).catch((error: unknown) => {
        const response = error as { name?: string; $metadata?: { httpStatusCode?: number } };
        if (response?.name === "NoSuchBucketPolicy" && response.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }),
      forUpload ? client().send(new GetBucketVersioningCommand(params), options) : null,
    ])]);
    const flags = block.PublicAccessBlockConfiguration;
    if (flags?.BlockPublicAcls !== true || flags.IgnorePublicAcls !== true ||
      flags.BlockPublicPolicy !== true || flags.RestrictPublicBuckets !== true ||
      (policy !== null && policy.PolicyStatus?.IsPublic !== false) ||
      (forUpload && (versioning?.$metadata?.httpStatusCode !== 200 || versioning.Status !== undefined))) {
      throw new Error("Unverified S3 configuration");
    }
  } catch {
    throw new Error("Private storage check failed");
  } finally {
    clearTimeout(timer!);
    controller.abort();
  }
}

const sanitiseKey = normalizeStorageKey;

export async function s3Put(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType: string
): Promise<{ key: string; url: string }> {
  const safeKey = sanitiseKey(relKey);
  const key = safeKey.includes("/")
    ? safeKey
    : `misc/${new Date().toISOString().slice(0, 10)}/${randomBytes(6).toString("hex")}-${safeKey}`;
  const body =
    typeof data === "string"
      ? Buffer.from(data, "utf8")
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
  await verifyS3PrivateBucket();
  await client().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      IfNoneMatch: "*",
      Body: body,
      ContentType: contentType,
      ServerSideEncryption: "AES256",
      // SA-28: force download + defeat MIME sniffing when the object is
      // fetched via a (pre)signed URL. Certificates open inline; every
      // user upload is treated as an attachment.
      ContentDisposition: contentType === "application/pdf" && key.startsWith("certificates/")
        ? "inline"
        : "attachment",
      Metadata: { "x-content-type-options": "nosniff" },
    }),
    { abortSignal: AbortSignal.timeout(30_000) }
  );
  // The immediate response contains only a five-minute download URL.
  const url = await getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: bucket(), Key: key }),
    { expiresIn: 300 }
  );
  return { key, url };
}

export async function s3GetUrl(
  relKey: string,
  expiresInSec = 300
): Promise<{ key: string; url: string }> {
  const key = sanitiseKey(relKey);
  await verifyS3PrivateBucket(false);
  const url = await getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: bucket(), Key: key }),
    { expiresIn: Math.max(60, Math.min(expiresInSec, 900)) }
  );
  return { key, url };
}

export async function s3Delete(relKey: string): Promise<void> {
  const key = normalizeStorageKey(relKey);
  const signal = AbortSignal.timeout(30_000);
  const versioning = await client().send(new GetBucketVersioningCommand({ Bucket: bucket() }), { abortSignal: signal });
  // A delete marker would leave historical bytes. Versioned retention requires
  // an explicit operator policy and must not be reported as physical erasure.
  if (versioning.Status) throw new StorageDeletionBlockedError("unsupported_provider");
  await client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }), { abortSignal: signal });
  try {
    await client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }), { abortSignal: signal });
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return;
    throw error;
  }
  throw new Error("Storage deletion cannot be verified");
}
