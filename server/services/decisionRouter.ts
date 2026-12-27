import { z } from "zod";
import { router, staffProcedure } from "../_core/trpc";
import { decideQuickly, decisionCard, quickDecisionInput } from "./quickDecision";
import { decisionQueue } from "./decisionQueue";
import { announceDecision } from "./announceDecision";
import { requestChanges, requestChangesInput } from "./requestChanges";

/** Fast review. One screen, one tap. */
export const decideRouter = router({
  queue: staffProcedure.input(z.object({}).strict()).query(({ ctx }) => decisionQueue(ctx.user.id)),
  card: staffProcedure.input(z.object({ applicationId: z.number().int().positive() }).strict())
    .query(({ ctx, input }) => decisionCard(ctx.user.id, input.applicationId)),
  act: staffProcedure.input(quickDecisionInput).mutation(async ({ ctx, input }) => {
    const result = await decideQuickly(ctx.user.id, input);
    if (!result.final) return { final: false as const, votes: result.votes, needed: result.needed };
    const announced = await announceDecision(result.app);
    return { final: true as const, votes: result.votes, needed: result.needed, ...announced };
  }),
  requestChanges: staffProcedure.input(requestChangesInput)
    .mutation(({ ctx, input }) => requestChanges(ctx.user.id, input)),
});
