import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const { direct, status, invoke, budget } = vi.hoisted(() => ({ direct: vi.fn(), status: vi.fn(), invoke: vi.fn(), budget: vi.fn() }));
vi.mock("./_core/env", () => ({ ENV: { isProduction: true, ownerOpenId: "native:scanner-owner", llmApiKey: "synthetic", llmApiUrl: "https://example.invalid", llmModel: "synthetic-model" } }));
vi.mock("./services/directScanner", () => ({ verifyPrivateScanner: direct }));
vi.mock("./services/remoteScanner", () => ({ remoteScannerStatus: status }));
vi.mock("./_core/llm", () => ({ invokeLLM: invoke }));
vi.mock("./_core/budget", () => ({ reserveLlmCall: budget, inspectLlmBudget: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn() }));
vi.mock("./aiReview", () => ({ describeAiOutage: vi.fn() }));
import { systemRouter } from "./_core/systemRouter";

const syntheticToken = "a".repeat(64);
function context(openId = "native:scanner-owner", role = "admin"): TrpcContext {
  return { user: { id: 1, openId, role, authLevel: "aal1" }, req: {}, res: {} } as TrpcContext;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STAFF_MFA_REQUIRED", "true");
  vi.stubEnv("UPLOAD_SCANNER_MODE", "remote");
  vi.stubEnv("UPLOAD_SCAN_REQUIRED", "true");
  vi.stubEnv("SCANNER_WORKER_TOKENS", JSON.stringify({ primary: syntheticToken }));
  vi.stubEnv("CLAMAV_HOST", "");
  vi.stubEnv("CLAMAV_FALLBACK_HOST", "");
  status.mockReturnValue({ connected: 2, available: 2, active: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe("owner scanner-status snapshot", () => {
  it.each([
    ["native:secondary-admin", "admin"],
    ["native:scanner-owner", "user"],
  ])("rejects unauthorized subject %s with role %s before reading the broker", async (openId, role) => {
    await expect(systemRouter.createCaller(context(openId, role)).scannerStatus()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(status).not.toHaveBeenCalled();
  });

  it("rejects anonymous access before reading the broker", async () => {
    await expect(systemRouter.createCaller({ ...context(), user: null }).scannerStatus()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(status).not.toHaveBeenCalled();
  });

  it.each([
    [{ connected: 2, available: 2, active: 0 }, "ready"],
    [{ connected: 2, available: 1, active: 1 }, "ready"],
    [{ connected: 2, available: 0, active: 2 }, "busy"],
    [{ connected: 2, available: 0, active: 1 }, "unavailable"],
    [{ connected: 0, available: 0, active: 0 }, "unavailable"],
  ])("reports actual broker counts %j as %s without a provider probe", async (counts, state) => {
    status.mockReturnValue(counts);
    const before = Date.now();
    const result = await systemRouter.createCaller(context()).scannerStatus();
    expect(result).toMatchObject({ ...counts, state, configured: true, required: true, mode: "remote" });
    expect(Date.parse(result.checkedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(result.checkedAt)).toBeLessThanOrEqual(Date.now());
    expect(JSON.stringify(result)).not.toContain(syntheticToken);
    expect(invoke).not.toHaveBeenCalled();
    expect(budget).not.toHaveBeenCalled();
  });

  it("does not imply uploads are scanned when the policy disables scanning", async () => {
    vi.stubEnv("UPLOAD_SCAN_REQUIRED", "false");
    await expect(systemRouter.createCaller(context()).scannerStatus()).resolves.toMatchObject({ state: "disabled", required: false, available: 2 });
  });

  it("reports missing remote configuration separately from live worker availability", async () => {
    vi.stubEnv("SCANNER_WORKER_TOKENS", "");
    status.mockReturnValue({ connected: 0, available: 0, active: 0 });
    await expect(systemRouter.createCaller(context()).scannerStatus()).resolves.toMatchObject({ state: "not_configured", configured: false, available: 0 });
  });

  it("checks direct engine freshness without claiming to know active worker counts", async () => {
    vi.stubEnv("UPLOAD_SCANNER_MODE", "clamav");
    vi.stubEnv("CLAMAV_HOST", "private-daemon");
    direct.mockRejectedValueOnce(new Error("private-daemon diagnostic"));
    await expect(systemRouter.createCaller(context()).scannerStatus()).resolves.toMatchObject({ state: "unavailable", directHealthy: 0, directChecked: 1 });
    vi.stubEnv("CLAMAV_FALLBACK_HOST", "standby");
    direct.mockRejectedValueOnce(new Error("private-daemon diagnostic")).mockResolvedValueOnce({});
    const snapshot = await systemRouter.createCaller(context()).scannerStatus();
    expect(JSON.stringify(snapshot)).not.toContain("private-daemon");
    expect(snapshot).toMatchObject({ state: "ready", directHealthy: 1, directChecked: 2, configured: true, connected: null, available: null, active: null });
    expect(status).not.toHaveBeenCalled();
  });

  it("returns a generic failure rather than successful zero counts when diagnostics fail", async () => {
    status.mockImplementation(() => { throw new Error(`internal token=${syntheticToken}`); });
    await expect(systemRouter.createCaller(context()).scannerStatus()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: "Scanner status is temporarily unavailable." });
  });
});

describe("explicit owner AI check", () => {
  beforeEach(() => {
    vi.stubEnv("AI_ENABLED", "1");
    budget.mockResolvedValue({ ok: true });
    invoke.mockResolvedValue({ choices: [{ message: { content: "OK" } }] });
  });

  it("requires an owner mutation and does not reserve disabled or unauthorized checks", async () => {
    expect(systemRouter._def.procedures.aiStatus._def.type).toBe("mutation");
    await expect(systemRouter.createCaller(context("native:other")).aiStatus()).rejects.toMatchObject({ code: "FORBIDDEN" });
    vi.stubEnv("AI_ENABLED", "0");
    await expect(systemRouter.createCaller(context()).aiStatus()).resolves.toMatchObject({ ok: false, state: "disabled" });
    expect(budget).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("coalesces simultaneous calls and permits an explicit subsequent check", async () => {
    const owner = systemRouter.createCaller(context());
    const checks = await Promise.all([owner.aiStatus(), owner.aiStatus()]);
    expect(checks.map(check => check.state)).toEqual(["ok", "ok"]);
    expect(invoke).toHaveBeenCalledOnce();
    expect(budget).toHaveBeenCalledOnce();
    await owner.aiStatus();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("refuses an unavailable or exhausted daily budget", async () => {
    budget.mockResolvedValueOnce({ ok: false }).mockRejectedValueOnce(new Error(syntheticToken));
    const owner = systemRouter.createCaller(context());
    expect((await owner.aiStatus()).state).toBe("budget");
    expect((await owner.aiStatus()).state).toBe("unavailable");
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([[402, "billing"], [401, "authentication"], [429, "rate_limit"], [500, "unavailable"]] as const)(
    "maps HTTP %s to a safe diagnostic", async (code, state) => {
      invoke.mockRejectedValueOnce(new Error(`LLM provider unavailable (HTTP ${code})`));
      const result = await systemRouter.createCaller(context()).aiStatus();
      expect(result).toEqual({ state, ok: false, checkedAt: expect.any(String) });
    });

  it("never returns raw errors, model output or provider details", async () => {
    invoke.mockRejectedValueOnce(new Error(syntheticToken)).mockResolvedValueOnce({ choices: [{ message: { content: syntheticToken } }] });
    const owner = systemRouter.createCaller(context());
    expect(await owner.aiStatus()).toEqual({ ok: false, state: "unavailable", checkedAt: expect.any(String) });
    expect(await owner.aiStatus()).toEqual({ ok: false, state: "unexpected_reply", checkedAt: expect.any(String) });
  });
});
