#!/usr/bin/env node
// One explicit, potentially billable check against an isolated loopback server.
// Provide disposable OWNER_EMAIL and OWNER_PASSWORD only to this process.
const states = new Set(["disabled", "not_configured", "billing", "authentication",
  "rate_limit", "budget", "timeout", "unexpected_reply", "unavailable"]);

async function check() {
  const url = new URL(process.env.BASE_URL ?? `http://127.0.0.1:${process.env.PORT ?? "3010"}`);
  if (!["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error();
  }
  const { OWNER_EMAIL: email, OWNER_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error();
  const post = (path, data, cookie) => fetch(url.origin + path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(25_000),
    headers: { "content-type": "application/json", origin: url.origin, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(data),
  });
  const login = await post("/api/auth/login", { email, password });
  await login.body?.cancel();
  const session = login.headers.getSetCookie().find(value => value.startsWith("app_session_id="))?.split(";")[0];
  if (!login.ok || !session) throw new Error();
  const response = await post("/api/trpc/system.aiStatus", { json: null }, session);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error();
  }
  const data = (await response.json())?.result?.data?.json;
  if (data?.ok === true && data.state === "ok") return "AI_OK";
  if (data?.ok === false && states.has(data.state)) return "AI_" + data.state.toUpperCase();
  throw new Error();
}

try {
  const result = await check();
  console.log(result);
  process.exitCode = result === "AI_OK" ? 0 : 2;
} catch {
  console.error("AI_CHECK_UNAVAILABLE. Check the loopback URL, isolated owner login and server availability.");
  process.exitCode = 1;
}
