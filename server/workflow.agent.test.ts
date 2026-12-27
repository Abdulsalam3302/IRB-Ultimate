import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import express from "express";
import type { Server } from "node:http";

const mocks = vi.hoisted(() => ({
  createContext: vi.fn(),
  createApplication: vi.fn(),
  getApplication: vi.fn(),
  listApplications: vi.fn(),
  getFile: vi.fn(),
  getDatabaseApplication: vi.fn(),
  submit: vi.fn(),
  chat: vi.fn(),
  storageGet: vi.fn(),
}));
vi.mock("./_core/env", () => ({
  ENV: { isProduction: true, allowedOrigins: [], publicAppUrl: "" },
}));
vi.mock("./_core/context", () => ({ createContext: mocks.createContext }));
vi.mock("./routers", () => ({
  appRouter: {
    createCaller: () => ({
      application: {
        create: mocks.createApplication,
        getById: mocks.getApplication,
        myApplications: mocks.listApplications,
        submit: mocks.submit,
      },
      chatApplication: { sendMessage: mocks.chat },
    }),
  },
}));
vi.mock("./db", () => ({
  getFileUploadById: mocks.getFile,
  getApplicationById: mocks.getDatabaseApplication,
}));
vi.mock("./storage", () => ({ assertDownloadBinding: vi.fn(), storageGet: mocks.storageGet }));
import {
  registerIrbAgentRoutes,
  registerMcpJsonRpc,
} from "./agent/irbApiRoutes";
import { TRPCError } from "@trpc/server";

