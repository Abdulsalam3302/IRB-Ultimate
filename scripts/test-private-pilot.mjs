/**
 * Node 24, with the private Unix socket and CA provided by tenant-flow.sh.
 * No DNS, TCP fallback or redirects.
 *
 * IRB_PILOT_SOCKET=/absolute/path/stage.sock IRB_PILOT_CA=/absolute/path/root.crt \
 *   node scripts/test-private-pilot.mjs
 *
 * IRB_PILOT_TEST_AI=1 opts into one potentially billable drafting request.
 * IRB_PILOT_SNAPSHOT_WINDOW=1 allows a 90-second backup drill before erasure.
 * Creates two disposable native accounts. The application removes the draft
 * and file row during self-erasure. Verify the asynchronous object deletion
 * separately on the host. The app retains anonymised accounts and audit events.
 */
import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { request } from "node:https";
import { isAbsolute } from "node:path";

const hostname = "irb-stage.test";
const origin = `https://${hostname}`;
const passed = [];
const accounts = [];
let step = "pilot configuration";
let transport;

function requireCheck(condition) {
  if (!condition) throw new Error();
}

async function configure() {
  const { IRB_PILOT_SOCKET: socketPath, IRB_PILOT_CA: caPath } = process.env;
  requireCheck(
    socketPath && isAbsolute(socketPath) && (await lstat(socketPath)).isSocket()
  );
  requireCheck(caPath && isAbsolute(caPath) && (await lstat(caPath)).isFile());
  const ca = new X509Certificate(await readFile(caPath));
  requireCheck(ca.ca);
  transport = {
    socketPath,
    hostname,
    servername: hostname,
    ca: ca.toString(),
    rejectUnauthorized: true,
    agent: false,
  };
}

