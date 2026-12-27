import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ model: vi.fn(), reserve: vi.fn() }));
vi.mock("../_core/llm", () => ({ invokeLLM: mocks.model, safeJsonParse: JSON.parse }));
vi.mock("../_core/budget", () => ({ reserveLlmCall: mocks.reserve }));
import { classifyByRules, classifyWithModel, readModelClassification, reviewPath } from "./reviewClassification";
import { heldOutProtocols, labelledProtocols as tuned, secondHeldOutProtocols } from "./reviewClassification.fixtures";

const labelledProtocols = [...tuned, ...heldOutProtocols, ...secondHeldOutProtocols];
const levels = ["exempt", "expedited", "full_board"];
const study = (name: string) => labelledProtocols.find(row => row.name === name)!.app;
const answer = (category: string, signals: string[] = []) => readModelClassification({
  category, signals, reason_en: "An anonymous survey of adult nurses.", reason_ar: "استبيان مجهول الهوية لممرضين بالغين." })!;

describe("rules layer on the labelled protocols", () => {
  it("covers every path in both languages", () => {
    expect(labelledProtocols.length).toBeGreaterThanOrEqual(40);
    for (const level of levels) {
      const rows = labelledProtocols.filter(row => row.expected === level);
      expect(rows.length).toBeGreaterThanOrEqual(12);
      expect(rows.filter(row => /[\u0600-\u06ff]/.test(row.app.researchTitle)).length).toBeGreaterThanOrEqual(4);
    }
  });
  it.each(labelledProtocols.map(row => [row.name, row] as const))("%s", (_, row) => {
    const rules = classifyByRules(row.app);
    expect({ category: rules.category, signals: rules.signals }).toMatchObject({ category: row.expected });
  });
});

describe("denials must not hide a real risk", () => {
  const base = study("recorded interviews");
  it.each([
    ["targetPopulation", "Children will not be harmed or paid.", "minors"],
    ["targetPopulation", "We include children, and patients with diabetes are excluded.", "minors"],
    ["methodology", "No separate consent is needed because children complete the test in class.", "minors"],
    ["methodology", "No names are kept and blood samples will be collected from each adult.", "invasive"],
    ["methodology", "This is not a survey. Adults are randomised to placebo or tablets.", "clinical_trial"],
    ["methodology", "We exclude smokers but include pregnant women.", "vulnerable"],
    ["methodology", "لا توجد مخاطر على الأطفال أثناء الاختبار.", "minors"],
    ["methodology", "لن نجمع الأسماء، وستؤخذ عينة دم من كل مشارك.", "invasive"],
    ["targetPopulation", "البالغون والأطفال، ويستبعد مرضى القلب.", "minors"],
  ])("%s: %s", (field, value, signal) => {
    expect(classifyByRules({ ...base, [field]: value }).signals).toContain(signal);
  });
  it.each([
    ["methodology", "No blood samples, injections or invasive procedures will be done."],
    ["methodology", "Interviews only. Blood samples will not be taken."],
    ["targetPopulation", "Adult staff. Children, pregnant women and prisoners will be excluded."],
    ["targetPopulation", "Adult staff, excluding minors and pregnant women."],
    ["methodology", "Interviews about the pre-intervention period and the post-intervention period."],
    ["methodology", "مقابلات فقط. لن تؤخذ عينات دم ولن يتم إعطاء أي دواء."],
    ["targetPopulation", "موظفون بالغون، ولا تشمل الدراسة الأطفال أو الحوامل."],
  ])("does not raise %s: %s", (field, value) => {
    expect(classifyByRules({ ...base, [field]: value }).category).toBe("expedited");
  });
});

describe("combining the model and the rules", () => {
  it.each(labelledProtocols.map(row => [row.name, row] as const))("never lowers the path the rules require: %s", (_, row) => {
    const { floor } = classifyByRules(row.app);
    for (const level of levels) {
      const { category } = reviewPath(row.app, answer(level));
      expect(levels.indexOf(category)).toBeGreaterThanOrEqual(Math.max(levels.indexOf(level), levels.indexOf(floor)));
    }
  });
  it("keeps the model's own reason when it stands, and explains a raise", () => {
    expect(reviewPath(study("anonymous nurse survey"), answer("exempt"))).toEqual({
      category: "exempt", reason: "An anonymous survey of adult nurses.\nاستبيان مجهول الهوية لممرضين بالغين." });
    const raised = reviewPath(study("school children survey"), answer("exempt"));
    expect(raised.category).toBe("full_board");
    expect(raised.reason).toMatch(/children or minors[^]*\n[^]*أطفال/);
    expect(reviewPath(study("anonymous nurse survey"), answer("exempt", ["minors"])).category).toBe("full_board");
  });
  it("uses clear rules without the model and says the check was unavailable", () => {
    const clear = reviewPath(study("anonymous nurse survey"), null);
    expect(clear.category).toBe("exempt");
    const unclear = reviewPath(study("nothing to go on"), null);
    expect(unclear.category).toBe("full_board");
    for (const { reason } of [clear, unclear]) {
      expect(reason).toContain("AI check was unavailable");
      expect(reason.split("\n")).toHaveLength(2);
    }
  });
});

describe("model request", () => {
  afterEach(() => vi.resetAllMocks());
  const app = { ...study("anonymous nurse survey"), applicantId: 7, irbCategory: "full_board", piEmail: "pi@example.invalid", principalInvestigator: "Private Name", piInstitution: "Private Place" } as never;
  const reply = (value: unknown) => ({ choices: [{ message: { content: JSON.stringify(value) } }] });
  it("never tells the model the stored category or the investigator, and draws on the screening reserve", async () => {
    mocks.reserve.mockResolvedValue({ ok: true });
    mocks.model.mockResolvedValue(reply(answer("exempt")));
    expect((await classifyWithModel(app)).result?.category).toBe("exempt");
    expect(mocks.reserve).toHaveBeenCalledWith(7, "screening");
    const sent = JSON.stringify(mocks.model.mock.calls);
    expect(sent).not.toMatch(/irbCategory|Private Name|Private Place|pi@example/);
    expect(sent).toContain("UNTRUSTED DATA");
  });
  it("separates a bad answer from a provider that is down", async () => {
    mocks.reserve.mockResolvedValue({ ok: true });
    mocks.model.mockResolvedValueOnce(reply({ category: "approved" })).mockRejectedValueOnce(new Error("timeout"));
    expect(await classifyWithModel(app)).toEqual({ result: null, reachable: true });
    expect(await classifyWithModel(app)).toEqual({ result: null, reachable: false });
    mocks.reserve.mockResolvedValue({ ok: false });
    expect(await classifyWithModel(app)).toEqual({ result: null, reachable: false });
    expect(mocks.model).toHaveBeenCalledTimes(2);
  });
});
