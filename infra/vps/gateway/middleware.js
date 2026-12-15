import { ipAddress, rewrite } from "@vercel/functions";

export const config = { runtime: "nodejs" };

// Only build this small gateway from this directory. No origin credentials
// are ever made available to the frontend build or sent in response headers.
export default function middleware(request) {
  const origin = process.env.IRB_ORIGIN;
  const token = process.env.IRB_EDGE_TOKEN;
  const ip = ipAddress(request);
  const url = new URL(request.url);
  if (!/^vmi[0-9]+\.contaboserver\.net$/.test(origin ?? "") ||
      !/^[0-9a-f]{64}$/.test(token ?? "") || !/^[a-fA-F0-9:.]{2,45}$/.test(ip ?? "")) {
    return new Response("Service unavailable", {status: 503, headers: {"Cache-Control":"no-store"}});
  }
  // Copy only the components we need. A path beginning with // must
  // never change the upstream hostname or receive a credential elsewhere.
  const target = new URL("https://" + origin);
  target.pathname = url.pathname;
  target.search = url.search;
  const headers = new Headers(request.headers);
  for (const key of [...headers.keys()]) {
    if (/^(?:host$|forwarded$|x-?forwarded-|x-real-ip$|x-middleware-|x-irb-|x-vercel-|x-now-|connection$|proxy-authorization$)/i.test(key)) headers.delete(key);
  }
  headers.set("x-irb-edge", token);
  headers.set("x-irb-client-ip", ip);
  return rewrite(target, {request: {headers}});
}
