import assert from "node:assert/strict";
import gateway from "./middleware.js";

const token = "a".repeat(64);
const origin = "vmi99999.contaboserver.net";
const client = "192.0.2.123";
const request = new Request("https://irb-sa.org//example.invalid/api/test?a=2", {
  headers: {
    "x-real-ip": client, "x-irb-edge": "client", "x-irb-client-ip": "untrusted",
    "x-forwarded-for": "untrusted", origin: "https://irb-sa.org", cookie: "session=example",
  }
});
delete process.env.IRB_EDGE_TOKEN;
process.env.IRB_ORIGIN = origin;
assert.equal(gateway(request).status, 503);
process.env.IRB_EDGE_TOKEN = token;
process.env.IRB_ORIGIN = "elsewhere.example";
assert.equal(gateway(request).status, 503);
process.env.IRB_ORIGIN = origin;
const response = gateway(request);
const dest = new URL(response.headers.get("x-middleware-rewrite"));
assert.equal(dest.hostname, origin);
assert.equal(dest.search, "?a=2");
const forwarded = name => response.headers.get("x-middleware-request-" + name);
assert.equal(forwarded("x-irb-client-ip"), client);
assert.equal(forwarded("x-irb-edge"), token);
assert.equal(forwarded("x-forwarded-for"), null);
assert.equal(forwarded("origin"), "https://irb-sa.org");
assert.equal(forwarded("cookie"), "session=example");
assert.equal(response.headers.get("x-irb-edge"), null);
console.log("Gateway target, session, address and authentication checks passed");
