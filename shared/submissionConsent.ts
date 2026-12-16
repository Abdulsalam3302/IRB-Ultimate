import { z } from "zod";

// The applicant's affirmative consent is required for the specific saved
// version. Never infer it from a session, a previous version, or an agent.
export const screeningConsent = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    allowAiScreening: z.literal(true),
  })
  .strict();

export type ScreeningConsent = z.infer<typeof screeningConsent>;
