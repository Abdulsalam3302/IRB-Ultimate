import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { readUploadBase64 } from "@/lib/files";
import { trpc } from "@/lib/trpc";

type Inputs = inferRouterInputs<AppRouter>["application"];
type Outputs = inferRouterOutputs<AppRouter>["application"];
type Category = NonNullable<Inputs["uploadFile"]["category"]>;
const DIRECT_UPLOAD_BYTES = 2 * 1024 * 1024;
const CHUNK_BASE64_CHARS = 2 * 1024 * 1024;

export function createApplicationUploader(
  applicationId: number,
  uploadChunk: (
    input: Inputs["uploadChunk"]
  ) => Promise<Outputs["uploadChunk"]>,
  uploadFile: (input: Inputs["uploadFile"]) => Promise<Outputs["uploadFile"]>
) {
  return async (file: File, category: Category) => {
    const fileData = await readUploadBase64(file);
    const metadata = {
      applicationId,
      category,
      fileName: file.name,
      contentType: file.type,
    };
    if (file.size <= DIRECT_UPLOAD_BYTES)
      return uploadFile({ ...metadata, fileData });

    // Await each piece separately so tRPC cannot batch them into one large request.
    const uploadId = crypto.randomUUID();
    const total = Math.ceil(fileData.length / CHUNK_BASE64_CHARS);
    for (let index = 0; index < total; index++) {
      const start = index * CHUNK_BASE64_CHARS;
      const { received } = await uploadChunk({
        applicationId,
        uploadId,
        index,
        total,
        fileData: fileData.slice(start, start + CHUNK_BASE64_CHARS),
      });
      if (received !== index + 1) throw new Error("Upload interrupted");
    }
    return uploadFile({ ...metadata, uploadId, fileData: "" });
  };
}

export function useApplicationUpload(applicationId: number) {
  // Release previous mutation payloads promptly during multi-file uploads.
  const chunk = trpc.application.uploadChunk.useMutation({ gcTime: 0 });
  const file = trpc.application.uploadFile.useMutation({ gcTime: 0 });
  return createApplicationUploader(
    applicationId,
    chunk.mutateAsync,
    file.mutateAsync
  );
}
