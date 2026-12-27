import { z } from "zod";

// The applicant's affirmative consent is required for the specific saved
// version. Never infer it from a session, a previous version, or an agent.
export const screeningConsent = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    allowAiScreening: z.literal(true),
  })
  .strict();

// The four applicant declarations can be confirmed with the submission itself.
// Only send true after the applicant has read and confirmed all four.
export const submissionConsent = screeningConsent
  .extend({ declarations: z.literal(true).optional() })
  .strict();

export type SubmissionConsent = z.infer<typeof submissionConsent>;
export type ScreeningConsent = z.infer<typeof screeningConsent>;