async function send(path, { cookie, body, status = 200, authRetry = false } = {}) {
  const data = body === undefined ? undefined : JSON.stringify(body);
  const res = await new Promise((resolve, reject) => {
    const req = request(
      {
        ...transport,
        path,
        method: data === undefined ? "GET" : "POST",
        signal: AbortSignal.timeout(60_000),
        headers: {
          host: hostname,
          origin,
          ...(cookie && { cookie }),
          ...(data && {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(data),
          }),
        },
      },
      resolve
    );
    req.on("error", reject);
    req.end(data);
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    requireCheck(size <= 512 * 1024);
    chunks.push(chunk);
  }
  // Rapid repeat tests share a single source IP. Respect a single explicit
  // authentication cooldown, including during cleanup after a failed run.
  if (authRetry && res.statusCode === 429) {
    const delay = Number(res.headers["retry-after"]);
    if (Number.isInteger(delay) && delay > 0 && delay <= 60) {
      await new Promise(resolve => setTimeout(resolve, delay * 1000 + 250));
      return send(path, { cookie, body, status });
    }
  }
  if (res.statusCode !== status) {
    step += ` (expected HTTP ${status}, got ${res.statusCode})`;
    throw new Error();
  }
  const bytes = Buffer.concat(chunks);
  return { headers: res.headers, bytes, json: () => JSON.parse(bytes) };
}

async function rpc(account, name, input, mutate = false) {
  const envelope = { json: input ?? null };
  const query = mutate
    ? ""
    : "?input=" + encodeURIComponent(JSON.stringify(envelope));
  const res = await send(`/api/trpc/${name}${query}`, {
    cookie: account.cookie,
    body: mutate ? envelope : undefined,
  });
  const result = res.json().result?.data;
  requireCheck(result && Object.hasOwn(result, "json"));
  return result.json;
}

async function verifyIdentity(account) {
  const me = await rpc(account, "auth.me");
  requireCheck(
    me?.email === account.email &&
      me.openId === account.openId &&
      me.role === "user" &&
      me.isOwner === false &&
      Number.isSafeInteger(me.id) &&
      me.id > 0 &&
      (account.id === undefined || account.id === me.id)
  );
  account.id = me.id;
}

async function authenticate(account, mode) {
  const { email, password } = account;
  const res = await send(`/api/auth/${mode}`, {
    body: { email, password, name: "Synthetic Pilot Researcher" },
    authRetry: true,
  });
  const auth = res.json();
  requireCheck(auth.ok === true && auth.role === "user");
  if (mode === "register") {
    requireCheck(/^local:[\w-]+$/.test(auth.openId));
    account.openId = auth.openId;
    accounts.push(account);
  } else {
    requireCheck(auth.openId === account.openId);
  }
  const value = res.headers["set-cookie"]?.find(v =>
    v.startsWith("app_session_id=")
  );
  requireCheck(
    value && /;\s*Secure\b/i.test(value) && /;\s*HttpOnly\b/i.test(value)
  );
  account.cookie = value.split(";")[0];
  await verifyIdentity(account);
}

async function register() {
  const account = {
    email: `pilot-${randomUUID()}@example.invalid`,
    password: randomBytes(32).toString("base64url"),
  };
  await authenticate(account, "register");
  return account;
}

// Only this run's server-confirmed registrations can reach self-erasure.
// Recheck the session against both the generated address and registered ID.
async function erase(account) {
  requireCheck(accounts.includes(account) && !account.erased);
  if (!account.cookie) await authenticate(account, "login");
  await verifyIdentity(account);
  const result = await rpc(
    account,
    "auth.deleteMyAccount",
    {
      confirm: "DELETE-MY-ACCOUNT",
    },
    true
  );
  requireCheck(result?.success === true);
  account.erased = true;
  requireCheck(
    result.retainedRegulatoryApplications === 0 &&
      result.blockedStorageDeletions === 0 &&
      (await rpc(account, "auth.me")) === null
  );
  return result;
}

async function run() {
  await configure();
  step = "private VPS health";
  const health = (await send("/api/health")).json();
  requireCheck(health.ok === true && health.host === "vps");
  step = "database readiness";
  requireCheck((await send("/api/ready")).json().ok === true);
  step = "storage and scanner readiness";
  requireCheck((await send("/api/uploads/ready")).json().ready === true);
  passed.push("VPS, database and upload readiness");

  step = "synthetic registrations";
  const applicant = await register();
  const other = await register();
  requireCheck(applicant.id !== other.id);
  passed.push("two distinct researcher sessions with secure cookies");

  step = "create draft";
  const { id } = await rpc(applicant, "application.create", {}, true);
  requireCheck(Number.isSafeInteger(id) && id > 0);
  const stage1 = {
    id,
    researchType: "observational",
    irbCategory: "expedited",
    researchTitle: `Synthetic draft ${randomUUID()}`,
    principalInvestigator: "Synthetic Pilot Researcher",
    piEmail: applicant.email,
    piInstitution: "Test Institute",
    piDepartment: "Test Department",
  };
  const stage2 = {
    id,
    researchObjectives: "Check draft persistence.",
    methodology: "Read back simulated observations.",
    sampleSize: "Two fictional records.",
    targetPopulation: "Simulated data only.",
    inclusionCriteria: "Generated records.",
    exclusionCriteria: "Any real records.",
    dataCollectionMethods: "Synthetic test fixture.",
    informedConsentProcess: "No participants.",
    riskAssessment: "No human data.",
    benefitAssessment: "Test coverage.",
    confidentialityMeasures: "Isolated private pilot.",
    conflictOfInterest: "Synthetic exercise.",
  };
  step = "save stage 1";
  requireCheck(
    (await rpc(applicant, "application.saveStage1", stage1, true)).success
  );
  step = "save stage 2";
  requireCheck(
    (await rpc(applicant, "application.saveStage2", stage2, true)).success
  );
  step = "logout and session revocation";
  const previous = { cookie: applicant.cookie };
  requireCheck((await rpc(applicant, "auth.logout", undefined, true)).success);
  applicant.cookie = undefined;
  requireCheck((await rpc(previous, "auth.me")) === null);
  step = "native login";
  await authenticate(applicant, "login");
  passed.push("logout, revoked session and fresh login");

  step = "read saved stages after login";
  const draft = await rpc(applicant, "application.getById", { id });
  requireCheck(
    draft.applicantId === applicant.id && draft.submittedAt === null
  );
  for (const [field, value] of Object.entries({ ...stage1, ...stage2 })) {
    requireCheck(draft[field] === value);
  }
  passed.push("all stage 1 and 2 fields persisted without submission");

  if (process.env.IRB_PILOT_TEST_AI === "1") {
    step = "synthetic AI field suggestion";
    const suggestion = await rpc(
      applicant,
      "application.aiResolveField",
      {
        id,
        fieldName: "researchObjectives",
        currentValue: stage2.researchObjectives,
        feedback:
          "Write one clear sentence describing the goal of verifying saved drafts using two synthetic records. Do not add facts.",
      },
      true
    );
    requireCheck(
      typeof suggestion.enhancedValue === "string" &&
        suggestion.enhancedValue !== stage2.researchObjectives &&
        /synthetic|simulated|fictional/i.test(suggestion.enhancedValue) &&
        typeof suggestion.explanation === "string" &&
        suggestion.explanation.length > 0
    );
    const saved = await rpc(applicant, "application.getById", { id });
    requireCheck(saved.researchObjectives === stage2.researchObjectives);
    passed.push("AI returned a structured suggestion without modifying draft");
  }

  step = "scanned upload";
  const drill = process.env.IRB_PILOT_SNAPSHOT_WINDOW === "1";
  const bytes = Buffer.from(
    drill
      ? "IRB synthetic restore exercise\n"
      : `Synthetic private pilot file ${randomUUID()}\n`
  );
  const upload = await rpc(
    applicant,
    "application.uploadFile",
    {
      applicationId: id,
      fileName: "synthetic.txt",
      fileData: bytes.toString("base64"),
      contentType: "text/plain",
      category: "other",
    },
    true
  );
  requireCheck(
    upload.scanStatus === "clean" &&
      /^\/api\/irb\/files\/[1-9]\d*$/.test(upload.url)
  );
  step = "private attachment download";
  const file = await send(upload.url, { cookie: applicant.cookie });
  requireCheck(
    bytes.equals(file.bytes) &&
      /^attachment\b/i.test(file.headers["content-disposition"]) &&
      file.headers["x-content-type-options"] === "nosniff" &&
      /\bprivate\b/i.test(file.headers["cache-control"]) &&
      /\bno-store\b/i.test(file.headers["cache-control"])
  );
  passed.push("clean scan and exact private attachment bytes");
  async function expectDenied(status, cookie) {
    const response = await send(upload.url, { status, cookie });
    requireCheck(
      !response.headers["content-disposition"] &&
        !response.bytes.includes(bytes)
    );
  }
  step = "anonymous file denial";
  await expectDenied(401);
  step = "other researcher file denial";
  await expectDenied(403, other.cookie);
  passed.push("anonymous and unrelated researcher access denied");

  if (drill) {
    console.log("SYNTHETIC_SNAPSHOT_WINDOW");
    await new Promise(resolve => setTimeout(resolve, 90_000));
  }

  step = "applicant erasure and object deletion queue";
  const result = await erase(applicant);
  requireCheck(
    result.deletedDraftApplications === 1 &&
      result.queuedStorageDeletions === 1 &&
      result.storageDeletionStatus === "pending"
  );
  step = "file record removal";
  await expectDenied(404, other.cookie);
  passed.push("draft deleted, file record gone, object deletion queued");
  step = "second researcher erasure";
  const cleanup = await erase(other);
  requireCheck(
    cleanup.deletedDraftApplications === 0 &&
      cleanup.queuedStorageDeletions === 0
  );
  passed.push("both accounts erased and sessions invalidated");
}

try {
  await run();
  console.log(JSON.stringify({ ok: true, passed }));
} catch {
  // API responses, request options, cookies, paths and errors stay private.
  const failed = step;
  process.exitCode = 1;
  let cleanupFailures = 0;
  for (const account of accounts) {
    if (account.erased) continue;
    try {
      await erase(account);
    } catch {
      cleanupFailures++;
    }
  }
  console.error(JSON.stringify({ ok: false, passed, failed, cleanupFailures }));
}
