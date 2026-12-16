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
const tab = (page, name) =>
  page.locator('[role=tab][id$="-trigger-' + name + '"]');
const mutations = new Set([
  "governance.setPhone",
  "governance.search",
  "governance.appeal",
  "governance.resolve",
  "review.submitReview",
  "admin.addCommitteeMember",
  "admin.removeCommitteeMember",
  "admin.finalDecision",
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
      submissionCount: round,
      status,
      createdAt: timestamp,
      submittedAt: timestamp,
      researchTitle: title + " " + id,
      researchType: "observational",
      irbCategory: "full_board",
      decisionRoute: "attention",
      principalInvestigator: "Synthetic user",
      piInstitution: "Example University",
      authors: [],
      humanDecisionByUserId: closed ? 512 : null,
      humanDecisionAt: closed ? timestamp : null,
      rejectionReason: closed ? "Consent documentation missing." : null,
    };
  };
  function respond(name, input) {
    switch (name) {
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
        return scenario.decision ? [] : [{ id: requestNumber, title, round }];
      case "admin.finalDecision":
        scenario.decision = input.decision;
        break;
      case "review.myAllReviews":
        return level === "committee" && scenario.recommendation
          ? [scenario.recommendation]
          : [];
      case "review.myPendingReviews":
        return level === "committee" && !scenario.recommendation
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
  const review = page.getByRole("button", {
    name: ar ? "مراجعة" : "Review",
    exact: true,
  });
  await review.waitFor();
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
  await f.finish(["review.submitReview"]);
}
async function appointment(f) {
  const { page, expect, inputs, snapshot, admin } = f;
  const search = page.locator('form:has(input[type="search"])');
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
      (await form.locator("fieldset input:invalid").count()) === 3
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
    await applicant(await fixture(lang, "user", scenario));
    await committee(await fixture(lang, "committee", scenario));
    await admin(
      await fixture(lang, "admin", scenario, { issuanceEnabled: false })
    );
    await senior(await fixture(lang, "senior", scenario));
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
