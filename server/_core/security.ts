import { isIP } from "node:net";
import { safeLogError } from "./safeLog";
import type { Express, Request, Response, NextFunction, RequestHandler } from "express";
import { ENV } from "./env";
import { consumeRateLimit } from "./requestLimits";
import { boundedInt } from "./limits";
import { captureException } from "./observability";

/**
 * Lightweight security middleware — no extra deps.
 *  - Sets sensible response headers
 *  - Shared persistent rate limits on /api/* (pseudonymous counters)
 *  - Top-level error handler that hides stack traces in production
 */

/** Who is asking, taken from a verified session. A header or an invalid cookie counts as anonymous. */
export type Caller =
  | { kind: "anonymous" }
  | { kind: "user" | "staff"; id: number };
const ANONYMOUS: Caller = { kind: "anonymous" };
const callers = new WeakMap<Request, Caller>();
export const callerOf = (req: Request): Caller => callers.get(req) ?? ANONYMOUS;

const RATE_WINDOW_MS = 60_000; // 1 minute
/**
 * Procedures per minute. Each kind of caller has its own counters, so a flood of
 * anonymous traffic can only exhaust the anonymous ones. `each` is per network
 * for anonymous callers and per account for everyone else. `all` caps the whole
 * group for expensive work, which bounds what the database can be asked to do.
 */
const LIMITS = {
  anonymous: { general: 300, strict: 30, strictAll: 300 },
  user: { general: 600, strict: 30, strictAll: 900 },
  staff: { general: 1200, strict: 120, strictAll: 3000 },
} as const;
// Free accounts opened from one network cannot together use up the applicants' allowance.
const USER_NETWORK_STRICT = 300;
// Anonymous reads have no other shared ceiling. Counted in this process, without a database write.
const ANONYMOUS_PROCESS_CEILING = 3000;
// Sign-in, sign-up and recovery need brute-force resistance, not throughput (SA-03).
// Wrong passwords are limited separately and more tightly in nativeAuth.ts.
// Production stays tight; local/e2e needs headroom for multi-role sweeps.
const LOGIN_RATE_LIMIT = ENV.isProduction ? 10 : 60;
const AUTH_RATE_LIMIT = ENV.isProduction ? 5 : 60;
const LOGIN_GLOBAL_LIMIT = 600;
const AUTH_GLOBAL_LIMIT = 120;
const STAFF_TOTP_LIMIT = 40;
/** Shared with the tRPC adapter in index.ts. */
export const MAX_TRPC_BATCH = 10;

const STRICT_ROUTES = [
  "/api/trpc/application.uploadFile",
  "/api/trpc/application.uploadChunk",
  "/api/trpc/application.submit",
  "/api/trpc/application.registerPreparation",
  "/api/trpc/application.submitAdvisory",
  "/api/trpc/aiSwarm.respondAdvisory",
  "/api/trpc/governance.search",
  "/api/trpc/governance.appeal",
  "/api/trpc/system.aiStatus",
  "/api/trpc/admin.addCommitteeMember",
  "/api/trpc/decide.act",
  "/api/trpc/decide.requestChanges",
  "/api/trpc/institution.register",
  "/api/trpc/institution.addMember",
  "/api/trpc/account.verifyEmailSend",
  "/api/trpc/account.verifyEmailConfirm",
  "/api/trpc/account.verifyEmailInvite",
  "/api/trpc/access.requestReset",
  "/api/trpc/access.resetAuthenticators",
  "/api/trpc/access.signOutAccount",
  "/api/trpc/application.runStage1Review",
  "/api/trpc/application.runStage2Review",
  "/api/trpc/application.aiEnhanceStage1",
  "/api/trpc/application.aiAutoComplete",
  "/api/trpc/application.aiResolveField",
  "/api/trpc/application.fixAllComments",
  // Public/expensive endpoints: literature fans out to 5 external APIs;
  // support.create is an anonymous write; /api/export/* launches Chromium /
  // runs an LLM for proposal DOCX. Prefix match below covers all export verbs.
  "/api/trpc/literature.search",
  "/api/trpc/literature.searchKeywords",
  "/api/trpc/support.create",
  "/api/trpc/chatApplication.sendMessage",
  "/api/trpc/application.sendChatMessage",
  "/api/mcp",
  "/api/irb",
  "/api/chat",
  "/api/trpc/analytics.ingest",
  "/api/export",
];
const LOGIN_ROUTE = "/api/auth/login";
const STAFF_TOTP_ROUTE = "/api/auth/staff-totp";
const AUTH_ROUTES = [
  "/api/sign-in",
  "/api/dev/login",
  "/api/auth/register",
  LOGIN_ROUTE,
  STAFF_TOTP_ROUTE,
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/supabase/session",
  "/api/oauth/callback",
  "/api/oauth/start",
];
const under = (path: string, route: string) => path === route || path.startsWith(route + "/");

