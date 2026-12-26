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
  "client/src/components/DirectApproval.tsx",
  "client/src/components/CommitteeWork.tsx",
  "client/src/components/OwnerOversight.tsx",
  ...["Profile", "AdminDashboard", "ReviewDashboard", "ApplicationDetail"].map(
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
const clearPanel = Object.fromEntries(
  ["methodology", "ethics", "regulatory", "advocacy", "privacy", "scientific"]
    .map(domain => [domain, { signal: "clear", finding: "No concerns.", action: "" }])
);
const tab = (page, name) =>
  page.locator('[role=tab][id$="-trigger-' + name + '"]');
const mutations = new Set([
  "governance.setPhone",
  "governance.search",
  "governance.appeal",
  "governance.resolve",
  "review.submitReview",
  "work.act",
  "admin.addCommitteeMember",
  "admin.removeCommitteeMember",
  "admin.finalDecision",
  "admin.retractApplication",
]);
const lists = new Set([
  "adverseEvents.byApplication",
  "amendments.byApplication",
  "literature.searchByApplication",
  "application.myApplications",
  "review.getByApplication",
  "notification.myNotifications",
  "admin.allCommitteeMembers",
  "admin.allApplications",
  "admin.allUsers",
]);

// Each locale gets one synthetic case carried from applicant to independent senior
// and back. Browser contexts never share identity, local storage or query caches.
async function fixture(lang, level, scenario, options = {}) {
  const ar = lang === "ar";
  const owner = options.owner === true;
  const submissionRound = options.recordsReview ? 1 : round;
  const admin = level === "admin";
  const appointed = level !== "user" && options.appointed !== false;
  const id = owner
    ? 500
    : { user: 501, committee: 502, senior: 503, admin: 504 }[level];
  const user = {
    id,
    openId: "synthetic:" + id,
    role: admin ? "admin" : "user",
    name: "Synthetic " + level,
    email: level + "@example.invalid",
    createdAt: timestamp,
    isOwner: owner,
    staffMfaRequired: level !== "user",
    authLevel: "aal2",
  };
  const profile = {
    level,
    appointed,
    appointmentKey: appointed ? "fixture-" + id : null,
    chairWorkspace: owner,
    issuanceEnabled: options.issuanceEnabled !== false,
    memberNumber: owner ? 1 : id - 499,
    phone: null,
  };
  const calls = [];
  let member = {
    ...candidate,
    level: "user",
    createdAt: timestamp,
    lastSignedIn: timestamp,
  };
  const errors = [];
  const label = lang + " " + (owner ? "owner" : level) + " ";
  const expect = (name, condition) => check(label + name, condition);
  const inputs = name =>
    calls.filter(call => call.name === name).map(call => call.input);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  await context.addInitScript(
    language => localStorage.setItem("irb-lang", language),
    lang
  );
  const app = id => {
    const closed = id === appealNumber;
    const status = closed
      ? scenario.appeal?.outcome === "reopened"
        ? "resubmission_required"
        : "rejected"
      : scenario.decision || "pending_admin";
    return {
      id,
      applicantId: 501,
      submissionCount: submissionRound,
      status,
      createdAt: timestamp,
      submittedAt: timestamp,
      researchTitle: title + " " + id,
      researchType: options.recordsReview ? "retrospective" : "observational",
      irbCategory: options.expedited ? "expedited" : "full_board",
      decisionRoute: options.expedited ? "standard" : "attention",
      ...(options.direct && { approvalPlan: { mayExpedite: !!options.expedited, recordsReview: !!options.recordsReview } }),
      ...(options.recordsReview && {
        retrospectiveDataSource: "Synthetic hospital, anonymous aggregate records only.",
        screening: {
          status: "escalated", outcome: "human_review_required",
          stage1: { score: 90 }, stage2: { score: 86, feedback: "Verify the data release." },
          swarm: {
            integrity: clearPanel,
            standards: { ...clearPanel, privacy: { signal: "clarify", finding: "Confirm anonymity.", action: "Check the export." } },
          },
        },
      }),
      irbNumber: status === "approved" ? "SYNTHETIC-IRB-42" : null,
      approvedAt: status === "approved" ? timestamp : null,
      retractedAt: status === "retracted" ? timestamp : null,
      principalInvestigator: "Synthetic user",
      piInstitution: "Example University",
      authors: [],
      decisionVerified: Boolean(closed || scenario.decision),
      humanDecisionAt: closed || scenario.decision ? timestamp : null,
      rejectionReason: closed ? "Consent documentation missing." : null,
    };
  };
  let claim = options.claim ?? "open";
  let assigned = false;
  let resolved = false;
  const editor = admin || level === "senior";
  function respond(name, input) {
    switch (name) {
      case "memberStatistics.directory":
        return { entries: [], next: null };
      case "work.list": {
        const approved = input.approved && editor && scenario.decision === "approved";
        const visible = approved || (!input.approved && (editor || !assigned) && !resolved && !scenario.decision &&
          (input.applicationId ? input.applicationId === requestNumber :
           input.held ? claim === "held" : input.archived ? claim === "archived" :
           claim !== "held" && claim !== "archived"));
        const entries = visible ? [{
          id: requestNumber,
          round: submissionRound,
          title: editor ? title + " " + requestNumber : null,
          category: app(requestNumber).irbCategory,
          submittedAt: timestamp,
          claim: approved ? "open" : claim,
          irbNumber: approved ? "SYNTHETIC-IRB-42" : null,
          claimToken: claim === "taken" || claim === "mine" ? "synthetic-claim" : null,
          canReview: !editor && !assigned,
          assigned,
          reviewed: assigned && !!scenario.recommendation,
          reviewCount: Number(!!scenario.recommendation),
          slots: options.expedited ? 1 : 5,
          expiresAt: null,
          holder: claim === "taken" && admin ? "Synthetic editor" : null,
          reason: null,
        }] : [];
        return { entries, editor, senior: level === "senior", next: null,
          asOfMs: editor && !input.approved && !input.held && !input.archived
            ? Date.parse(timestamp) + 48 * 60_000 : null };
      }
      case "work.plan":
        return { draft: "Please clarify how participants will be informed." };
      case "work.reviewers":
        return [{ id: 918, name: candidate.name }];
      case "work.act":
        if (input.action === "review") assigned = true;
        if (input.action === "revise") resolved = true;
        claim = { take: "mine", hold: "held", archive: "archived",
          resume: "open", restore: "open", release: "open" }[input.action] ?? claim;
        break;
      case "auth.me":
        return user;
      case "notification.unreadCount":
        return 0;
      case "aiSwarm.amOwner":
        return { isOwner: owner };
      case "admin.operations":
        return {
          pendingReview: 0,
          pendingAdmin: 0,
          overdue: 0,
          tickets: 0,
          institutions: 0,
          accounts: 2,
          appeals: 0,
          team: {
            appointed: member.seat ? 1 : 0,
            senior: member.isSenior ? 1 : 0,
          },
          scope: {
            intake: "preparation",
            formalSubmission: false,
            certificateIssuance: false,
          },
          supervision: owner
            ? { visits: 3, views: 6, mailIssues: 0, escalated: 0, receipts: 1 }
            : null,
          queue: [],
        };
      case "admin.stats":
        return {
          total: 1,
          drafts: 1,
          revisions: 0,
          archived: 0,
          unverifiedDecisions: 0,
          approved: 0,
          pending: 0,
          rejected: 0,
          retracted: 0,
          submissions: 0,
          chatbot: 0,
          traditional: 1,
          avgProcessingDays: null,
        };
      case "governance.profile":
        return profile;
      case "governance.setPhone":
        profile.phone = input.phone || null;
        break;
      case "governance.search":
        return [member];
      case "admin.allUsers":
        return [
          { ...user, level: "admin", memberNumber: 1, lastSignedIn: timestamp },
          member,
        ];
      case "admin.allCommitteeMembers":
        return member.seat
          ? [
              {
                id: member.seat,
                userId: member.id,
                userName: member.name,
                userEmail: member.email,
                userRole: "user",
                isActive: true,
                isSenior: member.isSenior,
                isQualified: true,
                totalAssignments: 0,
                totalResponses: 0,
                totalApprovals: 0,
                totalRejections: 0,
              },
            ]
          : [];
      case "admin.addCommitteeMember":
        member = {
          ...member,
          seat: 918,
          isSenior: input.isSenior,
          isQualified: true,
          level: input.isSenior ? "senior" : "committee",
        };
        break;
      case "admin.removeCommitteeMember":
        member = {
          ...member,
          seat: null,
          isSenior: null,
          isQualified: false,
          level: "user",
        };
        break;
      case "application.getById":
        return app(input.id);
      case "chair.profile": {
        if (!owner || !options.recordsReview) errors.push("Unexpected chair profile request");
        const record = {
          issuingInstitution: "Example University", committeeName: "Synthetic committee",
          ncbeRegistrationReference: "Example registration", signatoryAuthorizationReference: "Example appointment",
          qualificationReference: "Example qualification", validFrom: "2025-01-01", validUntil: null,
        };
        return { active: true, revision: 3, profileId: 1, record, profiles: [{ id: 1, revision: 3, record }] };
      }
      case "admin.signingDefaults":
        if (!options.direct) return {
          issuingInstitution: "", ncbeRegistrationReference: "", signatoryAuthorizationReference: "",
        };
        return {
          issuingInstitution: "Example University",
          ncbeRegistrationReference: "Example registration",
          signatoryAuthorizationReference: "Example appointment",
        };
      case "governance.myAppeal":
        return scenario.appeal;
      case "governance.appeal":
        scenario.appeal = {
          id: 91,
          applicationId: input.applicationId,
          submissionCount: input.round,
          grounds: input.grounds,
          outcome: "pending",
          resolution: null,
          originalReason: app(input.applicationId).rejectionReason,
        };
        break;
      case "governance.pending":
        return scenario.appeal?.outcome === "pending" ? [scenario.appeal] : [];
      case "governance.resolve":
        Object.assign(scenario.appeal, {
          outcome: input.outcome,
          resolution: input.resolution,
        });
        break;
      case "governance.cases":
        return scenario.decision ? [] : [{ id: requestNumber, title, round: submissionRound }];
      case "admin.retractApplication":
        scenario.decision = "retracted";
        break;
      case "admin.finalDecision":
        scenario.decision = input.decision;
        return { success: true, irbNumber: input.decision === "approved" ? "SYNTHETIC-IRB-42" : null };
      case "review.myAllReviews":
        return level === "committee" && scenario.recommendation
          ? [scenario.recommendation]
          : [];
      case "review.myPendingReviews":
        return level === "committee" && assigned && !scenario.recommendation
          ? [
              {
                id: 81,
                applicationId: requestNumber,
                application: app(requestNumber),
                status: "pending",
                expiresAt: new Date(Date.now() + 3600000).toISOString(),
              },
            ]
          : [];
      case "review.submitReview":
        scenario.recommendation = {
          id: input.reviewId,
          status: input.decision,
          comments: input.comments,
          application: app(requestNumber),
        };
        return {
          success: true,
          approvals: +(input.decision === "approved"),
          rejections: +(input.decision === "rejected"),
        };
      default:
        if (!lists.has(name)) errors.push("Unexpected procedure " + name);
        return [];
    }
    return { success: true };
  }
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      url.origin !== base ||
      (url.pathname.startsWith("/api/") &&
        !url.pathname.startsWith("/api/trpc/"))
    ) {
      errors.push("Blocked unexpected origin or endpoint " + url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/trpc/")) return route.continue();
    const post = request.method() === "POST";
    const data = post
      ? request.postDataJSON()
      : JSON.parse(url.searchParams.get("input") || "{}");
    const batch = url.searchParams.get("batch") === "1";
    const responses = url.pathname
      .slice("/api/trpc/".length)
      .split(",")
      .map((name, index) => {
        const input = (batch ? data[index] : data)?.json;
        if (
          post !== mutations.has(name) ||
          (post && url.searchParams.has("input"))
        )
          errors.push("Unexpected transport " + name);
        calls.push({ name, input });
        return { result: { data: { json: respond(name, input) } } };
      });
    if (options.lostResponse && post && url.pathname.includes("admin.finalDecision")) {
      // The mock committed the decision before the gateway dropped the receipt.
      return route.fulfill({ status: 504, body: "Synthetic response lost" });
    }
    await route.fulfill({ json: batch ? responses : responses[0] });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  const visit = async path => {
    await page.goto(base + path, { waitUntil: "networkidle" });
    expect(
      path +
        " loads without fixture or browser errors (" +
        errors.join(", ") +
        ")",
      !errors.length
    );
  };
  const snapshot = async name => {
    // A mobile button can sit under the new toast. Hovering the notification
    // pauses its accessible dismissal timer until the pointer leaves.
    await page.mouse.move(1, 1);
    await page
      .locator("[data-sonner-toast]")
      .first()
      .waitFor({ state: "hidden" });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    expect(
      name + " fits mobile viewport",
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1
      )
    );
    await page.screenshot({
      path: path.join(output, lang + "-" + name + ".png"),
      fullPage: true,
      animations: "disabled",
    });
  };
  const finish = async allowed => {
    const posted = calls
      .filter(call => mutations.has(call.name))
      .map(call => call.name);
    expect(
      "only intended mutations occurred",
      JSON.stringify(posted) === JSON.stringify(allowed)
    );
    expect(
      "no uncaught errors or unexpected provider/API requests (" +
        errors.join(", ") +
        ")",
      !errors.length
    );
    await context.close();
  };
  return { page, visit, snapshot, expect, inputs, finish, ar, admin };
}

async function applicant(f) {
  const { page, visit, ar, expect, inputs, snapshot } = f;
  await visit("/admin");
  await page
    .getByText(ar ? "يتطلب صلاحية المسؤول." : "Admin access required.")
    .waitFor();
  await visit("/reviews");
  await page
    .getByText(
      ar
        ? "يلزم تعيين ساري المفعول في اللجنة."
        : "An active committee appointment is required."
    )
    .waitFor();
  expect(
    "restricted pages never fetch queues or admin data",
    !inputs("review.myPendingReviews").length && !inputs("admin.stats").length
  );
  await visit("/profile");
  await tab(page, "activity").click();
  const phone = page.locator('input[type="tel"]');
  const save = page.locator('form:has(input[type="tel"]) button');
  for (const value of [contact, ""]) {
    await phone.fill(value);
    await save.click();
    await page
      .getByText(ar ? "حُفظ رقم الاتصال" : "Contact updated")
      .first()
      .waitFor();
    await page.locator('form:has(input[type="tel"]) button:disabled').waitFor();
    expect(
      value ? "contact saved" : "contact removed",
      inputs("governance.setPhone").at(-1)?.phone === value &&
        (await phone.inputValue()) === value
    );
  }
  await visit("/application/" + appealNumber);
  const appeal = page.locator('form:has(textarea[name="grounds"])');
  await appeal.locator("textarea").fill("short");
  await appeal.locator("button").click();
  expect(
    "short appeal cannot be sent",
    !inputs("governance.appeal").length &&
      (await appeal.locator("textarea:invalid").count()) === 1
  );
  await appeal.locator("textarea").fill(grounds);
  await snapshot("appeal");
  await appeal.locator("button").click();
  await page
    .getByText(ar ? "بانتظار مراجعة مستقلة" : "Waiting for independent review")
    .waitFor();
  assert.deepEqual(inputs("governance.appeal"), [
    { applicationId: appealNumber, round, grounds },
  ]);
  expect("pending appeal cannot be filed twice", !(await appeal.count()));
  await f.finish([
    "governance.setPhone",
    "governance.setPhone",
    "governance.appeal",
  ]);
}

async function committee(f) {
  const { page, visit, ar, expect, inputs, snapshot } = f;
  await visit("/reviews");
  const claimReview = page.locator('[data-work="review"]');
  await claimReview.waitFor();
  expect("unassigned reviewer sees no title or editor actions",
    !(await page.getByText(title, { exact: false }).count()) &&
    !(await page.locator('[data-work="take"]').count()));
  await claimReview.click();
  const review = page.getByRole("button", {
    name: ar ? "مراجعة" : "Review",
    exact: true,
  });
  await review.waitFor();
  await claimReview.waitFor({ state: "detached" });
  await page.locator("#assignment-42:focus").waitFor();
  expect("assignment scroll targets the claimed protocol", await page.locator("#assignment-42").isVisible());
  assert.deepEqual(inputs("work.act"), [{ action: "review", applicationId: requestNumber, round }]);
  expect(
    "no appointment or appeals authority",
    !(await tab(page, "appointment").count()) &&
      !(await tab(page, "decisions").count())
  );
  await snapshot("committee");
  await review.click();
  const dialog = page.getByRole("dialog");
  const approve = dialog.getByRole("button", {
    name: ar ? "أوصي بالقبول" : "Recommend approval",
  });
  const reject = dialog.getByRole("button", {
    name: ar ? "أوصي بالرفض" : "Recommend rejection",
  });
  expect(
    "both actions require reasons",
    (await approve.isDisabled()) && (await reject.isDisabled())
  );
  const comments = "Synthetic independent recommendation.";
  await dialog.locator("textarea").fill(comments);
  expect(
    "both actions require conflict declaration",
    (await approve.isDisabled()) && (await reject.isDisabled())
  );
  await dialog.locator("input[type=checkbox]").check();
  await (ar ? reject : approve).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(inputs("review.submitReview"), [
    {
      reviewId: 81,
      comments,
      decision: ar ? "rejected" : "approved",
      independent: true,
    },
  ]);
  await tab(page, "history").click();
  await page.getByText(comments).waitFor();
  await visit("/application/" + requestNumber);
  await page
    .getByText(title + " " + requestNumber)
    .first()
    .waitFor();
  expect(
    "recommendation grants no final decision form",
    !(await page.locator('[name="decision"]').count())
  );
  await f.finish(["work.act", "review.submitReview"]);
}

async function queue(f) {
  const { page, visit, inputs, ar, admin, expect, snapshot } = f;
  const row = page.locator('[data-work-case="' + requestNumber + '"]');
  const act = action => row.locator('[data-work="' + action + '"]');
  const filter = scope => page.locator('[data-scope="' + scope + '"]').click();
  const dialog = page.getByRole("dialog");
  const confirm = action => dialog.locator('[data-confirm-work="' + action + '"]');
  await visit("/reviews");
  if (admin) {
    await act("release").click();
    await confirm("release").click();
  } else {
    await page.getByText(ar ? "يُشعر المسؤولين" : "Administrators will be notified", { exact: false }).waitFor();
  }
  await act("take").click();
  await act("assign").waitFor();
  expect("editor can open case for decision after taking it", await row.locator('a[href="/application/42#committee-decision"]').isVisible());
  expect("first-hour prompt on full-board cases", await row.getByText(ar ? "قاربت الساعة الأولى" : "Approaching one hour", { exact: false }).isVisible());
  await snapshot(admin ? "admin-queue" : "senior-queue");
  await act("assign").click();
  expect("requires a reviewer", await confirm("assign").isDisabled());
  await dialog.locator("select").selectOption("918");
  await confirm("assign").click();
  await dialog.waitFor({ state: "detached" });
  const reason = "Synthetic reason for internal record.";
  for (const [action, scope, restore] of [["hold", "held", "resume"], ["archive", "archived", "restore"]]) {
    await act(action).click();
    expect(action + " needs an internal reason", await confirm(action).isDisabled());
    await dialog.locator("textarea").fill(reason);
    await confirm(action).click();
    await row.waitFor({ state: "detached" });
    await filter(scope);
    await act(restore).click();
    await row.waitFor({ state: "detached" });
    await filter("active");
    await act("take").click();
  }
  await act("revise").click();
  const field = dialog.locator("textarea");
  await dialog.locator("input[type=checkbox]:enabled").waitFor();
  expect("suggestion needs explicit review", (await field.inputValue()).includes("participants") && await confirm("revise").isDisabled());
  await dialog.locator("input").check();
  const revision = "Please describe your process for consent.";
  await field.fill(revision);
  expect("editing the text resets verification", await confirm("revise").isDisabled());
  await dialog.locator("input").check();
  await confirm("revise").click();
  await row.waitFor({ state: "detached" });
  await filter("approved");
  await page.locator('[data-scope="approved"][aria-pressed="true"]').waitFor();
  expect("revision request never places a case among approvals", !(await row.count()));
  const expected = [
    ...(admin ? [{ action: "release", expectedClaim: "synthetic-claim" }] : []), { action: "take" },
    { action: "assign", committeeMemberId: 918 },
    { action: "hold", reason }, { action: "resume" }, { action: "take" },
    { action: "archive", reason }, { action: "restore" }, { action: "take" },
    { action: "revise", reason: revision },
  ];
  assert.deepEqual(inputs("work.act"), expected.map(cmd => ({ ...cmd, applicationId: requestNumber, round })));
  expect("sends only the reviewed text, scoped to the current round", inputs("work.plan").length === 1);
  await f.finish(expected.map(() => "work.act"));
}


async function directApproval(f, lostResponse = false) {
  const { page, visit, inputs, expect, ar, admin } = f;
  await visit("/reviews");
  await page.locator('[data-work="decide"]').click();
  const form = page.locator('[role="dialog"] #committee-decision form');
  const field = name => form.locator('[name="' + name + '"]');
  await field("verified").waitFor();
  expect("private signing details prefill for the current signer",
    await field("signatoryAuthorizationReference").inputValue() === "Example appointment");
  expect("no count, confirmation code or invented consent",
    !await field("roster").count() && !await field("confirm").count() && !await field("verified").isChecked());
  const approve = form.locator('button[type="submit"]');
  await approve.click();
  expect("never signs an unconfirmed decision", !inputs("admin.finalDecision").length);
  await field("verified").check();
  await field("signatoryAuthorizationReference").fill("Updated appointment");
  expect("editing authority requires a fresh sign-off", !await field("verified").isChecked());
  if (admin) {
    expect("minutes and concern resolution begin empty",
      !await field("reference").inputValue() && !await field("resolution").inputValue());
    await field("reference").fill("TEST-BOARD");
    await field("resolution").fill("Synthetic safeguards confirmed by the full committee.");
    await field("verified").check();
    await form.getByText(ar ? "الرفض أو القرار المفصّل" : "Reject or record details").click();
    expect("review path filled from the submitted case", await field("category").inputValue() === "full_board");
    await field("decision").selectOption("approved");
    expect("approval edit survives switching forms without carrying attestations",
      await field("reference").inputValue() === "TEST-BOARD" &&
      (await field("resolution").inputValue()).includes("Synthetic safeguards") &&
      await field("signatoryAuthorizationReference").inputValue() === "Updated appointment" &&
      !await field("verified").isChecked() && !await field("packet").isChecked());
    await field("reference").fill("TEST-BOARD-UPDATED");
    await field("decision").selectOption("rejected");
    expect("rejection starts without any approval edits or private rationale",
      !await field("reference").inputValue() && !await field("resolution").inputValue() &&
      !await field("reason").inputValue() &&
      await field("signatoryAuthorizationReference").inputValue() === "Example appointment");
    await field("reference").fill("REJECTION-ONLY");
    await field("resolution").fill("Synthetic private rejection resolution.");
    await form.getByText(ar ? "العودة للموافقة المباشرة" : "Back to direct approval").click();
    expect("only this approval's draft is restored",
      !await field("verified").isChecked() && await field("reference").inputValue() === "TEST-BOARD-UPDATED" &&
      (await field("resolution").inputValue()).includes("Synthetic safeguards"));
  } else {
    expect("no minutes requested on expedited path", !await field("reference").count());
    await field("verified").check();
    await form.getByText(ar ? "استخدام محضر اللجنة الموقّع" : "Use signed committee minutes").click();
    expect("changing the decision basis clears consent", !await field("verified").isChecked());
    await field("reference").fill("DRAFT-MINUTES");
    await form.getByText(ar ? "العودة للتقييم المعجّل" : "Use expedited review").click();
    await form.getByText(ar ? "استخدام محضر اللجنة الموقّع" : "Use signed committee minutes").click();
    expect("draft minutes survive returning to the signed route", await field("reference").inputValue() === "DRAFT-MINUTES");
    await form.getByText(ar ? "العودة للتقييم المعجّل" : "Use expedited review").click();
  }
  await field("verified").check();
  await approve.click();
  await form.waitFor({ state: "detached" });
  const receipt = page.locator('[data-sonner-toast]').filter({ has: page.locator('a[href="/verify?n=SYNTHETIC-IRB-42"]') });
  await receipt.waitFor();
  if (lostResponse) {
    expect("after a lost receipt, the saved decision is checked without signing twice",
      (await receipt.innerText()).includes(ar ? "الموافقة مسجّلة" : "Approval already recorded") &&
      inputs("admin.finalDecision").length === 1 && inputs("application.getById").length >= 2);
  }
  expect("number verification receipt keeps the decision document private",
    await receipt.locator('a[href^="/api/export/certificate/"]').count() === Number(admin));
  const [record] = inputs("admin.finalDecision");
  assert.equal(record.signatoryAuthorizationReference, "Updated appointment");
  assert.equal(record.applicationId, requestNumber);
  assert.equal(record.round, round);
  assert.equal(record.decision, "approved");
  assert.equal(record.decisionBasis, admin ? "signed_minutes" : "expedited_review");
  assert.equal(record.committeeVote, undefined);
  assert.equal(record.signedMinutesVerified, admin || undefined);
  assert.equal(record.expeditedEligibilityVerified, !admin || undefined);
  assert.equal(record.minutesReference, admin ? "TEST-BOARD-UPDATED" : "ED-" + requestNumber + "-R" + round);
  await f.finish(["admin.finalDecision"]);
}

async function recordsApproval(f) {
  const { page, visit, inputs, expect, ar } = f;
  await visit("/reviews");
  await page.locator('[data-work="decide"]').click();
  const dialog = page.locator('[role="dialog"]');
  const form = dialog.locator("#committee-decision form");
  const field = name => form.locator('[name="' + name + '"]');
  await field("reference").waitFor();
  expect("chair sees a clarification and starts on the signed minutes route",
    (await dialog.innerText()).includes(ar ? "استيضاحات 1" : "Clarifications 1") &&
    !await field("sourceReference").count());
  await field("verified").check();
  await form.locator("button[data-records-review]").click();
  const checks = ["scopeVerified", "privacyVerified", "consentWaiverGranted", "verified"];
  const approve = form.getByRole("button", { name: ar ? "اعتماد وإصدار الشهادة" : "Approve & issue certificate" });
  const sourceReference = "Synthetic hospital release 2025-017 and data dictionary v2";
  const resolution = "The custodian verified irreversible anonymisation before release and suppression of small cells.";
  expect("records review starts with no minutes, evidence or attestations",
    !await field("reference").count() && !await field("sourceReference").inputValue() &&
    !await field("resolution").inputValue() && !await form.locator("input:checked").count());
  for (const name of checks) await field(name).check();
  await approve.click();
  expect("no submission without evidence", !inputs("admin.finalDecision").length && await field("sourceReference").evaluate(el => !el.validity.valid));
  await field("sourceReference").fill(sourceReference);
  expect("new evidence clears all four confirmations", !await form.locator("input:checked").count());
  for (const name of checks) await field(name).check();
  await approve.click();
  expect("screening concerns require a resolution", !inputs("admin.finalDecision").length && await field("resolution").evaluate(el => !el.validity.valid));
  await field("resolution").fill(resolution);
  expect("resolution requires fresh sign-off", !await field("verified").isChecked());
  for (const name of checks) {
    await field(name).uncheck();
    if (name !== "verified") await field("verified").check();
    await approve.click();
    expect("blocks missing " + name, !inputs("admin.finalDecision").length && await field(name).evaluate(el => !el.validity.valid));
    await field(name).check();
  }
  await approve.click();
  await form.waitFor({ state: "detached" });
  await page.locator('[data-sonner-toast] a[href="/verify?n=SYNTHETIC-IRB-42"]').waitFor();
  const [record] = inputs("admin.finalDecision");
  assert.equal(record.applicationId, requestNumber);
  assert.equal(record.round, 1);
  assert.equal(record.authorityRevision, 3);
  assert.equal(record.decision, "approved");
  assert.equal(record.decisionBasis, "expedited_review");
  assert.equal(record.minutesReference, "ED-" + requestNumber + "-R1");
  assert.equal(record.expeditedEligibilityVerified, true);
  assert.equal(record.escalationResolution, resolution);
  assert.deepEqual(record.recordsReview, { sourceReference, scopeVerified: true, privacyVerified: true, consentWaiverGranted: true });
  assert.equal(record.committeeVote, undefined);
  assert.equal(record.signedMinutesVerified, undefined);
  assert.doesNotMatch(record.notes, /signed minutes|quorum/i);
  await f.finish(["admin.finalDecision"]);
}

async function delegatedDecision(f) {
  const { page, visit, inputs, expect, ar } = f;
  await visit("/reviews");
  await page.locator('a[href="/application/42#committee-decision"]').click();
  const panel = page.locator("#committee-decision");
  const field = name => panel.locator('[name="' + name + '"]');
  await field("category").selectOption("expedited");
  await field("decision").selectOption("rejected");
  expect("expedited rejection still requires a committee vote",
    await field("roster").isVisible() && await field("decisionBasis").getAttribute("value") === "minutes");
  await field("decision").selectOption("approved");
  expect("delegation requires an explicit election",
    !await field("decisionBasis").isChecked() && await field("decisionBasis").getAttribute("value") === "delegated");
  await field("approvalSource").selectOption("minutes");
  await field("decisionBasis").check();
  expect("referral to the full committee requires vote counts",
    await field("roster").isVisible() && await field("decisionBasis").getAttribute("value") === "minutes");
  await field("approvalSource").selectOption("delegated");
  expect("delegation after referral needs a fresh attestation", !await field("decisionBasis").isChecked() && !await field("roster").count());
  await field("reason").fill("Private rationale for the approved protocol.");
  await field("reference").fill("Private approval record");
  await field("verified").check();
  await field("confirm").fill("DECIDE-42");
  expect("the approval rationale is clearly private", (await panel.innerText()).includes(ar ? "مبررات الموافقة الداخلية" : "Private approval rationale"));
  await field("decision").selectOption("rejected");
  expect("switching to rejection clears private notes, the decision reference and confirmation",
    !await field("reason").inputValue() && !await field("reference").inputValue() &&
    !await field("verified").isChecked() && !await field("confirm").inputValue() &&
    (await panel.innerText()).includes(ar ? "أسباب الرفض التي سيقرؤها الباحث" : "Rejection reasons shown to the applicant"));
  await field("decision").selectOption("approved");
  await field("decisionBasis").check();
  const values = {
    reference: "Synthetic decision record",
    issuingInstitution: "Synthetic institution",
    ncbeRegistrationReference: "Synthetic registration record",
    signatoryAuthorizationReference: "Synthetic authorization record",
    reason: "Synthetic review recorded for the current version.",
    confirm: "DECIDE-42",
  };
  for (const [name, value] of Object.entries(values)) await field(name).fill(value);
  await field("verified").check();
  await field("packet").check();
  await panel.locator("form button").click();
  await panel.waitFor({ state: "detached" });
  assert.deepEqual(inputs("admin.finalDecision"), [{
    applicationId: requestNumber,
    round,
    decision: "approved",
    decisionBasis: "delegated",
    assessedCategory: "expedited",
    notes: values.reason,
    issuingInstitution: values.issuingInstitution,
    ncbeRegistrationReference: values.ncbeRegistrationReference,
    signatoryAuthorizationReference: values.signatoryAuthorizationReference,
    minutesReference: values.reference,
    independent: true,
    signatoryVerified: true,
    approvalPacketVerified: true,
    confirm: values.confirm,
  }]);
  await visit("/reviews");
  expect("resolved case removed from active work", !(await page.locator("[data-work-case]").count()));
  await page.locator('[data-scope="approved"]').click();
  await page.locator('a[href="/application/42#committee-retract"]').waitFor();
  const verify = 'a[data-verification-link][href="/verify?n=SYNTHETIC-IRB-42"]';
  expect("approved queue links the registered number to verification", await page.locator('[data-work-case="42"]').locator(verify).isVisible());
  expect("the admin-only approval extract link respects the signed-in role",
    (await page.locator('a[href="/api/export/certificate/42"][rel="noopener noreferrer"]').count()) === (ar ? 0 : 1));
  await page.locator('a[href="/application/42#committee-retract"]').click();
  const retract = page.locator("#committee-retract form");
  await retract.waitFor();
  expect("approved application links the registered number to verification", await page.locator(verify).isVisible());
  const reason = "Synthetic withdrawal record.";
  const minutesReference = "Synthetic minutes 42";
  await retract.locator('[name=reason]').fill(reason);
  await retract.locator('[name=minutes]').fill(minutesReference);
  await retract.locator('[name=verified]').check();
  await retract.locator('[name=confirm]').fill("RETRACT-41");
  await retract.locator("button").click();
  expect("retraction confirmation matches the selected case", !inputs("admin.retractApplication").length);
  await retract.locator('[name=confirm]').fill("RETRACT-42");
  await retract.locator("button").click();
  await retract.waitFor({ state: "detached" });
  assert.deepEqual(inputs("admin.retractApplication"), [{
    applicationId: requestNumber, reason, minutesReference, independent: true,
  }]);
  await f.finish(["admin.finalDecision", "admin.retractApplication"]);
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
  await tab(page, "appointment").click();
  await appointment(f);
  await tab(page, "decisions").click();
  const appeal = page.locator('form:has(select[name="outcome"])');
  await appeal.getByText(grounds, { exact: false }).waitFor();
  const outcome = ar ? "upheld" : "reopened";
  const resolution = "Synthetic independent review recorded with a rationale.";
  await appeal.locator("select").selectOption(outcome);
  await appeal.locator("textarea").fill(resolution);
  await appeal.locator("button").click();
  expect(
    "appeal requires independent reviewer declaration",
    !inputs("governance.resolve").length &&
      (await appeal.locator("input:invalid").count()) === 1
  );
  await appeal.locator("input[type=checkbox]").check();
  await snapshot("senior-appeal");
  await appeal.locator("button").click();
  await appeal.waitFor({ state: "detached" });
  assert.deepEqual(inputs("governance.resolve"), [
    {
      appealId: 91,
      applicationId: appealNumber,
      resolution,
      outcome,
      independent: true,
    },
  ]);
  await page.locator('a[href="/application/' + requestNumber + '"]').click();
  const form = page.locator('form:has(select[name="decision"])');
  const decision = ar ? "rejected" : "approved";
  const notes = "Synthetic committee decision with recorded rationale.";
  const minutesReference = "Synthetic minutes 123";
  const authority = {
    issuingInstitution: ar ? "مؤسسة اختبار افتراضية" : "Synthetic test institution",
    ncbeRegistrationReference: "Synthetic registration fixture",
    signatoryAuthorizationReference: "Synthetic signatory fixture",
  };
  const confirm = "DECIDE-" + requestNumber;
  await form.locator('[name="category"]').selectOption("full_board");
  await form.locator('[name="decision"]').selectOption(decision);
  if (ar) await form.locator('[name="decisionBasis"][value="minutes"]').check();
  const escalationResolution = "Committee follow-up recorded in the synthetic minutes.";
  const committeeVote = { roster:5, attending:4, supporting:3, chairOrDelegatePresent:true, castingVoteForDecision:false };
  for(const name of ["roster","attending","supporting"]) await form.locator('[name="' + name + '"]').fill(String(committeeVote[name]));
  await form.locator('[name="chair"]').check();
  if (decision === "approved") await form.locator('[name="packet"]').check();
  await form.locator('[name="resolution"]').fill(escalationResolution);
  await form.locator('[name="reference"]').fill(minutesReference);
  await form.locator('[name="reason"]').fill(notes);
  await form.locator('[name="confirm"]').fill(confirm);
  await form.locator("button").click();
  expect(
    "institution, registration and signing authority are required",
    !inputs("admin.finalDecision").length &&
      (await form.locator("input[name=issuingInstitution]:invalid, input[name=ncbeRegistrationReference]:invalid, input[name=signatoryAuthorizationReference]:invalid").count()) === 3
  );
  for (const [field, value] of Object.entries(authority)) {
    await form.locator('[name="' + field + '"]').fill(value);
  }
  await form.locator("button").click();
  expect(
    "signatory authority must be attested",
    !inputs("admin.finalDecision").length &&
      (await form.locator('[name="verified"]:invalid').count()) === 1
  );
  await form.locator('[name="confirm"]').fill("DECIDE-" + appealNumber);
  await form.locator('[name="verified"]').check();
  await form.locator("button").click();
  expect(
    "confirmation bound to application",
    !inputs("admin.finalDecision").length &&
      (await form.locator('[name="confirm"]:invalid').count()) === 1
  );
  await form.locator('[name="confirm"]').fill(confirm);
  await snapshot("decision");
  await form.locator("button").click();
  await form.waitFor({ state: "detached" });
  assert.deepEqual(inputs("admin.finalDecision"), [
    {
      applicationId: requestNumber,
      round,
      decision,
      ...(ar ? { decisionBasis: "minutes" } : {}),
      assessedCategory: "full_board",
      notes,
      minutesReference,
      ...authority,
      independent: true,
      signatoryVerified: true,
      ...(decision === "approved" && { approvalPacketVerified:true }),
      escalationResolution,
      committeeVote,
      confirm,
    },
  ]);
  await f.finish([
    ...appointmentCalls,
    "governance.resolve",
    "admin.finalDecision",
  ]);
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

async function admin(f) {
  const { page, visit, expect, ar } = f;
  await visit("/admin");
  await tab(page, "committee").click();
  expect(
    "nonowner admin cannot access owner tabs",
    !(await tab(page, "oversight").count()) &&
      !(await tab(page, "aiswarm").count())
  );
  await appointment(f);
  await visit("/application/" + requestNumber);
  await page
    .getByText(ar ? "يتطلب تسجيل القرارات" : "Recording a decision requires", {
      exact: false,
    })
    .waitFor();
  expect(
    "institutional authority gate suppresses decision controls",
    !(await page.locator('[name="decision"]').count())
  );
  await f.finish(appointmentCalls);
}
async function owner(f) {
  const { page, visit, expect, ar, inputs } = f;
  await visit("/profile");
  await tab(page, "activity").click();
  await page.getByText("#1", { exact: true }).first().waitFor();
  await visit("/admin");
  expect(
    "owner has exclusive oversight and AI tabs",
    (await tab(page, "oversight").isVisible()) &&
      (await tab(page, "aiswarm").isVisible())
  );
  await tab(page, "users").click();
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
  await tab(page, "committee").click();
  await complete("committee", ["", "committee", "user"]);
  await tab(page, "users").click();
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
    const scenario = { appeal: null, decision: null, recommendation: null };
    await directApproval(await fixture(lang, "senior", {}, { expedited: true, direct: true }));
    await directApproval(await fixture(lang, "senior", {}, { expedited: true, direct: true, lostResponse: true }), true);
    await directApproval(await fixture(lang, "admin", {}, { direct: true }));
    await recordsApproval(await fixture(lang, "admin", {}, { direct: true, owner: true, recordsReview: true }));
    await delegatedDecision(await fixture(lang, lang === "en" ? "admin" : "senior", {}, { expedited: true }));
    await applicant(await fixture(lang, "user", scenario));
    await committee(await fixture(lang, "committee", scenario));
    await queue(await fixture(lang, "senior", scenario));
    await queue(await fixture(lang, "admin", scenario, { claim: "taken" }));
    await admin(
      await fixture(lang, "admin", scenario, { issuanceEnabled: false })
    );
    await senior(await fixture(lang, "senior", scenario, { claim: "mine" }));
    await outcome(await fixture(lang, "user", scenario), scenario);
    await owner(await fixture(lang, "admin", scenario, { owner: true }));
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
