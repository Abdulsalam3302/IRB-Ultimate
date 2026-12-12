import { z } from "zod";
import { notifyOwner } from "./notification";
import { adminProcedure, ownerProcedure, publicProcedure, router } from "./trpc";
import { ENV } from "./env";
import { invokeLLM } from "./llm";
import { reserveLlmCall } from "./budget";
import { TRPCError } from "@trpc/server";
import { verifyPrivateScanner } from "../services/directScanner";
import { remoteScannerStatus } from "../services/remoteScanner";

function ownerAiDiagnostic(error: unknown): "billing" | "authentication" | "rate_limit" | "timeout" | "unavailable" {
  switch (error instanceof Error ? error.message : "") {
    case "LLM provider unavailable (HTTP 402)": return "billing";
    case "LLM provider unavailable (HTTP 401)": return "authentication";
    case "LLM provider unavailable (HTTP 429)": return "rate_limit";
    case "LLM request timed out": return "timeout";
    default: return "unavailable";
  }
}

async function probeAi(userId: number): Promise<
  "disabled" | "not_configured" | "budget" | "ok" | "unexpected_reply" | ReturnType<typeof ownerAiDiagnostic>
> {
  if (process.env.AI_ENABLED === "0") return "disabled";
  if (!ENV.llmApiKey?.trim() || !ENV.llmApiUrl?.trim() || !ENV.llmModel?.trim()) return "not_configured";
  const reservation = await reserveLlmCall(userId).catch(() => null);
  if (!reservation) return "unavailable";
  if (!reservation.ok) return "budget";
  try {
    const result = await invokeLLM({
      messages: [{ role: "user", content: "Reply with exactly: OK" }],
      // Leave room for providers that include reasoning in the token budget.
      maxTokens: 256,
      timeoutMs: 15_000,
      profile: "fast",
    });
    const reply = result.choices?.[0]?.message?.content;
    return typeof reply === "string" && reply.trim() === "OK" ? "ok" : "unexpected_reply";
  } catch (error) {
    return ownerAiDiagnostic(error);
  }
}

let currentProbe: ReturnType<typeof probeAi> | undefined;

export const systemRouter = router({
  health: publicProcedure
    .input(
      z.object({
        timestamp: z.number().min(0, "timestamp cannot be negative"),
      })
    )
    .query(() => ({
      ok: true,
    })),

  /** Report broker counts or direct engine freshness. Never send a file or expose a host. */
  scannerStatus: ownerProcedure.query(async () => {
    const selected = process.env.UPLOAD_SCANNER_MODE || "clamav";
    const mode = selected === "remote" ? "remote" : selected === "clamav" ? "clamav" : "unsupported";
    const configured = mode === "remote"
      ? Boolean(process.env.SCANNER_WORKER_TOKENS?.trim())
      : mode === "clamav" && Boolean(process.env.CLAMAV_HOST?.trim());
    const bypassed = process.env.UPLOAD_SCAN_REQUIRED === "false";
    const required = ENV.isProduction ? !bypassed : process.env.UPLOAD_SCAN_REQUIRED === "true";
    let counts: ReturnType<typeof remoteScannerStatus> | null = null;
    if (mode === "remote") {
      try { counts = remoteScannerStatus(); }
      catch { throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Scanner status is temporarily unavailable." }); }
    }
    const engines = new Set([mode === "clamav" ? process.env.CLAMAV_HOST?.trim() : undefined,
      process.env.CLAMAV_FALLBACK_HOST?.trim()].filter((host): host is string => Boolean(host)));
    const direct = !bypassed && configured && engines.size > 0
      ? await Promise.all([...engines].map(host => verifyPrivateScanner(host).then(() => true, () => false)))
      : [];
    const healthy = direct.filter(Boolean).length;
    const state = bypassed ? "disabled" : !configured ? "not_configured" : healthy > 0 ? "ready" : !counts ? "unavailable"
      : counts.available > 0 ? "ready"
      : counts.connected > 0 && counts.active === counts.connected ? "busy" : "unavailable";
    return { mode, configured, required, state, checkedAt: new Date().toISOString(),
      directHealthy: healthy, directChecked: direct.length,
      connected: counts?.connected ?? null, available: counts?.available ?? null, active: counts?.active ?? null } as const;
  }),

  // A billable check must be an explicit POST. Coalesce simultaneous clicks
  // and return only fixed diagnostic codes, never a provider response.
  aiStatus: ownerProcedure.mutation(async ({ ctx }) => {
    currentProbe ??= probeAi(ctx.user.id).finally(() => { currentProbe = undefined; });
    const state = await currentProbe;
    return { state, ok: state === "ok", checkedAt: new Date().toISOString() };
  }),

  notifyOwner: adminProcedure
    .input(
      z.object({
        title: z.string().min(1, "title is required"),
        content: z.string().min(1, "content is required"),
      })
    )
    .mutation(async ({ input }) => {
      const delivered = await notifyOwner(input);
      return {
        success: delivered,
      } as const;
    }),
});
