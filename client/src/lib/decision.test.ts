import { afterEach, describe, expect, it, vi } from "vitest";
import { addReason, approveLabel, changeReasons, decisionProblem, elapsed, minutesWaiting, noteCount, openNotes, rejectReasons, savedSigner, saveSigner, uncertain } from "./decision";

type Card = Parameters<typeof approveLabel>[0];
const note = { pass: "standards", domain: "privacy", signal: "clarify", finding: "f", action: "a" } as Card["concerns"][number];
const flag = { id: "no_placeholders", titleEn: "Unfinished text", titleAr: "نص غير مكتمل" } as Card["attention"][number];
const card = (over: Partial<Card> = {}): Card => ({ level: "administrator", route: "standard", attention: [], concerns: [], ...over });
afterEach(() => vi.unstubAllGlobals());

describe("what the approve button says", () => {
  it("is plain only for a finished, clean check", () => {
    expect(approveLabel(card(), false)).toEqual({ label: "Approve", acknowledged: false });
    expect(approveLabel(card({ level: "member" }), true)).toEqual({ label: "أوصي بالموافقة", acknowledged: false });
  });
  it.each([
    [card({ route: "attention", concerns: [note, note], attention: [flag] }), "Approve with 3 open AI notes"],
    [card({ route: "attention", concerns: [note], level: "senior" }), "Approve with 1 open AI note"],
    [card({ route: "attention" }), "Approve with an unclear AI check"],
    [card({ route: "pending" }), "Approve before the AI check ends"],
    [card({ route: "blocked" }), "Approve without an AI check"],
    // A note beside a clean route is still named.
    [card({ concerns: [note] }), "Approve with 1 open AI note"],
    [card({ route: "blocked", level: "member" }), "Recommend approval without an AI check"],
  ])("names what the AI left open, and only then acknowledges it (case %#)", (value, label) => {
    expect(approveLabel(value, false)).toEqual({ label, acknowledged: true });
    expect(approveLabel(value, true).acknowledged).toBe(true);
  });
  it("counts notes with correct Arabic number forms", () => {
    expect([1, 2, 3, 11, 103].map(count => noteCount(count, true))).toEqual(
      ["ملاحظة آلية واحدة", "ملاحظتين آليتين", "3 ملاحظات آلية", "11 ملاحظة آلية", "103 ملاحظات آلية"]);
  });
  it("lists serious notes first and drops none", () => {
    const notes = openNotes({ attention: [flag], concerns: [note, { ...note, domain: "ethics", signal: "red_flag" }] as Card["concerns"] }, false);
    expect(notes.map(item => [item.title, item.serious])).toEqual([["Consent and risk", true], ["Data protection", false], ["Unfinished text", false]]);
  });
});

describe("waiting time", () => {
  it("never invents a time from a missing or future date", () => {
    expect([null, "nonsense", new Date(2000)].map(value => minutesWaiting(value, 1000))).toEqual([null, null, null]);
    expect(minutesWaiting(new Date(0), 141 * 60_000)).toBe(141);
  });
  it("reads as two units at most", () => {
    expect([0, 45, 60, 141, 1440, 1700].map(value => elapsed(value, false))).toEqual(["Under a minute", "45 mins", "1 hr", "2 hrs 21 mins", "1 day", "1 day 4 hrs"]);
  });
});

describe("ready reasons", () => {
  it("offers five of each, long enough to send in both languages", () => {
    for (const list of [rejectReasons, changeReasons]) {
      expect(list).toHaveLength(5);
      for (const { text } of list) for (const sentence of text) expect(sentence.length).toBeGreaterThanOrEqual(10);
    }
  });
  it("adds a sentence once and never past the limit", () => {
    expect(addReason("", "One.", 50)).toBe("One.");
    expect(addReason("One.", "Two.", 50)).toBe("One.\nTwo.");
    expect(addReason("One.\nTwo.", "One.", 50)).toBe("One.\nTwo.");
    expect(addReason("One.", "Two.", 6)).toBe("One.");
  });
});

describe("the signer name on this device", () => {
  it("is remembered per account and never follows a person into another account", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
    saveSigner(7, "  Dr Mona ");
    expect(savedSigner(7, "Research Office")).toBe("Dr Mona");
    expect(savedSigner(8, "Dr Omar")).toBe("Dr Omar");
    saveSigner(7, " ");
    expect(savedSigner(7, "Research Office")).toBe("Research Office");
  });
  it("still works when storage is blocked", () => {
    vi.stubGlobal("localStorage", { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    expect(() => saveSigner(7, "x")).not.toThrow();
    expect(savedSigner(7, "Dr Omar")).toBe("Dr Omar");
  });
});

describe("problems", () => {
  it("treats a lost reply as unconfirmed, never as a refusal", () => {
    for (const error of [{ message: "x" }, { message: "x", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } }]) {
      expect(uncertain(error)).toBe(true);
      expect(decisionProblem(error, false)).toContain("could not confirm");
    }
    expect(uncertain({ message: "x", data: { code: "CONFLICT", httpStatus: 409 } })).toBe(false);
  });
  it("explains refusals plainly in both languages", () => {
    const listed = { message: "You are listed on this study. Another person must decide.", data: { code: "FORBIDDEN", httpStatus: 403 } };
    expect(decisionProblem(listed, true)).toContain("يجب أن يقرر شخص آخر");
    expect(decisionProblem({ message: "raw server text", data: { code: "BAD_REQUEST", httpStatus: 400 } }, true)).not.toContain("raw");
  });
});
