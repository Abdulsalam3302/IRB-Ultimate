import { expect, it } from "vitest";
import { quietUntil } from "./decisionTiming";

it.each([
  ["2026-10-05T19:59:59Z", null], // 22:59 in Riyadh
  ["2026-10-05T20:00:00Z", "2026-10-06T03:00:00.000Z"], // 23:00
  ["2026-10-05T22:30:00Z", "2026-10-06T03:00:00.000Z"], // 01:30 the next day
  ["2026-10-06T02:59:59Z", "2026-10-06T03:00:00.000Z"], // 05:59
  ["2026-10-06T03:00:00Z", null], // 06:00
])("knows when the Riyadh night at %s ends", (now, end) => {
  expect(quietUntil(new Date(now))?.toISOString() ?? null).toBe(end);
});
