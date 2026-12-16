import { TRPCError } from "@trpc/server";
import { z } from "zod";

const CHUNK_CHARS = 2_097_152;
const CHUNK_BYTES = (CHUNK_CHARS / 4) * 3;
const MAX_CHUNKS = (15 * 1024 * 1024) / CHUNK_BYTES;
const MAX_RESERVED_CHUNKS = 4 * MAX_CHUNKS;
const TTL_MS = 5 * 60_000;
const uuid = z.uuid();

type Chunk = {
  uploadId: string;
  applicationId: number;
  index: number;
  total: number;
  fileData: string;
};

type Upload = {
  uploadId: string;
  applicationId: number;
  total: number;
  received: number;
  bytes: number;
  buffer: Buffer;
  expiresAt: number;
  timer: NodeJS.Timeout;
};

// Only decoded bytes live here. Restarting the process discards all pending uploads.
const uploads = new Map<number, Upload>();

function invalid(): never {
  throw new TRPCError({
    code: "BAD_REQUEST",
    message:
      "Invalid, incomplete or expired upload. Please restart the upload.",
  });
}

function discard(userId: number) {
  const upload = uploads.get(userId);
  if (upload) {
    clearTimeout(upload.timer);
    uploads.delete(userId);
  }
}

function current(userId: number) {
  const upload = uploads.get(userId);
  if (upload && Date.now() >= upload.expiresAt) {
    discard(userId);
    return;
  }
  return upload;
}

export function appendUploadChunk(
  userId: number,
  input: Chunk
): { received: number } {
  const { applicationId, index, total, fileData } = input;
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !Number.isSafeInteger(applicationId) ||
    applicationId <= 0 ||
    !uuid.safeParse(input.uploadId).success ||
    !Number.isInteger(total) ||
    total < 1 ||
    total > MAX_CHUNKS ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= total ||
    typeof fileData !== "string" ||
    !fileData.length ||
    fileData.length > CHUNK_CHARS ||
    fileData.length % 4 !== 0 ||
    (index < total - 1 &&
      (fileData.length !== CHUNK_CHARS || fileData.endsWith("=")))
  )
    invalid();

  const uploadId = input.uploadId.toLowerCase();
  let upload = current(userId);
  if (index === 0) {
    // Reserve the entire declared upload up front. Even a single tiny chunk
    // reserves one slot, bounding both metadata and buffers across accounts.
    let reserved = total;
    for (const [owner, pending] of uploads) {
      if (Date.now() >= pending.expiresAt) {
        discard(owner);
        continue;
      }
      if (pending.uploadId === uploadId) invalid();
      if (owner !== userId) reserved += pending.total;
    }
    if (reserved > MAX_RESERVED_CHUNKS) {
      throw new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: "Uploads are busy. Please retry in a few minutes.",
      });
    }
  } else if (
    !upload ||
    upload.uploadId !== uploadId ||
    upload.applicationId !== applicationId ||
    upload.total !== total ||
    upload.received !== index
  )
    invalid();

  // Node's decoder tolerates whitespace, URL-safe characters and stray bits.
  // Round-trip each bounded piece before changing the user's pending upload.
  const piece = Buffer.from(fileData, "base64");
  if (piece.toString("base64") !== fileData) invalid();

  if (index === 0) {
    discard(userId);
    upload = {
      // A sliced UUID string could otherwise retain the entire JSON body.
      uploadId: Buffer.from(uploadId, "ascii").toString("ascii"),
      applicationId,
      total,
      received: 0,
      bytes: 0,
      buffer: total === 1 ? piece : Buffer.alloc(total * CHUNK_BYTES),
      expiresAt: Date.now() + TTL_MS,
      timer: setTimeout(discard, TTL_MS, userId).unref(),
    };
    uploads.set(userId, upload);
  }
  if (!upload) invalid();
  if (total > 1) piece.copy(upload.buffer, upload.bytes);
  upload.bytes += piece.length;
  upload.received++;
  return { received: upload.received };
}

export function consumeUploadChunks(
  userId: number,
  applicationId: number,
  uploadId: string
): Buffer {
  const upload = current(userId);
  if (
    !upload ||
    upload.applicationId !== applicationId ||
    typeof uploadId !== "string" ||
    upload.uploadId !== uploadId.toLowerCase() ||
    upload.received !== upload.total
  )
    invalid();
  discard(userId);
  return upload.buffer.subarray(0, upload.bytes);
}
