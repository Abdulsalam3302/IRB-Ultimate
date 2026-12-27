import type { IrbCategory } from "./types";

/** How a decision was actually taken. Shown to staff, on the certificate and
 * in the register, so an institution or NCBE can see it at a glance. */
export const DECISION_ROUTES = {
  administrator: ["Direct decision by one authorized administrator", "قرار مباشر من مسؤول مخوّل واحد"],
  senior: ["Direct decision by one senior committee member", "قرار مباشر من عضو لجنة أول واحد"],
  two_members: ["Agreement of two committee members", "اتفاق عضوين من اللجنة"],
  committee_minutes: ["Recorded from signed committee minutes", "مسجّل من محضر اللجنة الموقّع"],
  expedited_review: ["Expedited review by an authorized signer", "مراجعة معجّلة من مفوّض بالتوقيع"],
} as const;
export type DecisionRoute = keyof typeof DECISION_ROUTES;
export function decisionRouteLabel(value: string | null | undefined, ar = false) {
  return value && Object.hasOwn(DECISION_ROUTES, value) ? DECISION_ROUTES[value as DecisionRoute][ar ? 1 : 0] : null;
}

/** Two matching votes settle an application. */
export const votesToDecide = 2;

/** The path used for display and for the final record. */
export function effectiveCategory(app: { aiCategory?: IrbCategory | null; irbCategory?: IrbCategory | null }): IrbCategory {
  return app.aiCategory ?? app.irbCategory ?? "full_board";
}
