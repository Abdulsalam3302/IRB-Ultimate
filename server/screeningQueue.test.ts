import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApplicationScreeningJob } from "../drizzle/screeningSchema";
import { startScreeningQueue, type ScreeningClaim } from "./services/screeningQueue";

function job(applicationId: number) {
  return { applicationId } as ApplicationScreeningJob;
}

describe("automatic screening queue", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("drains recovered jobs, bounds active cases and refills the first available slot", async () => {
    const due: ScreeningClaim[] = [{ recovered: "human_review_required" }, job(1), job(2), job(3), job(4)];
    const claim = vi.fn(async (_busy: number[]) => due.shift() ?? null);
    const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
    const processJob = vi.fn((j: ApplicationScreeningJob) => gates[j.applicationId - 1].promise);
    const worker = startScreeningQueue(claim, processJob);
    await vi.advanceTimersByTimeAsync(50);
    expect(claim.mock.calls).toEqual([[[]], [[]], [[1]]]);
    expect(processJob.mock.calls).toEqual([[job(1)], [job(2)]]);
    for (let i = 0; i < 50; i++) worker.wake();
    await vi.advanceTimersByTimeAsync(5000);
    expect(claim).toHaveBeenCalledTimes(3);

    gates[1].resolve();
    await vi.advanceTimersByTimeAsync(50);
    expect(claim).toHaveBeenLastCalledWith([1]);
    expect(processJob.mock.calls).toEqual([[job(1)], [job(2)], [job(3)]]);

    const done = vi.fn();
    const stopped = worker.stop().then(done);
    gates[0].resolve();
    worker.wake();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(done).not.toHaveBeenCalled();
    gates[2].resolve();
    await stopped;
    expect(done).toHaveBeenCalledOnce();
    expect(due).toEqual([job(4)]);
  });

  it("backs off on failed claims, wakes on submission and frees a failed task's slot", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const claim = vi.fn(async (_busy: number[]): Promise<ScreeningClaim> => null)
      .mockRejectedValueOnce(new Error("Synthetic database error"));
    const processJob = vi.fn(async () => {}).mockRejectedValueOnce(new Error("Synthetic task error"));
    const worker = startScreeningQueue(claim, processJob);
    await vi.advanceTimersByTimeAsync(9999);
    expect(claim).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(claim).toHaveBeenCalledTimes(2);
    claim.mockResolvedValueOnce(job(1));
    worker.wake();
    await vi.advanceTimersByTimeAsync(50);
    expect(processJob).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Synthetic");
    const attempts = claim.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(claim).toHaveBeenCalledTimes(attempts);
    claim.mockResolvedValueOnce(job(2));
    worker.wake();
    await vi.advanceTimersByTimeAsync(50);
    expect(processJob).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenLastCalledWith([]);
    await worker.stop();
  });

  it("wakes from idle backoff when a new submission arrives during a slow assessment", async () => {
    const slow = Promise.withResolvers<void>();
    const claim = vi.fn(async (_busy: number[]): Promise<ScreeningClaim> => null)
      .mockResolvedValueOnce(job(1));
    const processJob = vi.fn(async () => {}).mockImplementationOnce(() => slow.promise);
    const worker = startScreeningQueue(claim, processJob);
    await vi.advanceTimersByTimeAsync(75_000);
    expect(processJob).toHaveBeenCalledOnce();
    claim.mockResolvedValueOnce(job(2));
    worker.wake();
    await vi.advanceTimersByTimeAsync(50);
    expect(processJob.mock.calls).toEqual([[job(1)], [job(2)]]);
    expect(claim).toHaveBeenLastCalledWith([1]);
    slow.resolve();
    await worker.stop();
  });

  it("waits for a claim in flight at shutdown without starting further claims", async () => {
    const acquired = Promise.withResolvers<ScreeningClaim>();
    const completed = Promise.withResolvers<void>();
    const claim = vi.fn(() => acquired.promise);
    const processJob = vi.fn(() => completed.promise);
    const worker = startScreeningQueue(claim, processJob);
    await vi.advanceTimersByTimeAsync(0);
    const done = vi.fn();
    const stopped = worker.stop().then(done);
    acquired.resolve(job(1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(processJob).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
    completed.resolve();
    await stopped;
    expect(claim).toHaveBeenCalledOnce();
  });
});
