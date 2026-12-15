// One server-side switch for the website, WebMCP, REST and MCP. A deployment
// can accept draft work without collecting requests for an unappointed board.
export function draftOnly() {
  return process.env.IRB_INTAKE_MODE === "draft" ||
    (process.env.IRB_HOST === "vps" && process.env.IRB_SYNTHETIC_PILOT !== "true"
      && process.env.IRB_INTAKE_MODE !== "open");
}
