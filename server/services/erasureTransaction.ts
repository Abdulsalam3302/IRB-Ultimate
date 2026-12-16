import { setTimeout as wait } from "node:timers/promises";

// A failed statement can sit under Drizzle's query wrapper. Only retry
// known write conflicts after the whole transaction has rolled back.
// Network and commit errors may have ambiguous outcomes and must surface.
function isWriteConflict(error: unknown) {
  let candidate = error;
  for (let depth = 0; candidate instanceof Error && depth < 3; depth++) {
    const { code, errno } = candidate as Error & { code?: string; errno?: number };
    if ((code === "ER_CHECKREAD" && errno === 1020) ||
        (code === "ER_LOCK_DEADLOCK" && errno === 1213)) return true;
    candidate = candidate.cause;
  }
  return false;
}

export async function runErasureTransaction<T>(transaction: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction();
    } catch (error) {
      if (attempt >= 2 || !isWriteConflict(error)) throw error;
      await wait(30 * (attempt + 1) + Math.floor(Math.random() * 30));
    }
  }
}
