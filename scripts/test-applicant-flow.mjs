/** Styled applicant workflow fixture. APIs are intercepted; no model calls, email or database writes. */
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
const output = await mkdtemp(path.join(tmpdir(), "irb-applicant-flow-"));
const provider = "";
const checks = [];
const check = (name, condition) => {
  assert.ok(condition, name);
  checks.push({ name, passed: true });
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const keys = [
  "researchObjectives",
  "methodology",
  "sampleSize",
  "targetPopulation",
  "inclusionCriteria",
  "exclusionCriteria",
  "dataCollectionMethods",
  "informedConsentProcess",
  "riskAssessment",
  "benefitAssessment",
  "confidentialityMeasures",
  "conflictOfInterest",
];
const user = {
  id: 123,
  openId: "email:synthetic",
  name: "Synthetic Applicant",
  email: "synthetic@example.invalid",
  role: "user",
  isOwner: false,
  authLevel: "aal1",
};
const protocol = Object.fromEntries(
  keys.map(key => [
    key,
    key === "sampleSize" ? "12" : `Synthetic study statement for ${key}.`,
  ])
);
const appTemplate = {
  submissionRevision: "e".repeat(64),
  id: 42,
  applicantId: 123,
  researchType: "retrospective",
  irbCategory: "full_board",
  researchTitle: "Synthetic local usability fixture",
  principalInvestigator: "Synthetic Applicant",
  piEmail: user.email,
  piInstitution: "Synthetic Institution",
  piDepartment: "Research",
  retrospectiveDataSource: "Deidentified synthetic fixtures",
  status: "stage2_pending",
  ...protocol,
  rejectionFileUrl: "",
  stage1AiScore: null,
  stage1Passed: false,
  stage1AiFeedback: null,
  stage2AiScore: 0,
  stage2Passed: false,
  stage2AiFeedback: JSON.stringify({
    feedback: "[AI_UNAVAILABLE] Provider temporarily unavailable",
    score: 0,
    passed: false,
    recommendations: keys.map(key => `${key} is missing`),
  }),
  submittedAt: null,
  submissionCount: 1,
  createdAt: "2026-09-15T00:00:00.000Z",
  updatedAt: "2026-09-15T00:00:00.000Z",
};
const ready = {
  submissionRevision: appTemplate.submissionRevision,
  canSubmit: true,
  readyToConfirm: true,
  fixes: [],
  missingFields: [],
  blockers: [],
  alreadySubmitted: false,
  ai: { stage1: "not_reviewed", stage2: "unavailable" },
  quality: {
    score: 67,
    level: "needs_work",
    items: [
      { id: "primary_objective", status: "pass", field: "researchObjectives", stage: 2, titleEn: "Clear primary objective", titleAr: "هدف رئيس واضح", tipEn: "State one primary objective.", tipAr: "اذكر هدفاً رئيساً واحداً." },
      { id: "sample_justification", status: "improve", field: "sampleSize", stage: 2, titleEn: "Justified sample size", titleAr: "حجم عينة مبرر", tipEn: "Give the planned number and how it was derived.", tipAr: "اذكر العدد المخطط وطريقة اشتقاقه." },
      { id: "vulnerable_safeguards", status: "attention", field: "targetPopulation", stage: 2, titleEn: "Safeguards for vulnerable participants", titleAr: "ضمانات للمشاركين من الفئات المستضعفة", tipEn: "Describe guardian consent and child assent.", tipAr: "صف موافقة ولي الأمر وموافقة الطفل." },
    ],
  },
};
const sourceFiles = [
  "client/src/pages/ChatApplication.tsx",
  "client/src/components/AdvisorySubmission.tsx",
  "client/src/components/PrivacyNoticeLink.tsx",
  "client/src/pages/GuidelineDoc.tsx",
  "shared/guidelineDocs.ts",
  "client/src/components/AIChatBox.tsx",
  "client/src/pages/Declaration.tsx",
  "shared/applicationRequirements.ts",
  "client/src/pages/ApplyStage1.tsx",
  "client/src/components/StudyProfileFields.tsx",
  "shared/studyProfile.ts",
  "client/src/pages/ApplyStage2.tsx",
  "client/src/pages/SubmitApplication.tsx",
  "client/src/components/FormalSubmission.tsx",
  "client/src/components/ApplySteps.tsx",
  "client/src/components/CoAuthors.tsx",
  "shared/submissionQuality.ts",
  "client/src/pages/PasswordRecovery.tsx",
  "client/src/lib/draftSaver.ts",
  "client/src/hooks/useStage2Draft.ts",
  "client/src/components/Stage2ReviewResult.tsx",
  "client/src/lib/aiReviewPresentation.ts",
  "client/src/lib/stage2AgentBridge.ts",
  "client/src/pages/ApplicationDetail.tsx",
  "client/src/components/SubmissionScreeningPanel.tsx",
  "client/src/components/ApplicantStatus.tsx",
  "client/src/components/DecisionSummary.tsx",
  "client/src/components/WebMcpProvider.tsx",
  "shared/applicationWorkflow.ts",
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
        if (id.split("?")[0] === path.join(root, "client/src/main.tsx"))
          return `import { StrictMode } from "react";\n${code.replace("<trpc.Provider", "<StrictMode><trpc.Provider").replace("</trpc.Provider>", "</trpc.Provider></StrictMode>")}`;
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
      VITE_SUPABASE_URL: provider,
      VITE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_invalid",
      VITE_API_URL: "",
      VITE_PUBLIC_SITE_URL: "",
      VITE_PUBLIC_ANALYTICS_ENABLED: "1",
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
    host: "127.0.0.1",
    port: 0,
    fs: { strict: true, allow: [root, output], deny: ["**/.env*", "**/.*"] },
  },
});
async function checkPrivacyDisclosure(lang, consent, mode) {
  const { text, linked } = await consent.evaluate(input => {
    const area = input.closest("section, form");
    const notice = area?.querySelector('a[href="/resources/guideline/privacy-policy"]');
    return {
      text: input.labels[0]?.innerText ?? "",
      linked: Boolean(notice?.getClientRects().length && notice.target === "_blank" && notice.relList.contains("noopener")),
    };
  });
  check(lang + " " + mode + " consent explains external processing and links to privacy without leaving the draft",
    linked && !/minimax/i.test(text) &&
    text.includes(lang === "ar" ? "خارج السعودية" : "outside Saudi Arabia") &&
    text.includes(lang === "ar" ? "هذه النسخة" : "this version"));
}
const submittedNow = () => new Date(Date.now() - 5 * 60_000).toISOString();
/** The decision card of the submitted fixture, as `decide.card` returns it. */
const decisionCard = route => ({
  open: true, id: 42, round: 1, revision: "f".repeat(64), intact: true, level: "admin", accountName: "Synthetic Owner",
  submittedAt: submittedNow(), institutionId: null, committee: "Synthetic committee", category: "expedited", classified: true,
  categoryReason: null, route, oneTap: false, attention: [], concerns: [], votes: { approved: 0, rejected: 0, needed: 2, mine: null },
  study: { title: appTemplate.researchTitle, type: appTemplate.researchType, investigator: appTemplate.principalInvestigator,
    institution: appTemplate.piInstitution, objectives: null, methodology: null, population: null, sample: null, consent: null, risk: null, privacy: null },
});
let browser;
let base;
async function fixture(lang, options = {}) {
  const state = {
    app: structuredClone(appTemplate),
    readiness: structuredClone(ready),
    saves: [],
    savesInFlight: 0,
    maxSavesInFlight: 0,
    reviews: 0,
    suggestions: 0,
    submissions: 0,
    stage1Saves: 0,
    turns: [],
    uploads: [],
    procedures: [],
    errors: [],
    unexpected: [],
    recovery: [],
    saveDelay: 150,
    ...options,
  };
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  await context.addInitScript(
    lang => localStorage.setItem("irb-lang", lang),
    lang
  );
  await context.addInitScript(() => {
    window.__irbFixtureTools = {};
    Object.defineProperty(document, "modelContext", {
      value: {
        registerTool(tool) {
          window.__irbFixtureTools[tool.name] = tool;
        },
        unregisterTool(name) {
          delete window.__irbFixtureTools[name];
        },
      },
    });
  });
  await context.route("**/*", async route => {
    const req = route.request(),
      url = new URL(req.url());
    const json = (value, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(value),
      });
    if (url.origin !== base) {
      state.unexpected.push(`external:${url.origin}`);
      return route.abort();
    }
    if (url.pathname === "/api/auth/recovery-status")
      return json({ available: state.recoveryAvailable !== false });
    if (
      url.pathname === "/api/auth/forgot-password" ||
      url.pathname === "/api/auth/reset-password"
    ) {
      state.recovery.push({
        path: url.pathname,
        input: req.postDataJSON(),
        referrer: req.headers().referer || "",
      });
      await pause(150);
      return json(
        state.recoveryError
          ? { error: "PRIVATE_PROVIDER_INTERNAL_ERROR" }
          : { ok: true },
        state.recoveryError || 200
      );
    }
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice(10).split(",");
      const input =
        req.method() === "POST"
          ? req.postDataJSON()
          : JSON.parse(url.searchParams.get("input") || "{}");
      const results = await Promise.all(
        names.map(async (name, index) => {
          state.procedures.push(name);
          const args =
            (url.searchParams.get("batch") === "1" ? input[index] : input)
              ?.json || {};
          let data;
          if (name === "auth.me") data = state.viewer ?? user;
          else if (name === "analytics.ingest" && args.path === "/resources/guideline/privacy-policy") data = { ok: true };
          else if (name === "chatApplication.history") {
            data = {
              messages: [{ role: "user", content: "Synthetic first turn" }, { role: "assistant", content: "Describe your protocol" }],
              missing: ["declaration_phase", "declaration_honesty", "methodology"],
              fixes: state.fixes ?? [],
              editable: state.app.status !== "under_review",
            };
          } else if (name === "chatApplication.sendMessage") {
            state.turns.push(args);
            if (state.chatUnavailable) return {
              error: {
                json: {
                  message: "SYNTHETIC_PROVIDER_PRIVATE_ERROR",
                  code: -32603,
                  data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503, path: name },
                },
              },
            };
            state.app.methodology = "Updated protocol answer";
            data = { reply: "Synthetic assistant response", updatesApplied: ["methodology"], missing: ["declaration_phase", "declaration_honesty"], fixes: [] };
          } else if (name === "application.uploadFile") {
            state.uploads.push(args.fileName);
            await pause(250);
            data = { url: `/api/irb/files/${state.uploads.length}` };
          }
          else if (name === "application.getById") data = state.app;
          else if (name === "decide.card") data = state.card ?? { open: false, id: args.applicationId };
          else if (name === "decide.queue") data = { level: "admin", entries: [] };
          else if (name === "application.getSubmissionReadiness")
            data = state.readiness;
          else if (name === "application.saveStage2") {
            state.saves.push(structuredClone(args));
            state.savesInFlight++;
            state.maxSavesInFlight = Math.max(
              state.savesInFlight,
              state.maxSavesInFlight
            );
            await pause(state.saveDelay);
            state.savesInFlight--;
            if (state.saveFail)
              return {
                error: {
                  json: {
                    message: "Synthetic unavailable",
                    code: -32603,
                    data: {
                      code: "INTERNAL_SERVER_ERROR",
                      httpStatus: 503,
                      path: name,
                    },
                  },
                },
              };
            Object.assign(state.app, args);
            data = { success: true };
          } else if (name === "application.runStage2Review") {
            state.reviews++;
            await pause(700);
            data = state.reviewResult || {
              status: "unavailable",
              score: null,
              passed: false,
              issues: [],
              recommendations: [],
              unavailableReason: "provider_unavailable",
            };
          } else if (
            name === "application.aiResolveField" ||
            name === "application.aiAutoComplete"
          ) {
            state.suggestions++;
            await pause(650);
            data = name.endsWith("aiResolveField")
              ? {
                  fieldName: args.fieldName,
                  enhancedValue: "Suggested synthetic methodology",
                }
              : { methodology: "Suggested synthetic methodology" };
          } else if (name === "application.submitAdvisory") {
            state.advisories ||= [];
            state.advisories.push(args);
            data = { reference: "ADVR." + "B".repeat(24), status: "queued", allowAiScreening: true,
              current: true, createdAt: "2026-12-12T12:00:00Z", feedback: null };
            state.readiness.advisory = data;
          } else if (name === "application.submit") {
            state.submissions++;
            state.submission = args;
            await pause(state.submissionDelay || 150);
            state.app.status = "under_review";
            state.readiness = {
              ...ready,
              canSubmit: false,
              alreadySubmitted: true,
            };
            data = { assignedMembers: 0, success: true };
          } else if (name === "application.saveDraft") {
            state.stage1Saves++;
            if (state.basicsFail) return { error: { json: { message: "Synthetic unavailable", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 503, path: name } } } };
            Object.assign(state.app, args);
            data = { success: true };
          } else if (name === "application.saveStudyProfile") {
            state.app.studyProfile = args.studyProfile;
            state.app.studyProfileJson = JSON.stringify(args.studyProfile);
            data = { success: true, studyProfileJson: state.app.studyProfileJson };
          } else if (name === "aiSwarm.amOwner") data = { isOwner: state.viewer?.isOwner === true };
          else if (name === "notifications.getUnreadCount") data = 0;
          else data = [];
          return { result: { data: { json: data } } };
        })
      );
      return json(url.searchParams.get("batch") === "1" ? results : results[0]);
    }
    if (url.pathname.startsWith("/api/")) {
      state.unexpected.push(url.pathname);
      return json({}, 404);
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", error => state.errors.push(error.message));
  // A crashed screen also shows no private data, so it must not pass as an absent panel.
  page.on("console", message => { if (message.text().startsWith("[ErrorBoundary]")) state.errors.push(message.text()); });
  const navigate = async path => {
    await page.goto(base + path, { waitUntil: "networkidle" });
  };
  const finish = async name => {
    check(
      `${lang} ${name}: no uncaught browser exception`,
      state.errors.length === 0
    );
    check(
      `${lang} ${name}: no unexpected external/API traffic`,
      state.unexpected.length === 0
    );
    await context.close();
  };
  return { state, page, context, navigate, finish };
}
try {
  await server.listen();
  base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  for (const lang of ["en", "ar"]) {
    {
      const f = await fixture(lang, {readiness: {
        ...ready, canSubmit: false, advisoryEnabled: true, advisory: null, submissionRevision: null,
        preparation: {eligible: true, revision: "b".repeat(64), receipt: null},
      }});
      const { page, state } = f;
      await f.navigate("/apply/42/submit");
      const submit = page.locator("#advisory-submit");
      const consent = page.locator("#advisory-ai-consent");
      await submit.waitFor();
      await checkPrivacyDisclosure(lang, consent, "advisory");
      check(`${lang} external AI consent is explicit and required on each advisory submission`,
        !await consent.isChecked() && await consent.evaluate(x => x.required) && await submit.isDisabled());
      const [notice] = await Promise.all([
        page.waitForEvent("popup"),
        page.locator('form[aria-labelledby="advisory-heading"] a[href="/resources/guideline/privacy-policy"]').click(),
      ]);
      await notice.getByRole("heading", { name: lang === "ar" ? "سياسة الخصوصية" : "Privacy Policy", exact: true }).waitFor();
      check(lang + " privacy notice explains transfers and provides a contact route",
        await notice.getByText(lang === "ar" ? /خارج السعودية/ : /outside Saudi Arabia/).count() > 0 &&
        await notice.locator('a[href="mailto:committee@irb-sa.org"]').first().isVisible() &&
        await notice.locator('a[href="/support"]').first().isVisible());
      await notice.close();
      check(lang + " reading privacy details preserves draft and leaves consent unchecked",
        !await consent.isChecked() && !state.submissions && !state.advisories);
      await page.locator("#advisory-acknowledge").check();
      check(`${lang} non-confidential acknowledgement cannot enable external review`,await submit.isDisabled());
      await page.locator("#preparation-acknowledge").check();
      check(`${lang} private draft receipt stays available without external processing`,
        await page.locator("#preparation-register").isEnabled() && await submit.isDisabled() && !state.advisories);
      await consent.check();
      await submit.click();
      await page.locator("#advisory-reference").waitFor();
      check(`${lang} submitted version requests automatic screening and never files a formal case`,
        state.advisories.length === 1 && state.advisories[0].allowAiScreening === true &&
        state.advisories[0].acknowledge === true && state.advisories[0].revision === "b".repeat(64) &&
        !state.submissions);
      await f.finish("mandatory advisory screening consent");
    }
    const isAr = lang === "ar";
    {
      const f = await fixture(lang);
      const { page, state } = f;
      await f.navigate("/chat-apply?id=42");
      await page.locator("textarea").fill("New answer only");
      await page.locator("textarea").press("Enter");
      await page.getByText("Synthetic assistant response").waitFor();
      check(`${lang} chat only transmits the latest answer`, state.turns.length === 1 &&
        state.turns[0].messages.length === 1 && state.turns[0].messages[0].content === "New answer only");
      check(`${lang} progress counts actual protocol answers`, (await page.getByRole("progressbar").getAttribute("aria-valuenow")) === "100" ||
        (await page.getByText("12 / 12", { exact: true }).count()) === 1);
      check(`${lang} chat fits mobile width`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(output, `${lang}-chat.png`), fullPage: true });
      check(`${lang} chat leads to the last step, where the declarations are`,
        await page.getByRole("button", { name: isAr ? "مراجعة الطلب قبل التقديم" : "Review before submitting", exact: true }).isEnabled());
      await page.getByRole("button", { name: isAr ? "بيانات الباحث الرئيس والمؤسسة" : "PI and institution details", exact: true }).click();
      await page.waitForURL("**/apply/42/stage1*");
      check(`${lang} the first step never asks for a review path`, (await page.locator("#irbCategory").count()) === 0);
      await page.locator("#piEmail").fill("invalid");
      const next = page.getByRole("button", {
        name: isAr ? "التالي: الدراسة" : "Next: the study",
        exact: true,
      });
      await next.click();
      check(`${lang} invalid PI email is identified before moving on`,
        page.url().includes("/stage1") && state.app.piEmail === user.email && await page.locator("#piEmail").evaluate(node => document.activeElement === node));
      await page.locator("#piEmail").fill(user.email);
      await next.click();
      await page.locator("#methodology").waitFor();
      check(`${lang} chat changes survive switching to the traditional form`,
        (await page.locator("#methodology").inputValue()) === "Updated protocol answer");
      await page.locator("#sampleSize").fill("[MISSING]");
      await page.getByRole("button", { name: isAr ? "إكمال الحقل التالي «حجم العينة»" : "Continue with sample size" }).click();
      check(`${lang} unresolved placeholders lead to the corresponding control`,
        await page.locator("#sampleSize").evaluate(node => node === document.activeElement));
      await page.locator("#sampleSize").fill("Updated size");
      await page.getByRole("button", { name: isAr ? "الأساسيات" : "Basics", exact: true }).click();
      await next.click();
      await page.locator("#sampleSize").waitFor();
      check(`${lang} saved protocol survives in-app stage switching`,
        await page.locator("#sampleSize").inputValue() === "Updated size");
      await f.finish("chat-to-traditional workflow");
    }
    {
      const f = await fixture(lang, { chatUnavailable: true });
      const { page, state } = f;
      state.app.methodology = "";
      await f.navigate("/chat-apply?id=42");
      await page.locator("textarea").fill("Synthetic protocol text");
      await page.locator("textarea").press("Enter");
      await page.getByRole("button", { name: isAr ? "أكمل «المنهجية»" : "Complete methodology" }).click();
      const box = page.getByRole("textbox", { name: isAr ? "مراجعة الرسالة" : "Review message", exact: true });
      await box.waitFor();
      check(`${lang} AI outage preserves unsaved text for explicit manual review`,
        await box.inputValue() === "Synthetic protocol text" && !page.url().includes("Synthetic") &&
        state.saves.length === 0 && state.turns.length === 1 && state.reviews === 0);
      await box.fill("Human correction");
      await page.getByRole("button", { name: isAr ? "إضافة إلى الإجابة" : "Add to answer" }).click();
      await page.getByRole("button", { name: isAr ? "حفظ المسودة" : "Save draft", exact: true }).click();
      await page.waitForFunction(() => /All changes saved|كل التغييرات محفوظة/.test(document.querySelector("#draft-save-status")?.textContent || ""));
      check(`${lang} outage recovery saves only the confirmed answer without extra AI calls`,
        state.app.methodology === "Human correction" && state.saves.length === 1 &&
        state.turns.length === 1 && state.submissions === 0 && state.reviews === 0);
      await f.finish("chat outage recovery");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      state.app.status = "under_review";
      state.app.submittedAt = "2026-09-15T10:00:00.000Z";
      await f.navigate("/chat-apply?id=42");
      check(`${lang} submitted chat remains readable without new sends`, (await page.locator("textarea").count()) === 0 &&
        await page.getByText("Synthetic first turn").isVisible());
      state.readiness = { ...ready, canSubmit: false, readyToConfirm: false, alreadySubmitted: true };
      await f.navigate("/apply/42/declaration");
      await page.waitForURL("**/apply/42/submit*");
      check(`${lang} an old declaration link on a submitted record shows its status only`,
        await page.getByRole("button", { name: isAr ? "متابعة حالة الطلب" : "View application status" }).isVisible() &&
        (await page.locator("#formal-declarations").count()) === 0 && state.submissions === 0);
      await f.finish("locked declarations and chat");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      state.app.researchType = isAr ? "clinical_trial" : "observational";
      await f.navigate("/apply/42/stage1");
      await page.locator("summary").filter({ hasText: isAr ? "تفاصيل ومرفقات اختيارية" : "Optional details and files" }).click();
      const sites = page.locator("#studyProfile");
      await sites.getByRole("button", {name: isAr ? "إضافة تفاصيل الدراسة" : "Add study details"}).click();
      await sites.getByLabel(isAr ? "نطاق الدراسة" : "Study scope", {exact:true}).selectOption("international");
      const siteName = sites.getByLabel(isAr ? "اسم الجهة أو مجموعة البيانات" : "Organization or dataset name", {exact:true});
      const source = sites.getByLabel(isAr ? "نوع مصدر البيانات" : "Data source type", {exact:true});
      const access = sites.getByLabel(isAr ? "حالة الإذن" : "Access permission", {exact:true});
      await siteName.fill("Example Hospital");
      await source.selectOption("Hospital records");
      await access.selectOption("authorized");
      await sites.getByRole("button", {name: isAr ? "إضافة موقع أو مصدر" : "Add site or source"}).click();
      const reuse = sites.getByRole("button", {name: isAr ? /استخدام النوع السابق/ : /Use previous type/});
      await reuse.click();
      check(lang + " reuses only the source type and leaves permission pending",
        await source.inputValue() === "Hospital records" && await access.inputValue() === "pending" &&
        await siteName.inputValue() === "" && (await reuse.count()) === 0);
      await siteName.fill("Analysis Centre");
      const country = sites.getByLabel(isAr ? "الدولة" : "Country", {exact:true});
      await country.fill("Oman");
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      check(lang + " site focus stays on the next field", await country.evaluate(el => el === document.activeElement));
      check(lang + " international country and site names remain separate",
        await country.inputValue() === "Oman" && await siteName.inputValue() === "Analysis Centre");
      await page.locator("#supplementary-upload").setInputFiles(["a", "b"].map(label =>
        ({name: `${label}.txt`, mimeType: "text/plain", buffer: Buffer.from("Synthetic file") })));
      const next = page.getByRole("button", {
        name: isAr ? "التالي: الدراسة" : "Next: the study", exact: true,
      });
      await page.waitForFunction(() => document.body.innerText.includes("a.txt"));
      check(`${lang} stage progression waits for all uploads`, await next.isDisabled());
      await page.waitForFunction(() => document.body.innerText.includes("b.txt"));
      await next.click();
      await page.waitForURL("**/apply/42/stage2");
      check(`${lang} both supplementary references retained in order`,
        JSON.parse(state.app.supplementaryFilesJson).map(row => row.name).join() === "a.txt,b.txt");
      check(lang + " saves both study sites without overwriting the first",
        state.app.studyProfile?.sites?.[0]?.name === "Example Hospital" &&
        state.app.studyProfile.sites[0].access === "authorized" &&
        state.app.studyProfile.sites[1].country === "Oman" &&
        state.app.studyProfile.sites[1].source === "Hospital records" &&
        state.app.studyProfile.sites[1].access === "pending" &&
        state.app.studyProfile.sites[1].reference === "");
      await f.finish("multiple attachments");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      state.app.status = "submitted";
      state.app.submittedAt = null;
      await f.navigate("/application/42");
      const resume = page.getByRole("button", {
        name: isAr ? "متابعة تحرير الطلب" : "Continue editing",
        exact: true,
      });
      await resume.waitFor();
      check(
        `${lang} legacy AI-passed draft exposes an owner editing action`,
        await resume.isEnabled()
      );
      check(
        `${lang} legacy detail mobile has no horizontal overflow`,
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1
        )
      );
      await resume.click();
      await page.waitForURL("**/apply/42/stage2");
      await page.locator("#methodology").waitFor();
      check(
        `${lang} legacy submitted-without-timestamp draft remains editable without automatic review or submission`,
        (await page.locator("#methodology").isEnabled()) &&
          state.reviews === 0 &&
          state.submissions === 0
      );
      await page
        .locator("#methodology")
        .fill("Edited legacy preparation draft");
      await page
        .getByRole("button", {
          name: isAr ? "حفظ المسودة" : "Save draft",
          exact: true,
        })
        .click();
      await pause(350);
      check(
        `${lang} legacy preparation changes use the normal ordered save queue`,
        state.app.methodology === "Edited legacy preparation draft" &&
          state.saves.length === 1 &&
          state.submissions === 0
      );
      await f.finish("legacy passed draft compatibility");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      state.app.status = "submitted";
      state.app.submittedAt = "2026-09-15T10:00:00.000Z";
      await f.navigate("/application/42");
      check(
        `${lang} timestamped submitted record does not offer resume editing`,
        (await page
          .getByRole("button", {
            name: isAr ? "متابعة تحرير الطلب" : "Continue editing",
            exact: true,
          })
          .count()) === 0
      );
      await f.navigate("/apply/42/stage2");
      await page.locator("#methodology").waitFor();
      check(
        `${lang} timestamped submitted record keeps protocol and save action locked`,
        (await page.locator("#methodology").isDisabled()) &&
          (await page
            .getByRole("button", {
              name: isAr ? "حفظ المسودة" : "Save draft",
              exact: true,
            })
            .isDisabled())
      );
      await page.waitForFunction(() =>
        Boolean(window.__irbFixtureTools.irb_update_stage2_draft)
      );
      const rejected = await page.evaluate(async () => {
        try {
          await window.__irbFixtureTools.irb_update_stage2_draft.execute({
            applicationId: 42,
            fields: { methodology: "Forbidden post-submission edit" },
          });
          return false;
        } catch {
          return true;
        }
      });
      check(
        `${lang} browser agent cannot reopen timestamped submitted content`,
        rejected &&
          state.saves.length === 0 &&
          state.submissions === 0 &&
          state.app.methodology === protocol.methodology
      );
      await f.finish("timestamped submission freeze");
    }

    {
      const f = await fixture(lang, { saveDelay: 600 });
      const { page, state } = f;
      await f.navigate("/apply/42/stage2");
      await page.locator("#methodology").waitFor();
      check(
        `${lang} all12 protocol controls labeled and required`,
        (await page.locator("#stage2-form [required]").count()) === 12 &&
          (await page.locator("#stage2-form label[for]").count()) === 12
      );
      check(
        `${lang} short sample size preserved`,
        (await page.locator("#sampleSize").inputValue()) === "12"
      );
      check(
        `${lang} legacy outage has no score or false missing feedback`,
        (await page.locator('[data-testid="ai-review-score"]').count()) === 0 &&
          !/AI_UNAVAILABLE|Major Revision|methodology is missing/.test(
            await page.locator("body").innerText()
          )
      );
      check(
        `${lang} optional tools lazy and no model calls on load`,
        state.reviews === 0 &&
          !state.procedures.some(name =>
            /Literature|calculateSampleSize|aiAutoComplete/.test(name)
          )
      );
      check(
        `${lang} mobile no horizontal overflow`,
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1
        )
      );
      await page.setViewportSize({ width: 1280, height: 844 });
      await page.screenshot({
        path: path.join(output, `${lang}-stage2-1280.png`),
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      check(
        `${lang} actual styled form control usable`,
        await page
          .locator("#methodology")
          .evaluate(
            node =>
              node.getBoundingClientRect().width >= 260 &&
              node.getBoundingClientRect().height >= 64
          )
      );
      await page.screenshot({
        path: path.join(output, `${lang}-stage2.png`),
        fullPage: true,
      });
      await page.locator("#methodology").fill("First burst");
      await page.locator("#methodology").fill("First complete edit");
      await pause(350);
      check(`${lang} autosave debounced`, state.saves.length === 0);
      await page.waitForFunction(
        () =>
          document
            .getElementById("draft-save-status")
            .textContent.includes("Saving") ||
          document
            .getElementById("draft-save-status")
            .textContent.includes("جارٍ الحفظ")
      );
      await page.locator("#methodology").fill("Latest typed while saving");
      await page.waitForFunction(
        () =>
          document
            .getElementById("draft-save-status")
            .textContent.includes("All changes saved") ||
          document
            .getElementById("draft-save-status")
            .textContent.includes("كل التغييرات محفوظة")
      );
      check(
        `${lang} pending edit drained serially`,
        state.saves.length === 2 &&
          state.maxSavesInFlight === 1 &&
          state.app.methodology === "Latest typed while saving"
      );
      await page.locator("#riskAssessment").fill("Synthetic saved without AI");
      await page.locator("#stage2-form").evaluate(form => {
        form.requestSubmit();
        form.requestSubmit();
      });
      await pause(800);
      check(
        `${lang} form submission saves only, no duplicate write or review`,
        state.reviews === 0 && state.saves.length === 3
      );
      await page
        .getByRole("button", {
          name: isAr
            ? "فحص المسودة بالذكاء الاصطناعي (اختياري)"
            : "Check draft with AI (optional)",
          exact: true,
        })
        .evaluate(button => {
          button.click();
          button.click();
        });
      await page
        .locator("#confidentialityMeasures")
        .fill("Typed during review");
      await pause(1000);
      check(
        `${lang} review called exactly once and pending edits preserved`,
        state.reviews === 1 &&
          (await page.locator("#confidentialityMeasures").inputValue()) ===
            "Typed during review"
      );
      check(
        `${lang} outage produces no score`,
        (await page.locator('[data-testid="ai-review-score"]').count()) === 0
      );
      await page
        .getByRole("button", {
          name: isAr ? "التالي: التقديم" : "Next: submit",
          exact: true,
        })
        .click();
      await page.waitForURL("**/apply/42/submit");
      const final = page.getByRole("button", {
        name: isAr ? "تقديم الطلب" : "Submit application",
        exact: true,
      });
      await final.waitFor();
      const consent = page.locator("#formal-ai-consent");
      await checkPrivacyDisclosure(lang, consent, "formal");
      check(
        `${lang} submission requires explicit review consent`,
        (await consent.isVisible()) && !(await consent.isChecked()) && await final.isDisabled()
      );
      await consent.check();
      check(`${lang} the declarations are a separate, unticked confirmation`,
        !(await page.locator("#formal-declarations").isChecked()) && await final.isDisabled());
      await page.locator("#formal-declarations").check();
      check(
        `${lang} complete application can submit without AI score`,
        (await final.isEnabled()) && state.submissions === 0
      );
      await page.locator("summary").filter({ hasText: isAr ? "اقتراحات لتقوية طلبك" : "Ways to strengthen it" }).click();
      check(
        `${lang} quality tips guide without blocking submission`,
        (await page
          .getByRole("heading", {
            name: isAr
              ? "تحسينات مقترحة قبل التقديم"
              : "Suggested improvements before you submit",
            exact: true,
          })
          .count()) === 1 &&
          (await page
            .getByRole("link", {
              name: isAr ? "حجم عينة مبرر" : "Justified sample size",
              exact: true,
            })
            .getAttribute("href")) === "/apply/42/stage2#sampleSize" &&
          (await final.isEnabled())
      );
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 });
        check(`${lang} submit step fits at ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: path.join(output, `${lang}-submit-${width}.png`), fullPage: true });
      }
      await final.evaluate(button => {
        button.click();
        button.click();
      });
      await page.waitForURL("**/application/42");
      check(
        `${lang} final submission includes consent and the confirmed revision exactly once`,
        state.submissions === 1 && state.submission.allowAiScreening === true && state.submission.declarations === true &&
          state.submission.revision === ready.submissionRevision
      );
      check(
        `${lang} the confirmation states only that it was submitted`,
        (await page
          .getByText(
            isAr
              ? "تم تقديم طلبك."
              : "Your application is submitted.",
            { exact: true }
          )
          .count()) === 1
      );
      await f.finish("ordered saves and final submission");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      await f.navigate("/apply/42/stage2");
      await page.locator("#suggest-target").selectOption("methodology");
      await page
        .getByRole("button", {
          name: isAr ? "طلب اقتراحات" : "Request suggestions",
          exact: true,
        })
        .click();
      await page
        .locator("#methodology")
        .fill("New human edit while suggestion pending");
      await page.getByRole("dialog").waitFor();
      check(
        `${lang} AI suggestion requires explicit selection`,
        !(await page
          .getByRole("dialog")
          .locator('input[type="checkbox"]')
          .isChecked()) &&
          (await page
            .getByRole("button", {
              name: isAr ? "تطبيق المحدد" : "Apply selected",
              exact: true,
            })
            .isDisabled())
      );
      await page.getByRole("dialog").locator('input[type="checkbox"]').check();
      await page
        .getByRole("button", {
          name: isAr ? "تطبيق المحدد" : "Apply selected",
          exact: true,
        })
        .click();
      check(
        `${lang} accepting stale AI proposal preserves new human edit`,
        (await page.locator("#methodology").inputValue()) ===
          "New human edit while suggestion pending" && state.suggestions === 1
      );
      await f.finish("suggestion acceptance race");
    }
    {
      const f = await fixture(lang, {
        viewer: { ...user, id: 1, openId: "synthetic-owner", role: "admin", isOwner: true },
      });
      const { page, state } = f;
      const report = page.locator("details").filter({ hasText: isAr ? "التقرير الآلي الكامل" : "Full AI report" }).first();
      state.app.screening = { status: "pending" };
      state.app.status = "under_review";
      state.app.submittedAt = submittedNow();
      state.app.decisionRoute = "pending";
      state.card = decisionCard("pending");
      await f.navigate("/application/42");
      await page.locator('[data-ai-result="pending"]').waitFor();
      check(
        `${lang} submitted screening runs in background without resubmission`,
        (await page.getByRole("heading", { name: isAr ? "الفحص الآلي جارٍ" : "AI check is running", exact: true }).count()) === 1 &&
          (await report.count()) === 0 && (await page.locator("#submission-screening-title").count()) === 0 && state.submissions === 0
      );
      state.app.screening = {
        status: "escalated",
        outcome: "human_review_required",
        stage2: {
          status: "unavailable",
          score: null,
          passed: false,
          issues: [],
        },
      };
      state.app.decisionRoute = "attention";
      state.card = decisionCard("attention");
      // The open page picks the outcome up by itself; nobody has to refresh it.
      await report.waitFor({ timeout: 30_000 });
      await page.getByRole("heading", { name: isAr ? "لم يكتمل الفحص الآلي" : "The AI check is unclear", exact: true }).waitFor({ timeout: 30_000 });
      check(`${lang} full AI report stays folded until asked for`,
        !(await report.evaluate(node => node.open)) && !(await page.locator("#submission-screening-title").isVisible()));
      await report.locator("summary").first().click();
      await page
        .getByText(
          isAr
            ? "مطلوب متابعة المراجعة البشرية"
            : "Human review follow-up required",
          { exact: true }
        )
        .waitFor();
      await page
        .locator("summary")
        .filter({ hasText: isAr ? "ملاحظات المرحلة 2" : "Stage 2 feedback" })
        .click();
      check(
        `${lang} submitted outage no fabricated score or approval`,
        (await page.locator('[data-testid="ai-review-score"]').count()) === 0 &&
          (await page
            .getByText(isAr ? "غير متاحة" : "Unavailable", { exact: true })
            .count()) === 1
      );
      check(
        `${lang} application detail mobile no overflow`,
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1
        )
      );
      await page.screenshot({
        path: path.join(output, `${lang}-screening.png`),
        fullPage: true,
      });
      await f.finish("background screening presentation");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      state.app.screening = { status: "completed", audience: "applicant" };
      state.app.status = "pending_admin";
      state.app.submittedAt = submittedNow();
      await f.navigate("/application/42");
      const progress = page.locator('[data-applicant-status="review"]');
      await progress.waitFor();
      const promise = await progress.innerText();
      check(
        `${lang} screening does not imply an approval or an assigned reviewer`,
        promise.includes(isAr ? "استلمنا دراستك وهي قيد المراجعة" : "We have your study. It is being reviewed") &&
          promise.includes(isAr ? "٢٤ ساعة" : "24 hours") &&
          !/approved|assigned|الموافقة|كُلّف|مراجع مؤهل/i.test(promise) &&
          (await page.locator("[data-certificate]").count()) === 0
      );
      check(
        `${lang} applicant sees confidential progress without screening findings`,
        (await page
          .locator("summary")
          .filter({ hasText: isAr ? "ملاحظات المرحلة" : "feedback" })
          .count()) === 0 &&
          (await page.locator('[data-testid="ai-review-score"], [data-ai-result], #submission-screening-title').count()) === 0 &&
          !state.procedures.includes("decide.card")
      );
      check(`${lang} applicant status fits a mobile viewport`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await f.finish("confidential applicant screening");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      Object.assign(state.app, { screening: { status: "completed", audience: "applicant" }, status: "approved", aiCategory: null,
        submittedAt: "2026-09-15T00:00:00.000Z", approvedAt: "2026-09-15T01:00:00.000Z", humanDecisionAt: "2026-09-15T01:00:00.000Z",
        decisionVerified: true, irbNumber: "IRB-SA-2026-SYNTHETIC01" });
      await f.navigate("/application/42");
      await page.locator('[data-applicant-status="approved"]').waitFor();
      check(
        `${lang} approved study no longer says it waits for a reviewer`,
        (await page.locator("#submission-progress-title").count()) === 0
      );
      Object.assign(state.app, { status: "pending_admin", humanDecisionAt: null, approvedAt: null, irbNumber: null, irbCategory: "full_board" });
      await f.navigate("/application/42");
      await page.locator('[data-applicant-status="review"]').waitFor();
      check(
        `${lang} unclassified study does not claim a full board path`,
        (await page.getByText(isAr ? "يُحدَّد بعد التقديم" : "Set after you submit").count()) === 1
      );
      await f.finish("applicant status after a decision");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      // A stale owner response must never render findings for another session.
      state.app.status = "pending_admin";
      state.app.submittedAt = submittedNow();
      state.app.screening = {
        status: "escalated",
        outcome: "human_review_required",
        attention: [{ id: "private", titleEn: "OWNER_ONLY", titleAr: "OWNER_ONLY" }],
      };
      await f.navigate("/application/42");
      await page.locator('[data-applicant-status="review"]').waitFor();
      const noFindings = async () => (await page.getByText("OWNER_ONLY").count()) === 0 &&
        (await page.locator("#submission-screening-title, [data-ai-result]").count()) === 0;
      check(`${lang} applicant cannot see private findings in a stale response`, await noFindings());
      for (const [status, view] of [["resubmission_required", "changes"], ["approved", "approved"]]) {
        Object.assign(state.app, { status, humanDecisionAt: submittedNow(), decisionVerified: true });
        await f.navigate("/application/42");
        await page.locator(`[data-applicant-status="${view}"]`).waitFor();
        check(`${lang} applicant reads one status and no findings once it is ${view}`,
          await noFindings() && (await page.locator("#submission-progress-title").count()) === 0);
      }
      // Older records without a verified decision still show the plain progress panel: same rule there.
      state.app.decisionVerified = false;
      await f.navigate("/application/42");
      await page.locator("#submission-progress-title").waitFor();
      check(`${lang} applicant cannot see private findings in the progress panel`, await noFindings());
      // A committee member holding the same stale response sees no owner findings either.
      state.viewer = { ...user, id: 7, openId: "synthetic-member", role: "user" };
      Object.assign(state.app, { status: "pending_admin", humanDecisionAt: null });
      state.card = decisionCard("attention");
      await f.navigate("/application/42");
      await page.locator("[data-ai-result]").waitFor();
      await page.locator("summary").filter({ hasText: isAr ? "التقرير الآلي الكامل" : "Full AI report" }).click();
      await page.locator("#submission-progress-title").waitFor();
      check(`${lang} committee member cannot see owner findings in a stale response`,
        (await page.getByText("OWNER_ONLY").count()) === 0 && (await page.locator("#submission-screening-title").count()) === 0);
      await f.finish("stale screening privacy");
    }
    {
      const f = await fixture(lang, { submissionDelay: 800 });
      const { page, state } = f;
      await f.navigate("/apply/42/stage2");
      await page.waitForFunction(() =>
        Boolean(window.__irbFixtureTools.irb_read_stage2_draft)
      );
      const agentInfo = await page.evaluate(async () => ({
        guidance: await window.__irbFixtureTools.irb_platform_guidance.execute({}),
        submit: window.__irbFixtureTools.irb_submit_application.description,
      }));
      check(lang + " WebMCP guidance protects explicit consent and omits internal plans",
        agentInfo.guidance.pages.privacy === "/resources/guideline/privacy-policy" &&
        /outside Saudi Arabia/.test(agentInfo.submit) && /Never infer consent/.test(agentInfo.submit) &&
        !/minimax|roadmap|2027/i.test(JSON.stringify(agentInfo)));
      await page
        .locator("#methodology")
        .fill("Latest human draft for agent read");
      const read = await page.evaluate(() =>
        window.__irbFixtureTools.irb_read_stage2_draft.execute({
          applicationId: 42,
        })
      );
      check(
        `${lang} browser tool sees current unsaved owned editor`,
        read.fields.methodology === "Latest human draft for agent read"
      );
      await page.evaluate(() =>
        window.__irbFixtureTools.irb_update_stage2_draft.execute({
          applicationId: 42,
          fields: { riskAssessment: "Human-authorized agent clarification" },
        })
      );
      check(
        `${lang} browser tool updates controlled UI through same save queue`,
        (await page.locator("#riskAssessment").inputValue()) ===
          "Human-authorized agent clarification" &&
          state.app.riskAssessment === "Human-authorized agent clarification" &&
          state.maxSavesInFlight === 1
      );
      await page
        .locator("#methodology")
        .fill("Exact current version to submit");
      const refused = await page.evaluate(async revision => {
        try {
          await window.__irbFixtureTools.irb_submit_application.execute({
            applicationId: 42, confirmSubmission: true, revision,
          });
          return false;
        } catch { return true; }
      }, ready.submissionRevision);
      check(`${lang} WebMCP cannot infer screening consent from permission to submit`,refused && !state.submissions);
      const pending = page.evaluate(revision =>
        window.__irbFixtureTools.irb_submit_application.execute({
          applicationId: 42,
          confirmSubmission: true,
          revision,
          allowAiScreening: true,
        }), ready.submissionRevision
      );
      await page.waitForFunction(
        () =>
          document.getElementById("methodology").disabled ||
          document.getElementById("methodology").closest("fieldset").disabled
      );
      check(
        `${lang} agent submission locks editing before final mutation`,
        await page.locator("#methodology").isDisabled()
      );
      const rejected = await page.evaluate(async () => {
        try {
          await window.__irbFixtureTools.irb_update_stage2_draft.execute({
            applicationId: 42,
            fields: { methodology: "late agent mutation" },
          });
          return false;
        } catch {
          return true;
        }
      });
      check(`${lang} agent cannot change protocol during submission`, rejected);
      await pending;
      check(
        `${lang} agent submits flushed version once and leaves successful form readonly`,
        state.submissions === 1 &&
          state.app.methodology === "Exact current version to submit" &&
          (await page.locator("#methodology").isDisabled())
      );
      await f.finish("browser agent submission lease");
    }
    {
      const f = await fixture(lang, { saveFail: true });
      const { page, state } = f;
      await f.navigate("/apply/42/stage2");
      await page.locator("#methodology").fill("Keep my unsaved protocol");
      await page
        .getByRole("button", {
          name: isAr ? "التالي: التقديم" : "Next: submit",
          exact: true,
        })
        .click();
      await page
        .getByRole("button", {
          name: isAr ? "إعادة الحفظ" : "Retry save",
          exact: true,
        })
        .waitFor();
      check(
        `${lang} failed save blocks navigation and retains text`,
        page.url().endsWith("/stage2") &&
          (await page.locator("#methodology").inputValue()) ===
            "Keep my unsaved protocol"
      );
      state.saveFail = false;
      await page
        .getByRole("button", {
          name: isAr ? "إعادة الحفظ" : "Retry save",
          exact: true,
        })
        .click();
      await pause(450);
      check(
        `${lang} retry saves retained draft`,
        state.app.methodology === "Keep my unsaved protocol"
      );
      await f.finish("failed save recovery");
    }
    {
      const f = await fixture(lang, { saveFail: true });
      const { page, state } = f;
      await f.navigate("/apply/42/stage2");
      await page.locator("#methodology").fill("Recover this answer");
      await page.evaluate(() => history.pushState(null, "", "/apply/42/stage1"));
      await page.locator("#researchTitle").waitFor();
      await pause(450);
      state.saveFail = false;
      state.app.riskAssessment = "Newer saved safeguards";
      await page.goBack();
      await page.getByRole("heading", { name: isAr ? "مراجعة التغييرات غير المحفوظة" : "Review unsaved edits" }).waitFor();
      const blocked = await page.evaluate(async () => {
        try {
          await window.__irbFixtureTools.irb_update_stage2_draft.execute({
            applicationId: 42, fields: { riskAssessment: "Unconfirmed change" },
          });
          return false;
        } catch {
          return true;
        }
      });
      await pause(900);
      check(`${lang} stale unsaved draft cannot silently overwrite a newer answer`,
        blocked && state.saves.length === 1 && state.app.riskAssessment === "Newer saved safeguards");
      await page.getByRole("checkbox", { name: isAr ? "المنهجية" : "Methodology", exact: true }).check();
      await page.getByRole("button", { name: isAr ? "استعادة المحدد وحفظه" : "Restore and save selected edits" }).click();
      await page.locator("#methodology").waitFor();
      await page.getByRole("button", { name: isAr ? "حفظ المسودة" : "Save draft", exact: true }).click();
      await page.waitForFunction(() => /All changes saved|كل التغييرات محفوظة/.test(document.querySelector("#draft-save-status")?.textContent || ""));
      check(`${lang} restoring one edit keeps newer server answers`,
        state.saves.length === 2 && state.app.methodology === "Recover this answer" && state.app.riskAssessment === "Newer saved safeguards");
      await f.finish("stale draft recovery");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      Object.assign(state.app, { researchTitle: "", researchType: null, piDepartment: "" });
      await f.navigate("/apply/42/stage1");
      const next = page.getByRole("button", { name: isAr ? "التالي: الدراسة" : "Next: the study", exact: true });
      await next.click();
      check(`${lang} the first unanswered basic is focused and explained`,
        await page.locator("#researchType").evaluate(node => node === document.activeElement) &&
        (await page.getByRole("alert").count()) === 3 && page.url().includes("/stage1") && state.stage1Saves === 0);
      await page.locator("#researchType").selectOption("survey_questionnaire");
      await page.locator("#researchTitle").fill("Sleep quality of nurses in Riyadh");
      await page.waitForFunction(() => /All changes saved|كل التغييرات محفوظة/.test(document.querySelector("#draft-save-status")?.textContent || ""));
      check(`${lang} basics save by themselves, without a review path or a model call`,
        state.app.researchTitle === "Sleep quality of nurses in Riyadh" && state.app.researchType === "survey_questionnaire" &&
        state.stage1Saves >= 1 && !state.procedures.some(name => /Review$|aiAuto|aiResolve/.test(name)));
      check(`${lang} a survey asks for its questionnaire`, await page.locator("#questionnaireFileUrl").isVisible());
      await page.locator("#piEmail").fill("half@");
      await page.locator("#piDepartment").fill("Nursing");
      await page.waitForFunction(() => /All changes saved|كل التغييرات محفوظة/.test(document.querySelector("#draft-save-status")?.textContent || ""));
      check(`${lang} a half-typed email does not hold back other answers`,
        state.app.piDepartment === "Nursing" && state.app.piEmail === user.email);
      await page.locator("#piEmail").fill(user.email);
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        check(`${lang} basics fit at ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: path.join(output, `${lang}-basics-${width}.png`), fullPage: true });
      }
      state.basicsFail = true;
      await page.locator("#researchTitle").fill("Sleep quality of nurses in Jeddah");
      await next.click();
      await page.getByRole("button", { name: isAr ? "إعادة الحفظ" : "Save again" }).waitFor();
      check(`${lang} a failed save keeps the page and the text`, page.url().includes("/stage1") &&
        (await page.locator("#researchTitle").inputValue()) === "Sleep quality of nurses in Jeddah");
      state.basicsFail = false;
      await next.click();
      await page.waitForURL("**/apply/42/stage2");
      check(`${lang} the next step opens after the save succeeds`, state.app.researchTitle === "Sleep quality of nurses in Jeddah");
      await f.finish("basics autosave");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      state.readiness = {
        ...ready,
        canSubmit: false,
        readyToConfirm: false,
        missingFields: [
          { field: "declaration_honesty", stage: 1, labelEn: "Accuracy declaration", labelAr: "إقرار صحة المعلومات" },
          { field: "methodology", stage: 2, labelEn: "Study design and methodology", labelAr: "تصميم الدراسة ومنهجيتها" },
        ],
        fixes: [
          { code: "sample_size", field: "sampleSize", stage: 2, messageEn: "Sample size: give a number.", messageAr: "حجم العينة: اذكر عدداً." },
        ],
      };
      await f.navigate("/apply/42/submit");
      const link = page.getByRole("link", { name: isAr ? /تصميم الدراسة ومنهجيتها/ : /Study design and methodology/ });
      await link.waitFor();
      const box = page.locator('section[aria-labelledby="to-fix"]');
      check(
        `${lang} missing answers and problems are listed together and submission is disabled`,
        (await link.getAttribute("href")) === "/apply/42/stage2#methodology" &&
          (await box.getByRole("link").count()) === 2 &&
          !/declaration|إقرار/i.test(await box.innerText()) &&
          (await page.locator("#formal-declarations").isDisabled()) &&
          (await page.getByRole("button", { name: isAr ? "تقديم الطلب" : "Submit application", exact: true }).isDisabled())
      );
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        check(`${lang} fix list fits at ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: path.join(output, `${lang}-fixes-${width}.png`), fullPage: true });
      }
      await link.click();
      await page.locator("#methodology").waitFor();
      await pause(100);
      check(
        `${lang} missing-field link focuses actual editable control`,
        await page
          .locator("#methodology")
          .evaluate(node => document.activeElement === node)
      );
      await page.locator("#methodology").fill("asdf asdf asdf");
      await page.locator("#sampleSize").focus();
      await page.locator("#methodology-help").getByRole("status").waitFor();
      check(`${lang} an unreadable answer is explained next to the field`,
        /cannot be read|غير مفهوم/.test(await page.locator("#methodology-help").innerText()));
      await f.finish("readiness requirements");
    }
    {
      const f = await fixture(lang, { fixes: [
        { code: "sample_size", field: "sampleSize", stage: 2, messageEn: "Sample size: give a number.", messageAr: "حجم العينة: اذكر عدداً." },
      ] });
      const { page } = f;
      await f.navigate("/chat-apply?id=42");
      const fix = page.getByRole("button", { name: isAr ? "حجم العينة: اذكر عدداً." : "Sample size: give a number." });
      await fix.waitFor();
      await fix.click();
      await page.waitForURL("**/apply/42/stage2#sampleSize");
      check(`${lang} chat shows the same problems and opens the field`, true);
      await f.finish("chat blockers");
    }
    {
      const f = await fixture(lang, { recoveryAvailable: false });
      const { page, state } = f;
      await f.navigate("/forgot-password");
      await page
        .getByRole("link", {
          name: isAr ? "التواصل مع الدعم" : "Contact support",
          exact: true,
        })
        .waitFor();
      check(
        `${lang} disabled recovery service does not accept or promise an email request`,
        (await page.locator('form button[type="submit"]').isDisabled()) &&
          state.recovery.length === 0
      );
      await f.finish("unavailable recovery service");
    }
    {
      const f = await fixture(lang);
      const { page, state } = f;
      await f.navigate("/auth");
      await page
        .getByRole("button", {
          name: isAr ? "نسيت كلمة المرور؟" : "Forgot your password?",
          exact: true,
        })
        .click();
      await page.locator("#recovery-email").fill("synthetic@example.invalid");
      await page.locator("form").evaluate(form => {
        form.requestSubmit();
        form.requestSubmit();
      });
      await page
        .getByRole("status")
        .filter({ hasText: isAr ? "إذا كان البريد" : "If the address" })
        .waitFor();
      check(
        `${lang} recovery request generic and deduplicated`,
        state.recovery.length === 1 &&
          state.recovery[0].path === "/api/auth/forgot-password"
      );
      const token = "a".repeat(64);
      await f.navigate(`/reset-password#token=${token}`);
      await page.locator("#new-password").waitFor();
      check(
        `${lang} token cleared from URL and not persisted`,
        page.url().endsWith("/reset-password") &&
          !(
            await page.evaluate(() =>
              JSON.stringify({ ...localStorage, ...sessionStorage })
            )
          ).includes(token)
      );
      await page.locator("#new-password").fill("Synthetic-new-password!");
      await page.locator("#confirm-password").fill("Synthetic-new-password!");
      await page.locator("form").evaluate(form => {
        form.requestSubmit();
        form.requestSubmit();
      });
      await page
        .getByRole("status")
        .filter({
          hasText: isAr ? "تم تغيير كلمة المرور" : "Your password was changed",
        })
        .waitFor();
      check(
        `${lang} reset sends captured token only once with no referrer`,
        state.recovery.length === 2 &&
          state.recovery[1].input.token === token &&
          state.recovery[1].referrer === ""
      );
      check(
        `${lang} successful reset clears password controls`,
        (await page.locator('input[type="password"]').count()) === 0
      );
      check(
        `${lang} reset route noindex`,
        (
          await page.locator('meta[name="robots"]').getAttribute("content")
        ).includes("noindex")
      );
      await page.screenshot({
        path: path.join(output, `${lang}-password-reset.png`),
        fullPage: true,
      });
      await f.navigate("/reset-password");
      check(
        `${lang} bare reset link cannot submit`,
        (await page.locator("form").count()) === 0
      );
      check(
        `${lang} recovery paths excluded from analytics`,
        !state.procedures.includes("analytics.ingest")
      );
      await f.navigate(`/reset-password?token=${"b".repeat(64)}`);
      await page.locator("#new-password").waitFor();
      check(
        `${lang} legacy query reset link stripped`,
        page.url().endsWith("/reset-password")
      );
      state.recoveryError = 400;
      await page.locator("#new-password").fill("Synthetic-retry-password!");
      await page.locator("#confirm-password").fill("Synthetic-retry-password!");
      await page.locator("form").evaluate(form => form.requestSubmit());
      await page.getByRole("alert").waitFor();
      check(
        `${lang} invalid reset redacts server error and clears passwords`,
        !(await page.getByRole("alert").innerText()).includes(
          "PRIVATE_PROVIDER"
        ) &&
          (await page.locator("#new-password").inputValue()) === "" &&
          (await page.locator("#confirm-password").inputValue()) === ""
      );
      await f.finish("password recovery privacy");
    }
  }
  await writeFile(
    path.join(output, "receipt.json"),
    JSON.stringify(
      { passed: true, checks, sourceHashes, artifacts: output },
      null,
      2
    )
  );
  process.stdout.write(
    JSON.stringify({ passed: true, checks: checks.length, artifacts: output }) +
      "\n"
  );
} catch (error) {
  await writeFile(
    path.join(output, "receipt.json"),
    JSON.stringify(
      {
        passed: false,
        checks,
        sourceHashes,
        error: String(error),
        artifacts: output,
      },
      null,
      2
    )
  );
  throw error;
} finally {
  if (browser) await browser.close();
  await server.close();
}
