// Narrow type for the shared worker health protocol bundled with the backend.
declare module "*scripts/scanner-worker-core.mjs" {
  export function engineHealth(
    config: { host: string; port: number; engine: string },
    signal?: AbortSignal
  ): Promise<{ engine: string; signatureAt: number; signatureVersion: number }>;
}
