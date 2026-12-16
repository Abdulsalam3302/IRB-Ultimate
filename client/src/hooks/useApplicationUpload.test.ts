import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplicationUploader } from "./useApplicationUpload";

const MiB = 1024 * 1024;
const saved = {
  url: "/api/irb/files/1",
  fileKey: "test",
  scanStatus: "clean",
} as const;
type UploadChunk = Parameters<typeof createApplicationUploader>[1];

// Vitest runs in Node, which provides File but no browser FileReader.
beforeEach(() => {
  vi.stubGlobal(
    "FileReader",
    class {
      result = "";
      onload!: () => void;
      async readAsDataURL(file: File) {
        const encoded = Buffer.from(await file.arrayBuffer()).toString(
          "base64"
        );
        this.result = `data:${file.type};base64,${encoded}`;
        this.onload();
      }
    }
  );
});
afterEach(() => vi.unstubAllGlobals());

function fixture(size: number) {
  const bytes = Buffer.alloc(size, "test document");
  const file = new File([bytes], "protocol.txt", { type: "text/plain" });
  const chunk = vi.fn<UploadChunk>(async ({ index }) => ({
    received: index + 1,
  }));
  const finish = vi.fn().mockResolvedValue(saved);
  const upload = createApplicationUploader(42, chunk, finish);
  return { file, bytes, chunk, finish, upload };
}

describe("application file transfer", () => {
  it("keeps files up to 2 MiB in a single request with all original fields", async () => {
    const { file, bytes, chunk, finish, upload } = fixture(2 * MiB);
    await expect(upload(file, "questionnaire")).resolves.toBe(saved);
    expect(chunk).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledExactlyOnceWith({
      applicationId: 42,
      fileName: file.name,
      category: "questionnaire",
      contentType: file.type,
      fileData: bytes.toString("base64"),
    });
  });

  it.each([
    [2 * MiB + 1, 2],
    [15 * MiB, 10],
  ])(
    "sends %i bytes in %i ordered pieces, then finalizes with metadata only",
    async (size, total) => {
      const { file, bytes, chunk, finish, upload } = fixture(size);
      const pieces: string[] = [];
      let uploadId = "";
      chunk.mockImplementation(async input => {
        const index = pieces.length;
        if (!index) uploadId = input.uploadId;
        expect(uploadId).toMatch(/^[\da-f-]{36}$/);
        expect(input).toMatchObject({
          applicationId: 42,
          uploadId,
          index,
          total,
        });
        expect(input.fileData.length).toBeLessThanOrEqual(2_097_152);
        if (index < total - 1) expect(input.fileData.length).toBe(2_097_152);
        await Promise.resolve();
        pieces.push(input.fileData);
        return { received: index + 1 };
      });
      await expect(upload(file, "supplementary")).resolves.toBe(saved);
      expect(pieces).toHaveLength(total);
      expect(pieces.join("")).toBe(bytes.toString("base64"));
      expect(finish).toHaveBeenCalledExactlyOnceWith({
        applicationId: 42,
        fileName: file.name,
        category: "supplementary",
        contentType: file.type,
        fileData: "",
        uploadId,
      });
    }
  );

  it.each([0, 15 * MiB + 1])(
    "rejects invalid size %i before any request",
    async size => {
      const { file, chunk, finish, upload } = fixture(size);
      await expect(upload(file, "nbce_certificate")).rejects.toThrow("15 MB");
      expect(chunk).not.toHaveBeenCalled();
      expect(finish).not.toHaveBeenCalled();
    }
  );

  it("stops on a failed request or incorrect acknowledgement without finalizing", async () => {
    const { file, chunk, finish, upload } = fixture(4 * MiB);
    chunk.mockRejectedValueOnce(new Error("Interrupted"));
    await expect(upload(file, "rejection_file")).rejects.toThrow("Interrupted");
    chunk.mockResolvedValueOnce({ received: 0 });
    await expect(upload(file, "rejection_file")).rejects.toThrow(
      "Upload interrupted"
    );
    expect(chunk).toHaveBeenCalledTimes(2);
    expect(chunk.mock.calls[0][0].uploadId).not.toBe(
      chunk.mock.calls[1][0].uploadId
    );
    expect(finish).not.toHaveBeenCalled();
  });
});
