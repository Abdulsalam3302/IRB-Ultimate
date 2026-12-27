/** Actual-source browser regression. All API/provider traffic is synthetic and intercepted.
 * Run: node scripts/e2e-roles.mjs
 * No database, credentials, repository dotenv, or external network is required.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = await mkdtemp(path.join(tmpdir(), "irb-governance-"));
const checks = [];
const sourceFiles = [
  "client/src/main.tsx",
  "client/src/App.tsx",
  "client/src/components/Governance.tsx",
  ...["CommitteeWork", "DecisionBar", "DecisionLog", "DecisionReceipt", "DecisionSummary", "RecordActions", "WaitingList", "ApplicantStatus", "ApplicationFiles", "OwnerOversight"].map(
    name => `client/src/components/${name}.tsx`
  ),
  "client/src/lib/decision.ts",
  ...["Profile", "AdminDashboard", "ReviewDashboard", "ApplicationDetail", "QuickReview", "Dashboard"].map(
    name => `client/src/pages/${name}.tsx`
  ),
  "scripts/e2e-roles.mjs",
];
const sourceHashes = Object.fromEntries(
  await Promise.all(
    sourceFiles.map(async file => [
      file,
      createHash("sha256")
        .update(await readFile(path.join(root, file)))
        .digest("hex"),
    ])
  )
);
const check = (name, condition) => {
  assert.ok(condition, name);
  checks.push({ name, passed: true });
};
await symlink(
  path.join(root, "node_modules"),
  path.join(output, "node_modules"),
  "dir"
);
await writeFile(
  path.join(output, "index.html"),
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/' +
    path.join(root, "client/src/main.tsx") +
    '"></script></body></html>'
);
const server = await createServer({
  configFile: false,
  envDir: false,
  root: output,
  publicDir: path.join(root, "client/public"),
  cacheDir: path.join(output, ".vite"),
  plugins: [
    {
      name: "synthetic-fixture-tailwind-source",
      enforce: "pre",
      transform(code, id) {
        // Tailwind's automatic scan follows the disposable Vite root. Preserve the
        // actual stylesheet and explicitly include the unchanged application files.
        if (id.split("?")[0] === path.join(root, "client/src/index.css")) {
          return `${code}\n@source ${JSON.stringify(path.join(root, "client/src"))};\n`;
        }
      },
    },
    react(),
    tailwindcss(),
  ],
  logLevel: "error",
  envPrefix: "IRB_SYNTHETIC_FIXTURE_UNUSED_",
  define: Object.fromEntries(
    Object.entries({
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_ANON_KEY: "",
      VITE_API_URL: "",
      VITE_PUBLIC_SITE_URL: "",
    }).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])
  ),
  resolve: {
    alias: {
      "@": path.join(root, "client/src"),
      "@shared": path.join(root, "shared"),
      "@assets": path.join(root, "attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  server: {
    // A fixture must never navigate away because a different route was edited.
    hmr: false,
    host: "127.0.0.1",
    port: 0,
    fs: { strict: true, allow: [root, output], deny: ["**/.env*", "**/.*"] },
  },
});
let browser;
let base;
const candidate = {
  id: 714,
  memberNumber: 13,
  name: "Synthetic Candidate",
  email: "candidate@example.invalid",
  seat: null,
  isSenior: null,
  role: "user",
  isQualified: false,
};
const contact = "+12025550123";
const timestamp = "2026-01-01T00:00:00.000Z";
const requestNumber = 42;
const appealNumber = 41;
const round = 2;
const grounds =
  "The revised consent procedure was attached in this submission.";
const reference = "Synthetic appointment record 123";
const title = "Synthetic protocol";
const tab = (page, name) =>
  page.locator('[role=tab][id$="-trigger-' + name + '"]');
const mutations = new Set([
  "governance.setPhone",
  "governance.search",
  "governance.appeal",
  "governance.resolve",
  "work.act",
  "decide.act",
  "decide.requestChanges",
  "admin.addCommitteeMember",
  "admin.removeCommitteeMember",
  "admin.retractApplication",
  "admin.reopenDecision",
  "admin.correctRecord",
  "admin.approvalRegisterCsv",
]);
const lists = new Set([
  "adverseEvents.byApplication",
  "amendments.byApplication",
  "literature.searchByApplication",
  "review.getByApplication",
  "review.myAllReviews",
  "notification.myNotifications",
  "admin.allCommitteeMembers",
  "admin.allApplications",
  "admin.allUsers",
  "admin.supportTickets",
  "certificateRegister.list",
  "institution.adminList",
]);
const revision = "a".repeat(64);
const irbNumber = "IRB-SA-2026-SYNTHETIC00000000042";
const nextNumber = 43;
const reason = "The study design cannot answer the research question.";
const reasonAr = "تصميم الدراسة لا يجيب عن سؤال البحث.";
const longTitle = "Knowledge of safe insulin storage among adults visiting primary care centres in Al-Ahsa: a cross-sectional survey";

/** Each fixture is one signed-in person with their own browser context. Studies
 * share one synthetic record so a decision is visible to the next person. */
