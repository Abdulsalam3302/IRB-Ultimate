import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendUploadChunk, consumeUploadChunks } from "./uploadChunks";

const full = "A".repeat(2_097_152);
const start = () => ({
  uploadId: randomUUID(),
  applicationId: 10,
  index: 0,
  total: 2,
  fileData: full,
});

describe("temporary upload chunks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("assembles the exact bytes once and releases the timer", () => {
    const input = start();
    const consume = () => consumeUploadChunks(1, 10, input.uploadId);
    expect(appendUploadChunk(1, input)).toEqual({ received: 1 });
    expect(consume).toThrow();
    expect(
      appendUploadChunk(1, { ...input, index: 1, fileData: "/w==" })
    ).toEqual({ received: 2 });
    const result = consume();
    expect(result.length).toBe(1_572_865);
    expect(result.subarray(0, -1).equals(Buffer.alloc(1_572_864))).toBe(true);
    expect(result.at(-1)).toBe(255);
    expect(vi.getTimerCount()).toBe(0);
    expect(consume).toThrow();
  });

  it("accepts exactly 15 MiB in ten ordered chunks", () => {
    const input = { ...start(), total: 10 };
    for (let index = 0; index < 10; index++) {
      expect(appendUploadChunk(1, { ...input, index }).received).toBe(
        index + 1
      );
    }
    expect(consumeUploadChunks(1, 10, input.uploadId).length).toBe(
      15 * 1024 * 1024
    );
  });

  it("rejects malformed identities, sizes, boundaries and noncanonical base64", () => {
    const input = start();
    for (const change of [
      { applicationId: 0 },
      { uploadId: "bad-id" },
      { index: -1 },
      { index: 2 },
      { index: 0.5 },
      { total: 0 },
      { total: 11 },
      { total: 1.5 },
      { fileData: "AAAA" },
      { fileData: full.slice(0, -4) + "AA==" },
      ...["", "YQ", "YQ\n=", "YR==", "!!!!", "_w==", full + "AAAA"].map(
        fileData => ({ fileData, total: 1 })
      ),
    ]) {
      expect(() => appendUploadChunk(1, { ...input, ...change })).toThrow(
        expect.objectContaining({ code: "BAD_REQUEST" })
      );
    }
    expect(() => appendUploadChunk(0, input)).toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("binds the upload to one account and application throughout", () => {
    const input = start();
    appendUploadChunk(1, input);
    const last = { ...input, index: 1, fileData: "YQ==" };
    expect(() => appendUploadChunk(2, input)).toThrow();
    expect(() => appendUploadChunk(2, last)).toThrow();
    expect(() =>
      appendUploadChunk(1, { ...input, applicationId: 20 })
    ).toThrow();
    expect(() =>
      appendUploadChunk(1, { ...last, applicationId: 20 })
    ).toThrow();
    appendUploadChunk(1, last);
    expect(() => consumeUploadChunks(2, 10, input.uploadId)).toThrow();
    expect(() => consumeUploadChunks(1, 20, input.uploadId)).toThrow();
    expect(consumeUploadChunks(1, 10, input.uploadId).at(-1)).toBe(97);
  });

  it("rejects missing, skipped, duplicate or conflicting pieces", () => {
    const input = { ...start(), total: 3 };
    const second = { ...input, index: 1 };
    expect(() => appendUploadChunk(1, second)).toThrow();
    appendUploadChunk(1, input);
    expect(() => appendUploadChunk(1, input)).toThrow();
    expect(() => appendUploadChunk(1, { ...input, index: 2 })).toThrow();
    expect(() => appendUploadChunk(1, { ...second, total: 2 })).toThrow();
    expect(() =>
      appendUploadChunk(1, { ...second, uploadId: randomUUID() })
    ).toThrow();
    appendUploadChunk(1, second);
    expect(() => appendUploadChunk(1, second)).toThrow();
    expect(appendUploadChunk(1, { ...input, index: 2 }).received).toBe(3);
  });

  it("replaces only the same user's pending upload on a fresh start", () => {
    const first = start();
    const next = { ...start(), applicationId: 20, total: 1, fileData: "Yg==" };
    appendUploadChunk(1, first);
    appendUploadChunk(1, next);
    expect(vi.getTimerCount()).toBe(1);
    expect(() => appendUploadChunk(1, { ...first, index: 1 })).toThrow();
    expect(consumeUploadChunks(1, 20, next.uploadId).toString()).toBe("b");
  });

  it("refuses excess reservations and recovers on consumption and expiry", () => {
    const first = { ...start(), total: 1, fileData: "YQ==" };
    appendUploadChunk(1, first);
    for (const userId of [2, 3, 4]) {
      appendUploadChunk(userId, { ...start(), total: 10 });
    }
    const pending = { ...start(), total: 10 };
    expect(() => appendUploadChunk(5, pending)).toThrow(
      expect.objectContaining({ code: "SERVICE_UNAVAILABLE" })
    );
    consumeUploadChunks(1, 10, first.uploadId);
    appendUploadChunk(5, pending);
    expect(vi.getTimerCount()).toBe(4);
    vi.advanceTimersByTime(5 * 60_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(() => appendUploadChunk(5, { ...pending, index: 1 })).toThrow();
    expect(appendUploadChunk(1, first).received).toBe(1);
  });

  it("rejects expired complete uploads even if the timer is delayed", () => {
    const input = { ...start(), total: 1, fileData: "YQ==" };
    appendUploadChunk(1, input);
    appendUploadChunk(2, { ...input, uploadId: randomUUID() });
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(() => consumeUploadChunks(1, 10, input.uploadId)).toThrow();
    appendUploadChunk(3, { ...input, uploadId: randomUUID() });
    expect(vi.getTimerCount()).toBe(1);
  });
});