/** The network a request comes from. Only Express may resolve trusted proxy hops:
 * never accept the leftmost caller-supplied XFF. One IPv6 customer holds a whole
 * /64, so counting single addresses would hand out unlimited fresh allowances. */
export function clientIpKey(req: Request): string {
  const address = (req.ip || req.socket.remoteAddress || "unknown").replace(/%.*$/, "").toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return mapped[1]!;
  if (isIP(address) !== 6) return address;
  // The URL parser gives one canonical spelling, including embedded IPv4 forms.
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const [head, tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = canonical.includes("::")
    ? [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right] : left;
  if (groups.slice(0, 5).every(g => g === "0") && groups[5] === "ffff") {
    const [high, low] = [parseInt(groups[6]!, 16), parseInt(groups[7]!, 16)];
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The procedures a tRPC URL runs, read exactly as the adapter reads them: the
 * final path segment, decoded once, split on commas. Null means the name can
 * never be a procedure (broken or repeated encoding, or too many of them). */
export function trpcProcedures(path: string): string[] | null {
  const segment = path.slice(path.lastIndexOf("/") + 1);
  if (!segment) return [];
  let decoded: string;
  try { decoded = decodeURIComponent(segment); } catch { return null; }
  const procedures = decoded.split(",");
  return procedures.length <= MAX_TRPC_BATCH && procedures.every(name => /^[A-Za-z0-9_.-]{1,128}$/.test(name))
    ? procedures : null;
}

/** Policy checks must see every procedure the downstream adapter can execute. */
function trpcRoutePaths(path: string): string[] | null {
  if (!path.startsWith("/api/trpc/")) return null;
  return (trpcProcedures(path) ?? []).map(procedure => `/api/trpc/${procedure}`);
}

export function isUploadRequestPath(path: string): boolean {
  return trpcRoutePaths(normalizeApiPath(path))?.some(p =>
    p === "/api/trpc/application.uploadFile" || p === "/api/trpc/application.uploadChunk"
  ) ?? false;
}

const isStrict = (path: string) => STRICT_ROUTES.some(strict => under(path, strict));

export function rateScope(path: string): "auth" | "strict" | "general" {
  if (AUTH_ROUTES.some(p => under(path, p))) return "auth";
  // A comma-separated tRPC batch must not bypass the expensive-route policy.
  return (trpcRoutePaths(path) ?? [path]).some(isStrict) ? "strict" : "general";
}

/** Every procedure in a batch pays, so ten in one request cost the same as ten requests. */
export function requestCost(path: string): { strict: number; general: number } {
  const paths = trpcRoutePaths(path) ?? [path];
  const strict = paths.filter(isStrict).length;
  return { strict, general: strict ? paths.length - strict : Math.max(1, paths.length) };
}

/**
 * Express matches routes case-insensitively, so `/API/auth/login` reaches the
 * same handler as `/api/auth/login`. Normalize the API prefix (tRPC procedure
 * names stay case-sensitive, as tRPC resolves them) before policy checks.
 */
export function normalizeApiPath(path: string): string {
  if (/^\/api\/trpc\//i.test(path)) return "/api/trpc/" + path.slice("/api/trpc/".length);
  if (/^\/api(?:\/|$)/i.test(path)) return path.toLowerCase();
  return path;
}

type Charge = { scope: string; identity: string; limit: number; cost: number };

/** The counters one request must pass, narrowest first. An exhausted caller is
 * turned away before it can drain a shared counter. */
function charges(path: string, isUpload: boolean, caller: Caller, network: string): Charge[] {
  if (!isUpload && rateScope(path) === "auth") {
    // Verifying a code needs a session, so strangers cannot use up a colleague's attempts.
    if (under(path, STAFF_TOTP_ROUTE) && caller.kind !== "anonymous")
      return [{ scope: "api-auth-totp", identity: String(caller.id), limit: STAFF_TOTP_LIMIT, cost: 1 }];
    const login = under(path, LOGIN_ROUTE);
    // Sign-in has its own counters: a flood of recovery or sign-up requests must not stop it.
    const scope = login ? "auth" : "auth-other";
    return [
      { scope: `api-${scope}`, identity: network, limit: login ? LOGIN_RATE_LIMIT : AUTH_RATE_LIMIT, cost: 1 },
      { scope: `api-global-${scope}`, identity: "all", limit: login ? LOGIN_GLOBAL_LIMIT : AUTH_GLOBAL_LIMIT, cost: 1 },
    ];
  }
  const cost = isUpload ? { strict: 0, general: 1 } : requestCost(path);
  const limits = LIMITS[caller.kind];
  const signedIn = caller.kind !== "anonymous";
  const suffix = signedIn ? `-${caller.kind}` : "";
  const identity = signedIn ? String(caller.id) : network;
  const list: Charge[] = [];
  if (cost.general) list.push({ scope: `api-general${suffix}`, identity, limit: limits.general, cost: cost.general });
  if (cost.strict) {
    list.push({ scope: `api-strict${suffix}`, identity, limit: limits.strict, cost: cost.strict });
    if (caller.kind === "user")
      list.push({ scope: "api-strict-user-network", identity: network, limit: USER_NETWORK_STRICT, cost: cost.strict });
    list.push({ scope: `api-global-strict${suffix}`, identity: "all", limit: limits.strictAll, cost: cost.strict });
  }
  return list;
}

function createRateLimit(classify: (req: Request) => Promise<Caller>): RequestHandler {
  // Callers already over their limit are refused from memory for the rest of the
  // minute. A flood then costs the database nothing.
  const exhausted = new Map<string, number>();
  let anonymousWindow = 0;
  let anonymousCount = 0;
  return async (req, res, next) => {
    const apiPath = normalizeApiPath(req.path);
    // Authenticated local-disk downloads (/uploads, dev and single-host installs) share the general budget.
    const isUpload = /^\/uploads\//i.test(req.path);
    if ((!apiPath.startsWith("/api/") && !isUpload) || ["/api/health", "/api/ready"].includes(apiPath)) return next();
    if (req.method === "OPTIONS") return next();
    if (apiPath.startsWith("/api/trpc/") && !trpcProcedures(apiPath)) {
      res.status(400).json({ error: "Invalid request path" });
      return;
    }
    const refuse = (retryAfter: number, unavailable?: boolean) => {
      res.setHeader("Retry-After", retryAfter);
      if (unavailable) res.setHeader("X-Service-State", "maintenance");
      res.status(unavailable ? 503 : 429).json({ error: unavailable ? "Service temporarily unavailable" : "Too many requests" });
    };
    try {
      let caller = ANONYMOUS;
      try { caller = await classify(req); } catch { /* An unverified session has no privileges here. */ }
      callers.set(req, caller);
      const now = Date.now();
      for (const { scope, identity, limit, cost } of charges(apiPath, isUpload, caller, clientIpKey(req))) {
        const memo = `${scope}:${identity}`;
        const until = exhausted.get(memo) ?? 0;
        if (until > now) return refuse(Math.ceil((until - now) / 1000));
        const result = await consumeRateLimit(scope, identity, limit, RATE_WINDOW_MS, cost);
        if (result.allowed) continue;
        if (!result.unavailable && cost === 1) {
          if (exhausted.size >= 10_000) exhausted.clear();
          exhausted.set(memo, now + result.retryAfter * 1000);
        }
        return refuse(result.retryAfter, result.unavailable);
      }
      // Reads only: a flood of page views must not stop anyone from signing in.
      if (caller.kind === "anonymous" && rateScope(apiPath) === "general") {
        const minute = Math.floor(now / RATE_WINDOW_MS);
        if (minute !== anonymousWindow) { anonymousWindow = minute; anonymousCount = 0; }
        if (++anonymousCount > ANONYMOUS_PROCESS_CEILING) return refuse(Math.ceil(((minute + 1) * RATE_WINDOW_MS - now) / 1000));
      }
      next();
    } catch (err) { next(err); }
  };
}

export const UPLOAD_BODY_TIMEOUT_MS = 30_000;
const MAX_UPLOAD_JSON_BYTES = 21 * 1024 * 1024;

/** Authenticate before admitting/reading a large upload body. The final tRPC
 * route still checks the current session, ownership, edit state and staff MFA.
 * Admission is per account as well as per process; anonymous slow bodies never
 * occupy either of the two expensive upload slots.
 */
export function createUploadAdmission(
  authenticate: (req: Request) => Promise<{ id: number } | null>,
  options: { bodyTimeoutMs?: number } = {},
) {
  const users = new Set<number>();
  const bodyTimeout = Number.isFinite(options.bodyTimeoutMs)
    ? Math.max(25, Math.min(UPLOAD_BODY_TIMEOUT_MS, options.bodyTimeoutMs!)) : UPLOAD_BODY_TIMEOUT_MS;
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!isUploadRequestPath(req.path)) return next();
    // Preflight must finish before JSON parsing; preserve split-host CORS.
    let continueRequest = false;
    corsForApi(req, res, () => { continueRequest = true; });
    if (!continueRequest) return;
    const reject = (status: number, error: string, retry = false) => {
      res.setHeader("Connection", "close");
      if (retry) res.setHeader("Retry-After", "5");
      res.status(status).json({ error });
    };
    if (req.method !== "POST") { res.setHeader("Allow", "POST, OPTIONS"); return reject(405, "Upload requires POST"); }
    if (!isOriginAllowed(req)) return reject(403, "origin not allowed");
    if (!req.is("application/json")) return reject(415, "Upload requires application/json");
    const length = req.headers["content-length"];
    if (length && (!/^\d+$/.test(length) || Number(length) > MAX_UPLOAD_JSON_BYTES)) return reject(413, "Request body too large");
    let user: { id: number } | null;
    try { user = await authenticate(req); }
    catch { user = null; }
    if (req.aborted || res.destroyed || res.writableEnded) return;
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return reject(401, "Authentication required");
    if (users.has(user.id)) return reject(429, "Another upload for this account is in progress", true);
    if (users.size >= 2) return reject(503, "Upload service is busy", true);
    const userId = user.id;
    users.add(userId);
    let released = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bodyEnded = () => { clearTimeout(timer); };
    const release = () => {
      if (released) return;
      released = true;
      bodyEnded();
      users.delete(userId);
      req.off("end", bodyEnded);
      req.off("aborted", release);
      res.off("finish", release);
      res.off("close", release);
    };
    req.once("end", bodyEnded);
    req.once("aborted", release);
    res.once("finish", release);
    res.once("close", release);
    if (!req.complete) {
      timer = setTimeout(() => {
        if (!res.writableEnded && !res.destroyed) reject(408, "Upload body did not finish in time");
        release();
      }, bodyTimeout);
      timer.unref?.();
    }
    next();
  };
}

// CSP — strict baseline. The Vite dev pipeline injects inline scripts at
// runtime, so we relax script-src in dev only. Style 'unsafe-inline'
// stays because TailwindCSS + Radix UI rely on inline style props.
//
// connect-src in production is an explicit allowlist (SA-13). The previous
// `https:` wildcard would have let a stored-XSS exfiltrate to any host on the
// web. AI and literature requests stay server-side. The browser may contact only
// its own origin and its configured identity provider. ALLOWED_CONNECT_HOSTS (comma-sep)
// lets ops add their Sentry DSN or analytics endpoint without a code change.
function buildConnectSrc(): string {
  if (!ENV.isProduction) return "'self' https: ws: wss:";
  const base = [
    "'self'",

  ];
  if (ENV.supabaseUrl) {
    try {
      base.push(new URL(ENV.supabaseUrl).origin);
    } catch {
      /* ignore malformed URL */
    }
  }
  const extra = (process.env.ALLOWED_CONNECT_HOSTS ?? "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  return [...base, ...extra].join(" ");
}

function buildCsp(): string {
  const scriptSrc = ENV.isProduction
    ? "'self'"
    : "'self' 'unsafe-inline' 'unsafe-eval'";
  const imgHosts = (process.env.ALLOWED_IMG_HOSTS ?? "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  const imgSrc = ENV.isProduction
    ? ["'self'", "data:", "blob:", "https://*.amazonaws.com", "https://*.cloudfront.net", ...imgHosts].join(" ")
    : "'self' data: blob: https:";
  return [
    "default-src 'self'",
    `img-src ${imgSrc}`,
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scriptSrc}`,
    `connect-src ${buildConnectSrc()}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

function securityHeaders(req: Request, res: Response, next: NextFunction) {
  if (normalizeApiPath(req.path).startsWith("/api/") || /^\/uploads\//i.test(req.path)) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=(), usb=()"
  );
  res.setHeader("Content-Security-Policy", buildCsp());
  if (ENV.isProduction) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains; preload"
    );
  }
  next();
}

/**
 * Origin / Referer allowlist for state-changing requests (SA-01).
 *
 * The session cookie is SameSite=Lax, which already blocks cross-site POSTs
 * from sending it. This middleware is a belt-and-braces second check that
 * also catches:
 *  - same-site subdomain attacks (Lax allows top-level same-site POST)
 *  - non-browser callers (Postman, curl) that need to be on-allowlist
 *
 * Allowed: verified same-origin browser requests
 * AND any origin listed in ENV.allowedOrigins. The split deploy (SPA on
 * Vercel, API on Render) requires ENV.allowedOrigins to be set to the SPA
 * domain in prod.
 */
/** Compile an ALLOWED_ORIGINS entry. Entries may contain `*` wildcards
 *  (e.g. https://myapp-*-team.vercel.app) — each * matches one DNS label's
 *  worth of [A-Za-z0-9-] characters, never a dot, so a wildcard scoped to
 *  a project prefix can't be widened to a sibling domain. */
const wildcardCache = new Map<string, RegExp>();
function originMatches(entry: string, origin: string): boolean {
  if (!entry.includes("*")) return entry === origin;
  let re = wildcardCache.get(entry);
  if (!re) {
    const pattern = entry
      .split("*")
      .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[A-Za-z0-9-]+");
    re = new RegExp(`^${pattern}$`);
    wildcardCache.set(entry, re);
  }
  return re.test(origin);
}

export function isOriginAllowed(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;

  const origin = (req.headers.origin as string | undefined) ?? "";
  const referer = (req.headers.referer as string | undefined) ?? "";
  const claimed = origin || referer;

  // No Origin/Referer + non-browser client. Allow only on loopback; otherwise
  // reject. (curl scripts can opt in via ALLOWED_ORIGINS.)
  if (!claimed) {
    const ip = req.ip || req.socket.remoteAddress || "";
    return !ENV.isProduction && /^(127\.|::1$|::ffff:127\.)/.test(ip);
  }

  // Compare on origin only, not full URL — strip path/query.
  let claimedOrigin: string;
  try {
    const u = new URL(claimed);
    claimedOrigin = `${u.protocol}//${u.host}`;
  } catch {
    return false;
  }

  // Do not trust forwarded host/proto supplied by a direct client. The configured
  // public URL covers the split edge/API deployment; preview origins must be explicit.
  if (claimedOrigin === `${req.protocol}://${req.get("host") ?? ""}`) return true;
  if (ENV.publicAppUrl) {
    try { if (claimedOrigin === new URL(ENV.publicAppUrl).origin) return true; } catch { /* invalid configuration */ }
  }

  return ENV.allowedOrigins.some(entry => originMatches(entry, claimedOrigin));
}

function originGuard(req: Request, res: Response, next: NextFunction) {
  if (isOriginAllowed(req)) return next();
  res.status(403).json({ error: "origin not allowed" });
}

/**
 * CORS for the split deploy (SA-20). Only mounted on /api/*. Reflects the
 * Origin header if (and only if) it's on the allowlist, and pairs that with
 * credentials:true so the session cookie is sent. Origins not on the list
 * get no CORS headers at all — the browser then refuses the call.
 */
/**
 * Credentialed CORS is only granted to explicit http(s) origins on the
 * allowlist — never the opaque "null" origin (sandboxed iframes, file://).
 */
export function isAllowedCorsOrigin(origin: string | undefined, allowlist: readonly string[] = ENV.allowedOrigins): origin is string {
  if (!origin || origin === "null" || !/^https?:\/\/[^/\s]+$/.test(origin)) return false;
  return allowlist.some(entry => originMatches(entry, origin));
}

function corsForApi(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin as string | undefined;
  if (isAllowedCorsOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.vary("Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, x-csrf"
    );
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
}

function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  captureException(err, { request: { method: req.method, url: req.path } });
  console.error("[Server error]", safeLogError(err));
  if (res.headersSent) return _next(err);
  const code = (err as { type?: string; status?: number })?.type;
  const status = code === "entity.too.large" ? 413 : code === "entity.parse.failed" ? 400 : 500;
  const message = status === 413 ? "Request body too large" : status === 400 ? "Invalid JSON body" :
    ENV.isProduction || !(err instanceof Error) ? "Internal server error" : err.message;
  res.status(status).json({ error: message });
}

export function registerSecurity(app: Express, options: {
  beforeRateLimit?: RequestHandler;
  /** Verifies the session. Without it every caller counts as anonymous. */
  classify?: (req: Request) => Promise<Caller>;
} = {}) {
  // Configure only the verified proxy topology; never blindly trust arbitrary XFF.
  app.set("trust proxy", boundedInt(process.env.TRUST_PROXY_HOPS, ENV.isProduction ? 1 : 0, 0, 5));
  app.disable("x-powered-by");
  app.use(securityHeaders);
  // Maintenance gate runs before the database-backed limiter so an outage answers fast.
  if (options.beforeRateLimit) app.use(options.beforeRateLimit);
  app.use(createRateLimit(options.classify ?? (async () => ANONYMOUS)));
}

/**
 * Mount /api/*-scoped middlewares: CORS for browser-issued cross-origin
 * requests, then origin allowlist for state-changing methods. Call AFTER
 * the body parsers but BEFORE the tRPC mount.
 *
 * Health check is excluded so external monitors (which won't send a
 * matching Origin) can still poll it.
 */
export function registerApiGuards(app: Express) {
  app.use("/api", (req, res, next) => {
    if (req.path === "/health") return next();
    return corsForApi(req, res, () => originGuard(req, res, next));
  });
}

export function registerErrorHandler(app: Express) {
  app.use(errorHandler);
}