async function fixture(lang, level, study = {}, options = {}) {
  const ar = lang === "ar";
  const owner = options.owner === true;
  const admin = level === "admin";
  const id = owner ? 500 : { user: 501, committee: 502, senior: 503, admin: 504 }[level];
  const user = {
    id, openId: "synthetic:" + id, role: admin ? "admin" : "user",
    name: options.shared ? "Research Office" : { user: "Dr. Sara Example", committee: "Dr. Omar Example", senior: "Dr. Huda Example", admin: "Dr. Ali Example" }[level],
    email: level + "@example.invalid", createdAt: timestamp, isOwner: owner, staffMfaRequired: level !== "user", authLevel: "aal2",
  };
  const profile = {
    level, appointed: level !== "user", appointmentKey: level === "user" ? null : "fixture-" + id,
    chairWorkspace: owner, issuanceEnabled: true, memberNumber: owner ? 1 : id - 499, phone: null,
  };
  const calls = [];
  const errors = [];
  let member = { ...candidate, level: "user", createdAt: timestamp, lastSignedIn: timestamp };
  const label = `${lang} ${owner ? "owner" : level} `;
  const expect = (name, condition) => check(label + name, condition);
  const inputs = name => calls.filter(call => call.name === name).map(call => call.input);
  const context = await browser.newContext({ viewport: { width: options.width ?? 390, height: options.width ? 900 : 844 }, serviceWorkers: "block", acceptDownloads: true });
  await context.addInitScript(language => localStorage.setItem("irb-lang", language), lang);
  study.votes ??= { approved: 0, rejected: 0 };
  study.status ??= "pending_admin";
  const waited = new Date(Date.now() - (study.minutes ?? 21) * 60_000).toISOString();
  const open = () => ["pending_admin", "under_review"].includes(study.status) && !study.held;
  const entry = (number, extra = {}) => ({
    id: number, round, title: number === requestNumber ? longTitle : "Second waiting study", type: "survey_questionnaire",
    category: study.category ?? "exempt", classified: true, committee: "Main research ethics committee", institutionId: null,
    submittedAt: number === requestNumber ? waited : new Date(Date.now() - 5 * 60_000).toISOString(),
    oneTap: (study.route ?? "standard") === "standard" && (study.category ?? "exempt") !== "full_board",
    route: study.route ?? "standard", revision, votes: { ...study.votes, needed: 2, mine: null }, invited: 0, ...extra,
  });
  const card = number => ({
    open: true, id: number, round, revision, intact: study.intact !== false,
    level: admin ? "administrator" : level === "senior" ? "senior" : "member", accountName: user.name,
    submittedAt: entry(number).submittedAt, institutionId: null, committee: entry(number).committee,
    category: entry(number).category, classified: true, categoryReason: "Anonymous adult survey with no sensitive questions and no intervention.",
    route: entry(number).route, oneTap: entry(number).oneTap,
    attention: study.notes ? [{ id: "no_placeholders", titleEn: "Some text looks unfinished", titleAr: "بعض النصوص تبدو غير مكتملة" }] : [],
    concerns: study.notes ? [
      { pass: "standards", domain: "privacy", signal: "red_flag", finding: "Phone numbers are collected with answers.", action: "Remove phone numbers or explain why they are needed." },
      { pass: "integrity", domain: "methodology", signal: "clarify", finding: "The sample size has no source.", action: "Explain how the sample size was chosen." },
    ] : [],
    votes: { ...study.votes, needed: 2, mine: level === "committee" ? study.mine ?? null : null },
    study: {
      title: entry(number).title, type: "survey_questionnaire", investigator: "Dr. Sara Example", institution: "Example University",
      objectives: "To measure how many adults store insulin correctly at home, and which groups need better advice.",
      methodology: "A ten minute anonymous paper questionnaire handed out in waiting rooms of four centres. No intervention, no follow-up and no change to usual care. Answers are entered twice and compared.",
      population: "Adults who use insulin", sample: "380", consent: "A short information sheet. Returning the form is consent.",
      risk: "No more than daily life.", privacy: "No names or numbers. Forms are kept in a locked cabinet and shredded after two years.",
    },
  });
  const app = number => {
    const appeal = number === appealNumber;
    const status = appeal ? (study.appeal?.outcome === "reopened" ? "resubmission_required" : "rejected") : study.status;
    const decided = appeal || ["approved", "rejected", "retracted"].includes(status);
    return {
      id: number, applicantId: 501, submissionCount: round, status, createdAt: timestamp, submittedAt: appeal ? timestamp : waited,
      researchTitle: appeal ? title + " 41" : longTitle, researchType: "survey_questionnaire", irbCategory: "exempt", aiCategory: "exempt",
      irbNumber: ["approved", "retracted"].includes(status) ? irbNumber : null, approvedAt: ["approved", "retracted"].includes(status) ? timestamp : null,
      retractedAt: status === "retracted" ? timestamp : null, retractionReason: status === "retracted" ? "Synthetic withdrawal reason." : null,
      principalInvestigator: "Dr. Sara Example", piInstitution: "Example University", piDepartment: "Family medicine", piEmail: "sara@example.invalid",
      researchObjectives: card(number).study.objectives, methodology: card(number).study.methodology,
      questionnaireFileUrl: "/uploads/501/questionnaire.pdf", supplementaryFilesJson: JSON.stringify([{ name: "Information sheet.pdf", url: "/uploads/501/sheet.pdf" }, { name: "Bad", url: "javascript:alert(1)" }]),
      authors: [], decisionVerified: decided, recordedDecision: decided ? status : null, humanDecisionAt: decided ? timestamp : null,
      decisionMethod: decided ? "senior" : null, decisionSignerName: decided ? "Dr. Huda Example" : null, decisionCommittee: decided ? "Main research ethics committee" : null,
      rejectionReason: appeal ? "Consent documentation missing." : study.reason ?? null,
      ...(level === "user" ? {} : { decisionRoute: "standard" }),
      screening: level === "user" && !decided ? { audience: "applicant", status: "completed" } : null,
    };
  };
  const logEntry = (number, action, extra = {}) => ({
    id: number, applicationId: number === 9 ? appealNumber : requestNumber, at: timestamp, actorName: "Research Office", actorLevel: "administrator",
    signer: "Dr. Huda Example", action, method: "administrator", committee: "Main research ethics committee", title: number === 9 ? title + " 41" : longTitle,
    category: "exempt", irbNumber: number === 9 ? null : irbNumber, reason: null, ...extra,
  });
  function respond(name, input) {
    switch (name) {
      case "auth.me": return user;
      case "notification.unreadCount": return 0;
      case "aiSwarm.amOwner": return { isOwner: owner };
      case "memberStatistics.directory": return { entries: [], next: null };
      case "governance.profile": return profile;
      case "governance.setPhone": profile.phone = input.phone || null; break;
      case "governance.search": return [member];
      case "decide.queue":
        return { level: card(requestNumber).level, entries: [...(open() && !(level === "committee" && study.mine) ? [entry(requestNumber)] : []),
          ...(options.alone ? [] : [entry(nextNumber)])] };
      case "decide.card":
        if (options.refused) return { fail: { code: -32003, message: "Independent committee access required.", data: { code: "FORBIDDEN", httpStatus: 403 } } };
        return input.applicationId === requestNumber && !open() ? { open: false, id: requestNumber } : card(input.applicationId);
      case "decide.act": {
        if (options.conflict) { study.status = "approved"; return { fail: { code: -32009, message: "This work item changed or was taken. Refresh the queue.", data: { code: "CONFLICT", httpStatus: 409 } } }; }
        const approved = input.decision === "approved";
        if (level === "committee") {
          study.mine = input.decision;
          study.votes[input.decision]++;
          if (study.votes[input.decision] < 2) return { final: false, votes: study.votes[input.decision], needed: 2 };
        }
        study.status = input.decision;
        study.reason = input.reason;
        return { final: true, votes: study.votes[input.decision], needed: 2, success: true, irbNumber: approved ? irbNumber : null,
          certificateUrl: approved ? "/synthetic" : null, certificatePending: options.pendingFile === true };
      }
      case "decide.requestChanges": study.status = "resubmission_required"; study.reason = input.reason; break;
      case "work.list": {
        const paused = study.held && (input.held || input.archived || input.applicationId);
        const approved = input.approved && study.status === "approved";
        return { editor: level !== "committee", senior: level === "senior", next: null, asOfMs: null,
          entries: paused || approved || (input.applicationId && open()) ? [{ ...entry(requestNumber), claim: study.held ? "held" : "open", reason: study.held || null, irbNumber: approved ? irbNumber : null }] : [] };
      }
      case "work.act":
        if (input.action === "hold") study.held = input.reason;
        if (input.action === "resume") study.held = null;
        break;
      case "admin.decisionLog": {
        const entries = [
          ...(study.corrected ? [logEntry(12, "record_corrected", { reason: study.corrected.reason, method: null })] : []),
          ...(study.status === "retracted" ? [logEntry(11, "admin_retracted", { reason: study.withdrawn })] : []),
          logEntry(10, "admin_approved"), logEntry(9, "admin_rejected", { method: "two_members", actorName: "Dr. Omar Example", signer: "Dr. Omar Example", actorLevel: "member", reason: "Consent documentation missing." }),
        ];
        return { entries: input.institutionId === undefined || input.institutionId === null ? entries : [], next: null };
      }
      case "admin.approvalRegisterCsv": return { filename: "approval-register.csv", csv: "\uFEFFIRB number\r\n" + irbNumber + "\r\n" };
      case "admin.retractApplication": study.status = "retracted"; study.withdrawn = input.reason; return { success: true, retractionCertificateUrl: null };
      case "admin.reopenDecision": break;
      case "admin.correctRecord": study.corrected = input; break;
      case "admin.operations":
        return { pendingReview: 0, pendingAdmin: 1, overdue: 0, tickets: 3, institutions: 0, accounts: 2, appeals: 1, team: { appointed: member.seat ? 1 : 0, senior: member.isSenior ? 1 : 0 },
          scope: { intake: "open", formalSubmission: true, certificateIssuance: true }, supervision: owner ? { visits: 3, views: 6, mailIssues: 0, escalated: 0, receipts: 1 } : null, queue: [] };
      case "admin.stats":
        return { total: 1, drafts: 1, revisions: 0, archived: 0, unverifiedDecisions: 0, approved: 0, pending: 0, rejected: 0, retracted: 0, submissions: 0, chatbot: 0, traditional: 1, avgProcessingDays: null };
      case "admin.allUsers": return [{ ...user, level: "admin", memberNumber: 1, lastSignedIn: timestamp }, member];
      case "admin.allCommitteeMembers":
        return member.seat ? [{ id: member.seat, userId: member.id, userName: member.name, userEmail: member.email, userRole: "user", isActive: true, isSenior: member.isSenior,
          isQualified: true, totalAssignments: 0, totalResponses: 0, totalApprovals: 0, totalRejections: 0 }] : [];
      case "admin.addCommitteeMember":
        member = { ...member, seat: 918, isSenior: input.isSenior, isQualified: true, level: input.isSenior ? "senior" : "committee" }; break;
      case "admin.removeCommitteeMember":
        member = { ...member, seat: null, isSenior: null, isQualified: false, level: "user" }; break;
      case "admin.allApplications":
        return [{ ...app(requestNumber), awaitingDecision: open(), applicantName: "Dr. Sara Example", applicantEmail: "sara@example.invalid", stage1AiScore: 91, stage2AiScore: 88 }];
      case "application.myApplications": return level === "user" ? [app(requestNumber), app(appealNumber)] : [];
      case "application.getById":
        // A senior member keeps no access to a study that was rejected or sent back.
        if (level === "senior" && ["rejected", "resubmission_required"].includes(study.status) && input.id === requestNumber)
          return { fail: { code: -32003, message: "FORBIDDEN", data: { code: "FORBIDDEN", httpStatus: 403 } } };
        return app(input.id);
      case "certificateRegister.list": return { entries: [], next: null };
      case "chair.profile": return { active: false, revision: 0, profileId: null, record: null, profiles: [] };
      case "governance.myAppeal": return study.appeal ?? null;
      case "governance.appeal":
        study.appeal = { id: 91, applicationId: input.applicationId, submissionCount: input.round, grounds: input.grounds, outcome: "pending", resolution: null, originalReason: "Consent documentation missing." }; break;
      case "governance.pending": return study.appeal?.outcome === "pending" ? [study.appeal] : [];
      case "governance.resolve": Object.assign(study.appeal, { outcome: input.outcome, resolution: input.resolution }); break;
      default:
        if (!lists.has(name)) errors.push("Unexpected procedure " + name);
        return [];
    }
    return { success: true };
  }
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base || (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/trpc/"))) {
      errors.push("Blocked unexpected origin or endpoint " + url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/trpc/")) return route.continue();
    const post = request.method() === "POST";
    const data = post ? request.postDataJSON() : JSON.parse(url.searchParams.get("input") || "{}");
    const batch = url.searchParams.get("batch") === "1";
    const responses = url.pathname.slice("/api/trpc/".length).split(",").map((name, index) => {
      const input = (batch ? data[index] : data)?.json;
      if (post !== mutations.has(name) || (post && url.searchParams.has("input"))) errors.push("Unexpected transport " + name);
      calls.push({ name, input });
      const value = respond(name, input ?? {});
      return value?.fail ? { error: { json: value.fail } } : { result: { data: { json: value } } };
    });
    // The server saved the decision, then the gateway dropped the reply.
    if (options.lostResponse && post && url.pathname.includes("decide.act")) return route.fulfill({ status: 504, body: "Synthetic response lost" });
    await route.fulfill({ json: batch ? responses : responses[0] });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  // The first page compiles the whole application.
  page.setDefaultNavigationTimeout(60000);
  const visit = async path => {
    await page.goto(base + path, { waitUntil: "networkidle" });
    expect(path + " loads without fixture or browser errors (" + errors.join(", ") + ")", !errors.length);
  };
  const snapshot = async name => {
    await page.mouse.move(1, 1);
    await page.locator("[data-sonner-toast]").first().waitFor({ state: "hidden" });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      expect(`${name} fits ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(output, `${lang}-${width}-${name}.png`), fullPage: options.viewportOnly !== true, animations: "disabled" });
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };
  const finish = async allowed => {
    const posted = calls.filter(call => mutations.has(call.name)).map(call => call.name);
    expect("only intended mutations occurred", JSON.stringify(posted) === JSON.stringify(allowed));
    expect("no uncaught errors or unexpected provider/API requests (" + errors.join(", ") + ")", !errors.length);
    await context.close();
  };
  // Count what a person actually has to tap.
  let taps = 0;
  const tap = async target => { taps++; await target.click(); };
  return { page, visit, snapshot, expect, inputs, finish, ar, admin, tap, taps: () => taps, study };
}

const target = { applicationId: requestNumber, round, revision };
const receiptOf = (page, kind) => page.locator(`[data-receipt="${kind}"]`);

/** A clean exempt or expedited study: open the link, tap once, done. */
async function oneTap(f, signer) {
  const { page, visit, snapshot, expect, inputs, ar, admin, tap, taps } = f;
  await visit("/review/42");
  const approve = page.locator('[data-decide="approve"]');
  await approve.waitFor();
  expect("the button is in reach without scrolling", await approve.evaluate(el => { const box = el.getBoundingClientRect(); return box.bottom <= innerHeight && box.height >= 44; }));
  expect("a clear check needs no warning on the button", (await approve.innerText()).startsWith(ar ? "موافقة\n" : "Approve\n"));
  expect("no checkbox, dialog or extra form", !(await page.locator("input[type=checkbox], [role=dialog], [role=alertdialog]").count()));
  expect("the name on the record is prefilled", (await page.locator("[data-signer]").inputValue()) === signer);
  await snapshot("review-clear");
  const started = Date.now();
  await tap(approve);
  await receiptOf(page, "approved").waitFor();
  expect(`approve takes one tap (${Date.now() - started} ms in the fixture)`, taps() === 1);
  assert.deepEqual(inputs("decide.act"), [{ ...target, decision: "approved", signerName: signer }]);
  const receipt = receiptOf(page, "approved");
  expect("receipt shows the number, the certificate and the public check",
    (await receipt.locator("[data-irb-number]").innerText()) === irbNumber &&
    await receipt.locator(`a[data-verify][href="/verify?n=${irbNumber}"]`).isVisible() &&
    await receipt.locator(admin ? 'a[data-certificate][href="/api/export/certificate/42"]' : `a[data-certificate][href="/api/export/public-certificate/${irbNumber}"]`).isVisible());
  expect("only an administrator is offered Withdraw", (await receipt.locator('[data-record="withdraw"]').count()) === Number(admin));
  expect("focus moves to the result", await receipt.locator("h2").evaluate(el => el === document.activeElement));
  await page.locator("a[data-next]").waitFor();
  expect("the next waiting study is offered", await page.locator('a[data-next][href="/review/43"]').isVisible());
  await snapshot("review-approved");
  await page.locator("a[data-next]").click();
  await page.getByText("Second waiting study").waitFor();
  expect("the next study opens fresh", inputs("decide.act").length === 1);
  await f.finish(["decide.act"]);
}

/** Open notes are listed and named on the button. Still one tap. */
async function withNotes(f) {
  const { page, visit, snapshot, expect, inputs, ar, tap } = f;
  await visit("/review/42");
  const approve = page.locator('[data-decide="approve"]');
  expect("the button says how many notes are open", (await approve.innerText()).includes(ar ? "موافقة مع 3 ملاحظات آلية" : "Approve with 3 open AI notes"));
  const notes = page.locator("[data-ai-result=notes] li");
  expect("every note is on screen, the serious one first", (await notes.count()) === 3 && (await notes.first().innerText()).startsWith(ar ? "مهم" : "Serious"));
  await snapshot("review-notes");
  await page.locator("[data-signer]").fill("Dr. Mona Example");
  await tap(approve);
  await receiptOf(page, "approved").waitFor();
  assert.deepEqual(inputs("decide.act"), [{ ...target, decision: "approved", acknowledged: true, signerName: "Dr. Mona Example" }]);
  await visit("/review/43");
  expect("the last name used on this device is remembered", (await page.locator("[data-signer]").inputValue()) === "Dr. Mona Example");
  await f.finish(["decide.act"]);
}

async function twoMembers(lang, study) {
  const first = await fixture(lang, "committee", study);
  await first.visit("/review/42");
  await first.page.locator("[data-decision-bar]").waitFor();
  const approve = first.page.locator('[data-decide="approve"]');
  first.expect("a member recommends and sees 1 of 2", /1 (of|من) 2/.test(await approve.innerText()) && (await approve.innerText()).includes(first.ar ? "أوصي بالموافقة" : "Recommend approval"));
  first.expect("a member cannot send a study back", !(await first.page.locator('[data-decide="changes"]').count()));
  await first.snapshot("member-review");
  await first.tap(approve);
  await receiptOf(first.page, "vote").waitFor();
  first.expect("a first vote issues nothing", !(await first.page.locator("[data-irb-number]").count()));
  await first.snapshot("member-vote");
  await first.visit("/reviews");
  first.expect("a voted study leaves this member's list", !(await first.page.locator('[data-waiting="42"]').count()));
  await first.finish(["decide.act"]);
  delete study.mine;
  const second = await fixture(lang, "committee", study);
  await second.visit("/review/42");
  const settle = second.page.locator('[data-decide="approve"]');
  second.expect("the second member is told this settles it", (await settle.innerText()).includes(second.ar ? "2 من 2" : "2 of 2. This issues the certificate"));
  await second.tap(settle);
  await receiptOf(second.page, "approved").waitFor();
  await second.finish(["decide.act"]);
}

/** Reject and Ask for changes open one text box with ready reasons. */
async function withReason(f, kind) {
  const { page, visit, snapshot, expect, inputs, ar, tap } = f;
  await visit("/application/42");
  const decide = page.locator(`[data-decide="${kind}"]`);
  await decide.waitFor();
  expect("the application page uses the same bar", await page.locator("[data-decision-bar]").isVisible() && !(await page.locator("input[type=checkbox]").count()));
  await snapshot(`application-staff-${kind}`);
  await tap(decide);
  const box = page.locator("#decision-reason");
  const send = page.locator("[data-send-reason]");
  expect("the box has focus and an empty reason cannot be sent", await box.evaluate(el => el === document.activeElement) && await send.isDisabled());
  const chips = page.locator("[data-decision-bar] form [role=group] button");
  expect("ready reasons are offered", (await chips.count()) >= 5);
  await tap(kind === "changes" ? page.locator("[data-ai-reasons]") : chips.nth(2));
  const text = await box.inputValue();
  expect("a chip fills the box", kind === "changes" ? text.includes("phone numbers") && text.includes("sample size") : text === (ar ? reasonAr : reason));
  await page.screenshot({ path: path.join(output, `${ar ? "ar" : "en"}-390-reason-${kind}.png`) });
  await tap(send);
  await receiptOf(page, kind === "changes" ? "changes" : "rejected").waitFor();
  expect("three taps with no typing", f.taps() === 3);
  if (kind === "changes") assert.deepEqual(inputs("decide.requestChanges"), [{ ...target, reason: text, signerName: "Dr. Huda Example" }]);
  else assert.deepEqual(inputs("decide.act"), [{ ...target, decision: "rejected", reason: text, signerName: "Dr. Huda Example" }]);
  // The senior member just lost access to the study. The receipt must stay.
  await page.waitForTimeout(300);
  expect("the result stays on screen after access ends", await receiptOf(page, kind === "changes" ? "changes" : "rejected").isVisible() && !(await page.getByText(longTitle).count()));
  await f.finish([kind === "changes" ? "decide.requestChanges" : "decide.act"]);
}

async function unsettled(lang) {
  const lost = await fixture(lang, "senior", {}, { lostResponse: true });
  await lost.visit("/review/42");
  await lost.tap(lost.page.locator('[data-decide="approve"]'));
  await lost.page.locator("[data-settled]").waitFor();
  lost.expect("after a lost reply the saved result shows and nothing is sent twice",
    lost.inputs("decide.act").length === 1 && (await lost.page.locator("[data-settled]").innerText()).includes(lost.ar ? "لا داعي لتكرار القرار" : "no need to repeat"));
  await lost.finish(["decide.act"]);
  const late = await fixture(lang, "admin", {}, { conflict: true });
  await late.visit("/review/42");
  await late.tap(late.page.locator('[data-decide="approve"]'));
  await late.page.locator("a[data-next]").waitFor();
  late.expect("a colleague got there first: said kindly, with the next one",
    (await late.page.locator("[data-settled]").innerText()).includes(late.ar ? "تولّى زميل" : "already taken care of") && await late.page.locator("a[data-next]").isVisible());
  await late.snapshot("review-settled");
  await late.finish(["decide.act"]);
  const refused = await fixture(lang, "senior", {}, { refused: true });
  await refused.visit("/review/42");
  await refused.page.getByRole("alert").waitFor();
  refused.expect("no study text without access", !(await refused.page.getByText(longTitle).count()) && await refused.page.getByRole("alert").isVisible());
  await refused.finish([]);
  const broken = await fixture(lang, "senior", { intact: false });
  await broken.visit("/review/42");
  await broken.page.locator('[data-decide="changes"]').waitFor();
  broken.expect("an unverified copy can only be sent back", !(await broken.page.locator('[data-decide="approve"], [data-decide="reject"]').count()) && await broken.page.locator('[data-decide="changes"]').isVisible());
  await broken.finish([]);
}

/** Approve from the list. The row stays put so a second tap cannot hit the next study. */
async function waitingList(f) {
  const { page, visit, snapshot, expect, inputs, tap } = f;
  await visit("/reviews");
  const row = page.locator('[data-waiting="42"]');
  await row.waitFor();
  expect("oldest first", (await page.locator("[data-waiting]").first().getAttribute("data-waiting")) === "42");
  expect("one list, no claims, slots or setup", !(await page.locator("[data-work], #chair-workspace").count()));
  await snapshot("list");
  await tap(row.locator('[data-decide="approve"]'));
  await receiptOf(page, "approved").waitFor();
  expect("one tap from the list, and the row keeps its place",
    f.taps() === 1 && (await page.locator("[data-waiting-list] ul > li").first().locator("[data-receipt]").count()) === 1);
  assert.deepEqual(inputs("decide.act"), [{ ...target, decision: "approved", signerName: "Dr. Huda Example" }]);
  await snapshot("list-approved");
  await visit("/reviews");
  await page.locator('[data-waiting="43"]').waitFor();
  expect("a decided study is gone from the list", !(await row.count()));
  await tab(page, "other").click();
  await page.locator('[data-scope="approved"]').click();
  await page.locator('[data-work-case="42"] a[data-verification-link]').waitFor();
  expect("approvals keep their public number", true);
  await f.finish(["decide.act"]);
}
async function openOnly(f) {
  await f.visit("/reviews");
  const row = f.page.locator('[data-waiting="42"]');
  await row.waitFor();
  f.expect("a study that needs reading has no list approval", !(await row.locator('[data-decide="approve"]').count()) && await row.locator("a[data-open]").isVisible());
  await f.snapshot("list-full-board");
  await f.finish([]);
}
async function holding(f) {
  const { page, visit, expect, inputs } = f;
  await visit("/reviews");
  await page.locator('[data-waiting="42"] [data-more]').click();
  await page.locator('[data-pause="hold"]').click();
  const save = page.locator("[data-pause-confirm]");
  expect("a hold needs a reason", await save.isDisabled());
  await page.getByRole("dialog").locator("textarea").fill("Waiting for a site letter.");
  await save.click();
  await page.locator('[data-waiting="42"]').waitFor({ state: "detached" });
  await tab(page, "other").click();
  await page.locator('[data-work="resume"]').click();
  await page.locator('[data-work-case="42"]').waitFor({ state: "detached" });
  const base = { applicationId: requestNumber, round };
  assert.deepEqual(inputs("work.act"), [{ ...base, action: "take" }, { ...base, action: "hold", reason: "Waiting for a site letter." }, { ...base, action: "resume" }]);
  await f.finish(["work.act", "work.act", "work.act"]);
}

async function applicant(lang, study) {
  const f = await fixture(lang, "user", study);
  const { page, visit, ar, expect, inputs, snapshot } = f;
  await visit("/admin");
  await page.getByText(ar ? "يتطلب صلاحية المسؤول." : "Admin access required.").waitFor();
  await visit("/reviews");
  await page.getByText(ar ? "يلزم تعيين ساري المفعول في اللجنة." : "An active committee appointment is required.").waitFor();
  expect("restricted pages never fetch queues or admin data", !inputs("decide.queue").length && !inputs("admin.operations").length && !inputs("admin.decisionLog").length);
  await visit("/profile");
  await tab(page, "activity").click();
  const phone = page.locator('input[type="tel"]');
  const save = page.locator('form:has(input[type="tel"]) button');
  for (const value of [contact, ""]) {
    await phone.fill(value);
    await save.click();
    await page.getByText(ar ? "حُفظ رقم الاتصال" : "Contact updated").first().waitFor();
    await page.locator('form:has(input[type="tel"]) button:disabled').waitFor();
    expect(value ? "contact saved" : "contact removed", inputs("governance.setPhone").at(-1)?.phone === value && (await phone.inputValue()) === value);
  }
  await visit("/dashboard");
  await snapshot("dashboard");
  await visit("/application/42");
  const status = page.locator("[data-applicant-status]");
  await status.waitFor();
  expect("an applicant reads a plain status and the 24-hour promise",
    (await status.getAttribute("data-applicant-status")) === "review" && (await status.innerText()).includes(ar ? "٢٤ ساعة" : "24 hours"));
  expect("an applicant never asks for the decision card", !inputs("decide.card").length && !(await page.locator("[data-decision-bar]").count()));
  expect("only safe files are linked", (await page.locator("#files a").count()) === 2);
  await snapshot("application-applicant");
  await visit("/application/" + appealNumber);
  const appeal = page.locator('form:has(textarea[name="grounds"])');
  await appeal.locator("textarea").fill("short");
  await appeal.locator("button").click();
  expect("short appeal cannot be sent", !inputs("governance.appeal").length && (await appeal.locator("textarea:invalid").count()) === 1);
  await appeal.locator("textarea").fill(grounds);
  await snapshot("appeal");
  await appeal.locator("button").click();
  await page.getByText(ar ? "بانتظار مراجعة مستقلة" : "Waiting for independent review").waitFor();
  assert.deepEqual(inputs("governance.appeal"), [{ applicationId: appealNumber, round, grounds }]);
  expect("pending appeal cannot be filed twice", !(await appeal.count()));
  await f.finish(["governance.setPhone", "governance.setPhone", "governance.appeal"]);
}
async function approvedApplicant(f) {
  await f.visit("/application/42");
  const status = f.page.locator('[data-applicant-status="approved"]');
  await status.waitFor();
  f.expect("an approved applicant gets the certificate and the public link",
    await status.locator('a[data-certificate][href="/api/export/certificate/42"]').isVisible() && await status.locator(`a[data-verification-link][href="/verify?n=${irbNumber}"]`).isVisible());
  await f.snapshot("application-approved");
  await f.finish([]);
}

async function appointment(f) {
  const { page, expect, inputs, snapshot, admin } = f;
  const search = page.locator('form:has(input[type="search"][required])');
  const field = search.locator("input");
  await field.fill("Sy");
  expect(
    "short directory query blocked",
    await search.locator("button").isDisabled()
  );
  const candidateRow = page
    .locator("button[aria-pressed]")
    .filter({ hasText: candidate.email });
  const queries = [candidate.name, candidate.email, contact];
  for (const query of queries) {
    await field.fill(query);
    expect("no stale directory result on edit", !(await candidateRow.count()));
    await search.locator("button").click();
    await candidateRow.waitFor();
  }
  assert.deepEqual(
    inputs("governance.search"),
    queries.map(query => ({ query }))
  );
  await candidateRow.click();
  const form = page.locator('form:has(input[name="specialization"])');
  const level = form.locator('select[name="level"]');
  if (admin) {
    assert.deepEqual(
      await level
        .locator("option")
        .evaluateAll(items => items.map(i => i.value)),
      ["", "committee", "senior"]
    );
    await level.selectOption("senior");
  } else expect("senior cannot grant senior or admin", !(await level.count()));
  await form.locator("button").click();
  expect(
    "appointment reference required",
    !inputs("admin.addCommitteeMember").length &&
      !!(await form.locator("input:invalid").count())
  );
  await form.locator('input[name="reference"]').fill(reference);
  await form.locator('input[name="specialization"]').fill("Bioethics");
  await form.locator('input[name="institution"]').fill("Example University");
  await snapshot(admin ? "admin-appointment" : "senior-appointment");
  await form.locator("button").click();
  await form.waitFor({ state: "detached" });
  assert.deepEqual(inputs("admin.addCommitteeMember"), [
    {
      userId: candidate.id,
      expectedSeat: null,
      isSenior: admin,
      qualificationReference: reference,
      specialization: "Bioethics",
      institution: "Example University",
    },
  ]);
  expect(
    "appointment clears directory results",
    !(await candidateRow.count()) && (await field.inputValue()) === ""
  );
}
const appointmentCalls = [
  ...Array(3).fill("governance.search"),
  "admin.addCommitteeMember",
];

async function senior(f) {
  const { page, visit, ar, expect, inputs, snapshot } = f;
  await visit("/reviews");
  await tab(page, "team").click();
  await appointment(f);
  await tab(page, "appeals").click();
  const appeal = page.locator('form:has(select[name="outcome"])');
  await appeal.getByText(grounds, { exact: false }).waitFor();
  const outcome = ar ? "upheld" : "reopened";
  const resolution = "Synthetic independent review recorded with a rationale.";
  await appeal.locator("select").selectOption(outcome);
  await appeal.locator("textarea").fill(resolution);
  await appeal.locator("button").click();
  expect("appeal requires independent reviewer declaration", !inputs("governance.resolve").length && (await appeal.locator("input:invalid").count()) === 1);
  await appeal.locator("input[type=checkbox]").check();
  await snapshot("senior-appeal");
  await appeal.locator("button").click();
  await appeal.waitFor({ state: "detached" });
  assert.deepEqual(inputs("governance.resolve"), [{ appealId: 91, applicationId: appealNumber, resolution, outcome, independent: true }]);
  await f.finish([...appointmentCalls, "governance.resolve"]);
}

/** Administrators open on what is waiting, then read and correct the log. */
async function admin(f) {
  const { page, visit, expect, inputs, snapshot, ar } = f;
  await visit("/admin");
  await page.locator('[data-waiting="43"]').waitFor();
  expect("the first thing shown is what needs action", (await tab(page, "now").getAttribute("aria-selected")) === "true");
  await snapshot("admin-now");
  await page.locator("[data-admin-more]").click();
  expect("nonowner admin cannot reach owner sections", !(await page.locator('[data-section="oversight"], [data-section="aiswarm"], [data-section="statistics"]').count()));
  await page.keyboard.press("Escape");
  await page.locator('[role="menu"]').waitFor({ state: "detached" });
  await tab(page, "decisions").click();
  const approved = page.locator('[data-log="10"]');
  await approved.waitFor();
  expect("the log says who, how and for which committee",
    (await approved.innerText()).includes("Dr. Huda Example") && (await approved.innerText()).includes("Research Office") &&
    (await approved.innerText()).includes(ar ? "قرار مباشر من مسؤول مخوّل واحد" : "Direct decision by one authorized administrator"));
  await snapshot("admin-decisions");
  await page.getByRole("searchbox").fill("omar");
  expect("search narrows the log", (await page.locator("[data-log]").count()) === 1);
  await page.getByRole("searchbox").fill("");
  const dialog = page.getByRole("dialog");
  const why = "Synthetic reason for the record.";
  await page.locator('[data-log="9"] [data-record="reopen"]').click();
  await dialog.locator("[name=reason]").fill(why);
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
  await approved.locator('[data-record="correct"]').click();
  await dialog.locator("[name=principalInvestigator]").fill("Dr. Sarah Example");
  await dialog.locator("[name=reason]").fill(why);
  await snapshot("admin-correct");
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
  await approved.locator('[data-record="withdraw"]').click();
  await dialog.locator("[name=reason]").fill(why);
  await dialog.locator("button[type=submit]").click();
  await page.locator('[data-log="11"]').waitFor();
  expect("a withdrawn approval offers no second withdrawal", !(await page.locator('[data-record="withdraw"]').count()));
  assert.deepEqual(inputs("admin.reopenDecision"), [{ applicationId: appealNumber, reason: why }]);
  assert.deepEqual(inputs("admin.correctRecord"), [{ applicationId: requestNumber, reason: why, changes: { principalInvestigator: "Dr. Sarah Example" } }]);
  assert.deepEqual(inputs("admin.retractApplication"), [{ applicationId: requestNumber, reason: why, signerName: "Dr. Ali Example" }]);
  const download = page.waitForEvent("download");
  await page.locator("[data-register-csv]").click();
  expect("the approval register downloads", (await download).suggestedFilename() === "approval-register.csv");
  await tab(page, "applications").click();
  await page.getByText(longTitle).waitFor();
  await snapshot("admin-applications");
  await tab(page, "committee").click();
  await appointment(f);
  await f.finish(["admin.reopenDecision", "admin.correctRecord", "admin.retractApplication", "admin.approvalRegisterCsv", ...appointmentCalls]);
}

async function outcome(f, scenario) {
  const { page, visit, expect, ar } = f;
  await visit("/application/" + appealNumber);
  await page.getByText(scenario.appeal.resolution).first().waitFor();
  expect(
    "resolved appeal cannot be filed twice",
    !(await page.locator('[name="grounds"]').count())
  );
  const revision = page.locator('a[href="/apply/' + appealNumber + '/stage1"]');
  expect(
    "only reopened cases offer revision",
    (await revision.count()) > 0 === !ar
  );
  await f.finish([]);
}

async function owner(f) {
  const { page, visit, expect, ar, inputs } = f;
  const section = async name => {
    if (!await tab(page, name).count()) {
      await page.locator("[data-admin-more]").click();
      await page.locator('[data-section="' + name + '"]').click();
    } else await tab(page, name).click();
  };
  await visit("/profile");
  await tab(page, "activity").click();
  await page.getByText("#1", { exact: true }).first().waitFor();
  await visit("/admin");
  await page.locator("[data-admin-more]").click();
  expect(
    "owner has exclusive oversight and AI sections",
    (await page.locator('[data-section="oversight"]').isVisible()) &&
      (await page.locator('[data-section="aiswarm"]').isVisible())
  );
  await page.keyboard.press("Escape");
  await page.locator('[role="menu"]').waitFor({ state: "detached" });
  await section("users");
  const row = page.locator("tbody tr").filter({ hasText: candidate.email });
  const ownerRow = page
    .locator("tbody tr")
    .filter({ hasText: "admin@example.invalid" });
  await ownerRow.waitFor();
  expect("owner is protected", !(await ownerRow.locator("button").count()));
  const dialog = page.getByRole("dialog");
  const level = dialog.locator("select[name=level]");
  const role = ar ? "تغيير الدور" : "Change role";
  const action = page.getByRole("button", { name: role, exact: true });
  const complete = async (value, choices) => {
    await action.click();
    assert.deepEqual(
      await level
        .locator("option")
        .evaluateAll(items => items.map(item => item.value)),
      choices
    );
    await level.selectOption(value);
    if (value === "user") {
      const confirmation = dialog.locator("input[name=confirmRemoval]");
      await dialog.locator("form button").click();
      expect(
        "removal requires confirmation",
        !inputs("admin.removeCommitteeMember").length
      );
      await confirmation.check();
    } else {
      await dialog.locator("input[name=reference]").fill(reference);
    }
    await dialog.locator("form button").click();
    await dialog.waitFor({ state: "detached" });
  };
  await complete("committee", ["", "committee", "senior"]);
  await row
    .getByText(ar ? "عضو لجنة" : "Committee member", { exact: true })
    .waitFor();
  await complete("senior", ["", "senior", "user"]);
  await row
    .getByText(ar ? "عضو لجنة أول" : "Senior committee member", { exact: true })
    .waitFor();
  await section("committee");
  await complete("committee", ["", "committee", "user"]);
  await section("users");
  await row
    .getByText(ar ? "عضو لجنة" : "Committee member", { exact: true })
    .waitFor();
  await complete("user", ["", "senior", "user"]);
  await row.getByText(ar ? "مقدم طلب" : "Applicant", { exact: true }).waitFor();
  assert.deepEqual(
    inputs("admin.addCommitteeMember").map(x => x.expectedSeat),
    [null, { id: 918, isSenior: false }, { id: 918, isSenior: true }]
  );
  assert.deepEqual(inputs("admin.removeCommitteeMember"), [
    { id: 918, expectedSenior: false },
  ]);
  expect(
    "users and committee tabs promote, demote and remove without stale roles",
    true
  );
  await f.finish([
    "admin.addCommitteeMember",
    "admin.addCommitteeMember",
    "admin.addCommitteeMember",
    "admin.removeCommitteeMember",
  ]);
}

try {
  await server.listen();
  base = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch({ headless: true });
  for (const lang of ["en", "ar"]) {
    await oneTap(await fixture(lang, "senior"), "Dr. Huda Example");
    await oneTap(await fixture(lang, "admin", {}, { shared: true }), "Research Office");
    await withNotes(await fixture(lang, "admin", { route: "attention", notes: true }));
    await twoMembers(lang, { category: "expedited" });
    await withReason(await fixture(lang, "senior"), "reject");
    await withReason(await fixture(lang, "senior", { route: "attention", notes: true, category: "full_board" }), "changes");
    await unsettled(lang);
    await waitingList(await fixture(lang, "senior"));
    await openOnly(await fixture(lang, "senior", { route: "attention", notes: true, category: "full_board", minutes: 1700 }));
    await holding(await fixture(lang, lang === "en" ? "admin" : "senior"));
    const study = { minutes: 130 };
    await applicant(lang, study);
    await senior(await fixture(lang, "senior", study));
    await outcome(await fixture(lang, "user", study), study);
    await approvedApplicant(await fixture(lang, "user", { status: "approved" }));
    await admin(await fixture(lang, "admin", { status: "approved" }));
    await owner(await fixture(lang, "admin", {}, { owner: true }));
  }
} catch (error) {
  checks.push({ name: error.message, passed: false });
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
  const unchanged = (
    await Promise.all(
      sourceFiles.map(
        async file =>
          createHash("sha256")
            .update(await readFile(path.join(root, file)))
            .digest("hex") === sourceHashes[file]
      )
    )
  ).every(Boolean);
  const receipt = {
    testedAt: new Date().toISOString(),
    scope:
      "Real English and Arabic React routes. All API calls intercepted on loopback. No live activity, server authorization or decision issuance tested.",
    sourceHashes,
    sourceUnchangedDuringRun: unchanged,
    checks,
  };
  await writeFile(
    path.join(output, "receipt.json"),
    JSON.stringify(receipt, null, 2)
  );
  console.log(
    JSON.stringify(
      {
        passed: checks.filter(c => c.passed).length,
        failed: checks.filter(c => !c.passed),
        sourceUnchangedDuringRun: unchanged,
        receipt: path.join(output, "receipt.json"),
      },
      null,
      2
    )
  );
  if (!unchanged) process.exitCode = 1;
}
