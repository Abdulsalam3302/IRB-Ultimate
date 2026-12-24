import type { ApplicationScreeningJob } from "../../drizzle/screeningSchema";
import { startAdaptivePoller, type AdaptivePoller } from "../_core/adaptivePoller";

export type ScreeningClaim = ApplicationScreeningJob | { recovered: string } | null;
const MAX_ACTIVE_SCREENINGS = 2;

/** Keep one idle poller and serialize SQL claims. Overlap separate applications,
 * never the ordered provider calls and checkpoints within an application. */
export function startScreeningQueue(
  claim: (busyApplicationIds: number[]) => Promise<ScreeningClaim>,
  processJob: (job: ApplicationScreeningJob) => Promise<unknown>,
): AdaptivePoller {
  const active = new Map<number, Promise<void>>();
  const reportFailure = () => console.warn("[submission-screening] Processing unavailable; durable jobs retained");
  let stopping = false;
  const poller: AdaptivePoller = startAdaptivePoller({
    minMs: 5000, maxMs: 60_000,
    run: async () => {
      if (stopping || active.size >= MAX_ACTIVE_SCREENINGS) return false;
      const job = await claim([...active.keys()]);
      if (!job) return false;
      if (!("recovered" in job)) {
        const task = Promise.resolve()
          .then(() => processJob(job))
          .then(() => poller.wake(), reportFailure)
          .finally(() => active.delete(job.applicationId));
        active.set(job.applicationId, task);
      }
      // A recovered lease also represents progress. Drain due work immediately
      // but preserve normal backoff on empty or failed claims.
      if (active.size < MAX_ACTIVE_SCREENINGS) poller.wake();
      return true;
    },
    onError: reportFailure,
  });
  return {
    wake: poller.wake,
    async stop() {
      stopping = true;
      // A claim already in flight can still acquire a lease during shutdown.
      await poller.stop();
      await Promise.all(active.values());
    },
  };
}