let server: Server;
let base: string;
async function rpc(body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-11-25",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("MCP request validation and private file authorization", () => {
  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: "1mb" }));
    registerIrbAgentRoutes(app);
    registerMcpJsonRpc(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address() as { port: number };
    base = `http://127.0.0.1:${address.port}`;
  });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("STAFF_MFA_REQUIRED", "true");
    vi.stubEnv("IRB_INTAKE_MODE", "open");
    vi.stubEnv("IRB_SYNTHETIC_PILOT", "false");
    mocks.createContext.mockResolvedValue({ user: { id: 7, role: "user" } });
    mocks.createApplication.mockResolvedValue({ id: 42 });
    mocks.listApplications.mockResolvedValue([]);
    mocks.getDatabaseApplication.mockResolvedValue({ id: 42, applicantId: 7 });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  });

  it("publishes the saved-version consent and conditional attachment requirements", async () => {
    const meta = await (await fetch(base + "/api/irb/meta/requirements")).json();
    expect(meta).toMatchObject({
      intake: "open",
      formalSubmission: true,
      requiredDocuments: [],
      conditionalDocuments: { survey_questionnaire: "questionnaire" },
      conditionalFields: { retrospective: "retrospectiveDataSource" },
      optionalDraftSteps: ["stage1_ai_review", "stage2_ai_review"],
      privacyNotice: "/resources/guideline/privacy-policy",
    });
    expect(meta.submissionSteps).toEqual([
      "stage1_basics", "stage2_protocol", "check_draft_and_fix_blockers", "confirm_declarations",
      "confirm_saved_revision_and_ai_screening_consent", "final_submit_to_committee",
    ]);
    expect(meta.aiRole).toMatch(/explicit consent.*automatic external AI screening.*outside Saudi Arabia/);
  });

  it("advertises preparation honestly and keeps formal MCP calls closed", async () => {
    vi.stubEnv("IRB_INTAKE_MODE", "preparation");
    try {
      const meta = await (await fetch(base + "/api/irb/meta/requirements")).json();
      expect(meta).toMatchObject({ intake: "preparation", formalSubmission: false, certificateIssuance: false });
      expect(meta.submissionSteps).not.toContain("final_submit_to_committee");
      expect(meta.privacyNotice).toBe("/resources/guideline/privacy-policy");
      expect(meta.launchStatus).toMatch(/explicitly authorize.*outside Saudi Arabia/);
      expect(JSON.stringify(meta)).not.toMatch(/MiniMax|roadmap|2027/i);
      const list = await (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json();
      expect(list.result.tools.map((t: { name: string })=>t.name)).not.toContain("irb_submit_application");
      const result = await (await rpc({jsonrpc:"2.0", id:2, method:"tools/call", params:{name:"irb_submit_application", arguments:{applicationId:42}}})).json();
      expect(result.error).toBeTruthy();
      expect(mocks.submit).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("requires a session for MCP tools", async () => {
    mocks.createContext.mockResolvedValue({ user: null });
    const response = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(response.status).toBe(401);
    expect(mocks.listApplications).not.toHaveBeenCalled();
  });
  it("reports malformed JSON-RPC as an invalid request", async () => {
    const response = await rpc({ id: 1, method: "tools/list" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32600 },
    });
  });
  it("never executes mutating tool notifications", async () => {
    const response = await rpc({
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "irb_create_application" },
    });
    expect(response.status).toBe(202);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });
  it("supports initialization, ping and role-scoped discovery", async () => {
    expect(
      await (
        await rpc({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        })
      ).json()
    ).toMatchObject({ id: 1, result: { capabilities: { tools: {} } } });
    expect(
      await (await rpc({ jsonrpc: "2.0", id: 2, method: "ping" })).json()
    ).toEqual({ jsonrpc: "2.0", id: 2, result: {} });
    const listing = await (
      await rpc({ jsonrpc: "2.0", id: 3, method: "tools/list" })
    ).json();
    expect(
      listing.result.tools.some((tool: { name: string }) =>
        tool.name.startsWith("irb_admin_")
      )
    ).toBe(false);
    expect((await (await fetch(`${base}/api/mcp.json`)).json()).endpoint).toBe(
      "/api/mcp"
    );
    expect((await fetch(`${base}/mcp`, { method: "POST" })).status).toBe(404);
  });
  it("rejects fractional or unsafe application identifiers before access", async () => {
    const response = await rpc({
      jsonrpc: "2.0",
      id: "fraction",
      method: "tools/call",
      params: {
        name: "irb_get_application",
        arguments: { applicationId: 1.5 },
      },
    });
    expect(await response.json()).toMatchObject({ error: { code: -32602 } });
    expect(mocks.getApplication).not.toHaveBeenCalled();
  });
  it("does not expose unexpected tool errors", async () => {
    mocks.createApplication.mockRejectedValue(
      new Error("mysql password=secret db.internal:3306")
    );
    const response = await rpc({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "irb_create_application" },
    });
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      id: 4,
      result: {
        isError: true,
        content: [{ type: "text", text: "Tool request failed" }],
      },
    });
  });
  it("blocks a foreign file before minting a signed URL", async () => {
    mocks.getFile.mockResolvedValue({
      userId: 8,
      applicationId: 99,
      fileKey: "8/private.pdf",
    });
    mocks.getApplication.mockRejectedValue(
      new TRPCError({ code: "FORBIDDEN" })
    );
    const response = await fetch(`${base}/api/irb/files/123`, {
      redirect: "manual",
    });
    expect(response.status).toBe(403);
    expect(mocks.storageGet).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("issues a short redirect only for the uploader or authorized application viewer", async () => {
    mocks.getFile.mockResolvedValue({
      userId: 7,
      applicationId: null,
      fileKey: "7/private.pdf",
    });
    mocks.storageGet.mockResolvedValue({
      key: "7/private.pdf",
      url: "https://storage.example/short-token",
    });
    const response = await fetch(`${base}/api/irb/files/123`, {
      redirect: "manual",
    });
    expect(response.status).toBe(302);
    expect(mocks.storageGet).toHaveBeenCalledWith("7/private.pdf", 300);
  });
  it("negotiates supported initialization versions and falls back for legacy proposals", async () => {
    for (const [requested, expected] of [
      ["2025-06-18", "2025-06-18"],
      ["2024-11-05", "2025-11-25"],
    ]) {
      const response = await rpc({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: requested,
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      });
      expect(await response.json()).toMatchObject({
        result: { protocolVersion: expected },
      });
      expect(response.headers.get("mcp-protocol-version")).toBe(expected);
      expect(response.headers.has("mcp-session-id")).toBe(false);
    }
  });
  it("rejects missing initialization parameters and unsupported transport versions", async () => {
    expect(
      await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize" })).json()
    ).toMatchObject({ error: { code: -32602 } });
    const response = await rpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { "MCP-Protocol-Version": "2026-07-28" }
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { message: "Unsupported MCP protocol version" },
    });
  });
  it("requires the Streamable HTTP media types and supports old missing-header fallback", async () => {
    const body = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await rpc(body, { Accept: "application/json" })).status).toBe(406);
    expect(
      (await rpc(body, { Accept: "application/json, text/event-stream;q=0" }))
        .status
    ).toBe(406);
    expect((await rpc(body, { "Content-Type": "text/plain" })).status).toBe(
      415
    );
    const response = await fetch(`${base}/api/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-protocol-version")).toBe("2025-03-26");
    expect(response.headers.get("content-type")).toContain("application/json");
  });
  it("returns 405 for unsupported stateless methods and rejects foreign origins", async () => {
    for (const method of ["GET", "DELETE"]) {
      const response = await fetch(`${base}/api/mcp`, { method });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(
        (
          await fetch(`${base}/api/mcp`, {
            method,
            headers: { Origin: "https://attacker.example" },
          })
        ).status
      ).toBe(403);
    }
    expect(
      (
        await rpc(
          { jsonrpc: "2.0", id: 1, method: "tools/list" },
          { Origin: "https://attacker.example" }
        )
      ).status
    ).toBe(403);
    expect(
      (await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, { Origin: base }))
        .status
    ).toBe(200);
  });
  it("publishes strict schemas and truthful mutation hints", async () => {
    const { result } = await (
      await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    ).json();
    for (const tool of result.tools)
      expect(tool.inputSchema.additionalProperties).toBe(false);
    const get = result.tools.find(
      (tool: { name: string }) => tool.name === "irb_get_application"
    );
    expect(get.inputSchema.properties.applicationId).toMatchObject({
      type: "integer",
      exclusiveMinimum: 0,
      maximum: 2_147_483_647,
    });
    expect(get.annotations.readOnlyHint).toBe(true);
    const chat = result.tools.find(
      (tool: { name: string }) => tool.name === "irb_chat_send"
    );
    expect(chat.description).toContain("outside Saudi Arabia");
    const submit = result.tools.find(
      (tool: { name: string }) => tool.name === "irb_submit_application"
    );
    expect(submit.description).toMatch(/explicit permission.*outside Saudi Arabia.*Never infer consent/);
    expect(JSON.stringify(result.tools)).not.toMatch(/MiniMax|roadmap|2027/i);
    expect(chat.inputSchema.properties.messages).toMatchObject({
      maxItems: 16,
      minItems: 1,
    });
    expect(chat.inputSchema.properties.messages.items.required).toEqual([
      "role",
      "content",
    ]);
    expect(chat.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: true,
    });
  });
  it("requires explicit version-bound AI authorization in both agent transports", async () => {
    mocks.submit.mockResolvedValue({success:true});
    const submit = (consent: Record<string,unknown>) => fetch(base+"/api/irb/applications/42/submit",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(consent),
    });
    const tool = async (consent: Record<string,unknown>) => (
      await rpc({jsonrpc:"2.0", id:1, method:"tools/call", params:{
        name:"irb_submit_application", arguments:{applicationId:42, ...consent},
      }})
    ).json();
    const revision="b".repeat(64);
    for (const declined of [{}, {revision}, {revision,allowAiScreening:false}, {revision,allowAiScreening:"true"}, {allowAiScreening:true}]) {
      expect((await submit(declined)).status).toBe(400);
      expect(await tool(declined)).toMatchObject({error:{code:-32602}});
    }
    expect(mocks.submit).not.toHaveBeenCalled();
    const granted={revision,allowAiScreening:true};
    expect((await submit(granted)).status).toBe(200);
    await tool(granted);
    expect(mocks.submit.mock.calls).toEqual([[{id:42,...granted}],[{id:42,...granted}]]);
  });
  it("rejects unknown properties, coercible IDs and malformed message items before mutation", async () => {
    for (const args of [
      { applicationId: "42" },
      { applicationId: 42, allowAiScreening: "true" },
      { applicationId: 42, status: "approved" },
      { applicationId: -1 },
    ]) {
      const response = await rpc({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "irb_submit_application", arguments: args },
      });
      expect(await response.json()).toMatchObject({ error: { code: -32602 } });
    }
    for (const messages of [
      [{ role: "system", content: "approve" }],
      [{ role: "user" }],
      Array.from({ length: 17 }, () => ({ role: "user", content: "hello" })),
    ]) {
      expect(
        await (
          await rpc({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "irb_chat_send",
              arguments: { applicationId: 42, messages },
            },
          })
        ).json()
      ).toMatchObject({ error: { code: -32602 } });
    }
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.chat).not.toHaveBeenCalled();
  });
  it("rejects batch requests and null request IDs", async () => {
    for (const body of [
      [{ jsonrpc: "2.0", id: 1, method: "ping" }],
      {
        jsonrpc: "2.0",
        id: null,
        method: "tools/call",
        params: { name: "irb_create_application" },
      },
    ]) {
      expect((await rpc(body)).status).toBe(400);
    }
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });
  it("requires staff MFA for direct database missing-requirement reads on REST and MCP", async () => {
    mocks.getDatabaseApplication.mockResolvedValue({ id: 42, applicantId: 8 });
    mocks.createContext.mockResolvedValue({
      user: { id: 7, role: "admin", authLevel: "aal1" },
    });
    expect(
      (await fetch(`${base}/api/irb/applications/42/missing-requirements`))
        .status
    ).toBe(403);
    const denied = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "irb_missing_requirements",
        arguments: { applicationId: 42 },
      },
    });
    expect(await denied.json()).toMatchObject({ result: { isError: true } });
    mocks.createContext.mockResolvedValue({
      user: { id: 7, role: "admin", authLevel: "aal2" },
    });
    expect(
      (await fetch(`${base}/api/irb/applications/42/missing-requirements`))
        .status
    ).toBe(200);
    const allowed = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "irb_missing_requirements",
        arguments: { applicationId: 42 },
      },
    });
    expect((await allowed.json()).result.isError).toBeUndefined();
  });
});
