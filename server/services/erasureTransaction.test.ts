import { expect, it, vi } from "vitest";
import { runErasureTransaction } from "./erasureTransaction";

const conflict = (code = "ER_CHECKREAD", errno = 1020) => new Error("query failed", {
  cause: Object.assign(new Error("write conflict"), { code, errno }),
});

it("restarts a rolled back erasure on a concurrent record change", async () => {
  const run = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValueOnce({ queued: 1 });
  await expect(runErasureTransaction(run)).resolves.toEqual({ queued: 1 });
  expect(run).toHaveBeenCalledTimes(2);
});

it("bounds retries during persistent transaction contention", async () => {
  const err = conflict("ER_LOCK_DEADLOCK", 1213);
  const run = vi.fn().mockRejectedValue(err);
  await expect(runErasureTransaction(run)).rejects.toBe(err);
  expect(run).toHaveBeenCalledTimes(3);
});

it("never replays unknown failures, authorization errors or ambiguous commit outcomes", async () => {
  for (const error of [new Error("denied"), conflict("ECONNRESET", 1020), conflict("ER_CHECKREAD", 0)]) {
    const run = vi.fn().mockRejectedValue(error);
    await expect(runErasureTransaction(run)).rejects.toBe(error);
    expect(run).toHaveBeenCalledOnce();
  }
});
