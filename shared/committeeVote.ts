import { z } from "zod";

// Record the signed minutes, never infer a committee meeting from online
// reviewer recommendations. Articles 10.9 and 10.12 of the NCBE regulations.
export const committeeVote = z.object({
  roster: z.number().int().min(5).max(10000),
  attending: z.number().int().positive().max(10000),
  supporting: z.number().int().nonnegative().max(10000),
  chairOrDelegatePresent: z.literal(true),
  castingVoteForDecision: z.boolean(),
}).strict().refine(v =>
  v.attending <= v.roster && 2 * v.attending > v.roster &&
  v.supporting <= v.attending &&
  (v.castingVoteForDecision ? 2 * v.supporting === v.attending : 2 * v.supporting > v.attending),
  "Verify quorum and the majority in the signed minutes. A casting vote is valid only for a tie."
);

export type CommitteeVote = z.infer<typeof committeeVote>;
