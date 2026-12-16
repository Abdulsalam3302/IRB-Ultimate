import { describe, it, expect } from "vitest";
import { committeeVote } from "./committeeVote";

describe("Committee vote recorded from signed minutes", () => {
  const base = { roster: 7, attending: 4, supporting: 3, chairOrDelegatePresent: true, castingVoteForDecision: false };
  it("accepts an attending majority or a recorded casting vote in a tie", () => {
    expect(committeeVote.parse(base)).toEqual(base);
    expect(committeeVote.safeParse({...base, supporting:2, castingVoteForDecision:true}).success).toBe(true);
  });
  it.each([{roster:4}, {roster:8}, {attending:8}, {supporting:5}, {supporting:2}, {chairOrDelegatePresent:false},
    {castingVoteForDecision:true}, {supporting:1,castingVoteForDecision:true}, {supporting:2.5}])("rejects inconsistent or insufficient vote %o", patch => {
    expect(committeeVote.safeParse({...base,...patch}).success).toBe(false);
  });
});
