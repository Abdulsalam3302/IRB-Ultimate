import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./_core/env", () => ({ ENV: { isProduction: true, llmApiKey: "unit-test-key", llmApiUrl: "https://provider.example/v1", llmModel: "test-model", llmProvider: "openai", llmMaxTokens: 8192, llmFastMaxTokens: 4096, llmTimeoutMs: 1000 } }));
vi.mock("./_core/ssrfGuard", () => ({ assertSafeEgress: async (value: string) => new URL(value) }));
import { safeJsonParse } from "./_core/llm";
import { containsChatIdentifier, protectModelText } from "./_core/modelPrivacy";
let invokeLLM: typeof import("./_core/llm").invokeLLM;
beforeEach(async () => {
  vi.resetModules(); // Each test starts with an independent process cooldown.
  ({ invokeLLM } = await import("./_core/llm"));
});
const params = { messages: [{ role: "user" as const, content: "Synthetic protocol only" }] };
afterEach(() => vi.unstubAllGlobals());

describe("LLM transport and incomplete evidence", () => {
  it("does not repair truncated assessment into an approval", () => {
    expect(safeJsonParse('{"passed":true,"score":100')).toEqual({});
  });
  it("withholds identified records and scrubs contact details before transport", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] })));
    vi.stubGlobal("fetch", fetcher);
    for (const content of [
      '{"MRN":"123456"}', "رقم الملف الطبي: ١٢٣٤",
      '{"passportNumber":"AB123456"}', "رقم جواز السفر: X١٢٣٤٥٦",
      "Mobile: (202) 555-0118", "Phone: +1.202.555.0118", "رقم الهاتف: ٢٠٢ ٥٥٥ ٠١١٨",
    ]) {
      await expect(invokeLLM({ messages: [{ role: "user", content }] })).rejects.toThrow("identifying information");
    }
    expect(fetcher).not.toHaveBeenCalled();
    await invokeLLM({ messages: [{ role: "user", content: "Contact test@example.org or +966512345678 password=example" }] });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.body)).not.toMatch(/test@example|966512345678|password=example/);
  });
  it.each([
    "+1 (202) 555-0118", "00 44 20 7946 0000", "+33 1 23 45 67 89",
    "+٩٦٦ ٥١ ٢٣٤ ٥٦٧٨", "۰۰۴۴ ۲۰ ۷۹۴۶ ۰۰۰۰", "0551234567", "٠٥٥ ١٢٣ ٤٥٦٧",
  ])("withholds phone details from chat and redacts them before transport (%s)", phone => {
    const content = JSON.stringify({ contact: phone });
    expect(containsChatIdentifier(content)).toBe(true);
    expect(JSON.parse(protectModelText(content))).toEqual({ contact: "[phone removed]" });
  });
  it("leaves study counts, dates and measurements intact", () => {
    const content = "Population 123456789. Years 2020–2024. p = 0.0001234567, p = 0.0512345678, change +0.23456789, CI 0.05–0.10, n = ١٢٣٤٥٦٧٨٩.";
    expect(containsChatIdentifier(content)).toBe(false);
    expect(protectModelText(content)).toBe(content);
  });
  it("bounds deep completion tokens and normalizes an existing /v1 base", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] })));
    vi.stubGlobal("fetch", fetcher);
    await invokeLLM({ ...params, profile: "deep", maxTokens: 1_000_000 });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://provider.example/v1/chat/completions");
    expect(JSON.parse(String(init.body)).max_tokens).toBe(8192);
    expect(init.redirect).toBe("error");
  });
  it.each([
    ["MiniMax-M3", "fast", "disabled", undefined],
    ["MiniMax-M3", "deep", "adaptive", undefined],
    ["MiniMax-M3.1-Flash", "fast", "adaptive", "low"],
    ["MiniMax-M3.1-Flash", "deep", "adaptive", "high"],
    ["MiniMax-M4", "fast", "adaptive", "low"],
    ["MiniMax-M4", "deep", "adaptive", "high"],
  ] as const)("sends compatible bounded options for %s %s", async (model, profile, thinking, effort) => {
    const fetcher = vi.fn(async () => Response.json({ choices: [{ message: { content: "OK" } }] }));
    vi.stubGlobal("fetch", fetcher);
    await invokeLLM({ ...params, model, profile, maxTokens: 256 });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    expect(payload).toMatchObject({ model, max_completion_tokens: 256, thinking: { type: thinking } });
    expect(payload).not.toHaveProperty("max_tokens");
    expect(payload.reasoning_effort).toBe(effort);
  });
  it.each([["api.minimax.io", " (HTTP 402)"], ["provider.example", ""]])(
    "limits the inactive subscription code to its issuing provider at %s", async (host, suffix) => {
      const response = Response.json({ base_resp: { status_code: 2062 } });
      Object.defineProperty(response, "url", { value: `https://${host}/v1/chat/completions` });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      await expect(invokeLLM(params)).rejects.toThrow(new Error("LLM provider unavailable" + suffix));
    }
  );
  it.each([401, 402, 429])("shares HTTP %i cooldown between chat and assessment without exposing errors", async (status) => {
    const fetcher = vi.fn(async () => new Response("echoed secret patient record", { status }));
    vi.stubGlobal("fetch", fetcher);
    const expected = new Error(`LLM provider unavailable (HTTP ${status})`);
    await expect(invokeLLM(params)).rejects.toThrow(expected);
    await expect(invokeLLM({ ...params, profile: "deep" })).rejects.toThrow(expected);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    [{ error: { type: "insufficient_balance_error", message: "private" } }, " (HTTP 402)"],
    [{ error: { code: "invalid_api_key", message: "private" } }, " (HTTP 401)"],
    [{ error: { type: "rate_limit_error", message: "private" } }, " (HTTP 429)"],
    [{ base_resp: { status_code: 9999, status_msg: "private" } }, ""],
    [{ error: { message: "private HTTP 402" } }, ""],
  ] as const)("rejects an HTTP 200 failure envelope with convincing scores %j", async (failure, suffix) => {
    const fetcher = vi.fn(async () => Response.json({
      ...failure, choices: [{ message: { content: '{"passed":true,"score":100}' } }],
    }));
    vi.stubGlobal("fetch", fetcher);
    const expected = new Error("LLM provider unavailable" + suffix);
    await expect(invokeLLM(params)).rejects.toThrow(expected);
    await expect(invokeLLM(params)).rejects.toThrow(expected);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("accepts a successful MiniMax envelope", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      base_resp: { status_code: 0 }, choices: [{ message: { content: "OK" } }],
    })));
    await expect(invokeLLM(params)).resolves.toMatchObject({ choices: [{ message: { content: "OK" } }] });
  });
  it("redacts raw transport errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private account and URL")));
    await expect(invokeLLM(params)).rejects.toThrow(/^LLM transport unavailable$/);
  });
  it("rejects truncated completions", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"passed":true' }, finish_reason: "length" }] }))));
    await expect(invokeLLM(params)).rejects.toThrow("incomplete");
  });
  it("rejects oversized input before sending any data", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(invokeLLM({ messages: [{ role: "user", content: "x".repeat(128_001) }] })).rejects.toThrow("context size");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("pauses failed billing calls for one minute without exposing provider data, then recovers", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      const fetcher = vi.fn()
        .mockResolvedValueOnce(new Response("private upstream details", { status: 402 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:"OK"}}]})));
      vi.stubGlobal("fetch",fetcher);
      await expect(invokeLLM(params)).rejects.toThrow(/^LLM provider unavailable \(HTTP 402\)$/);
      clock.mockReturnValue(60000);
      await expect(invokeLLM(params)).rejects.toThrow("HTTP 402");
      expect(fetcher).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(61001);
      await expect(invokeLLM(params)).resolves.toMatchObject({choices:[{message:{content:"OK"}}]});
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { clock.mockRestore(); }
  });
});
