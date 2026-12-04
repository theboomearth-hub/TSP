import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type Page } from "@playwright/test";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import path from "node:path";
import { readFileSync } from "node:fs";
import { capturePublishingConsent } from "@shared/publishing-consent";

// Real React/Radix/Query and actual Tailwind layout. Every fetch, clipboard write
// and window.open is mocked; Chromium cannot reach any server or provider.
let browser: Browser;
let page: Page;
let bundle: string;
let css: string;
const root = path.resolve(import.meta.dirname, "../../..");
const draft = (id = "d", publishStatus = "draft", platform = "linkedin") => ({ id, publishStatus, platform, content: `Review this ${id} post before publishing.`, tone: "professional", media: [], platformPublishRules: {}, updatedAt: "2026-09-17T09:00:00.000Z" });
const schedule = (states: string[], status = "scheduled", draftId = "d") => ({
  id: `s-${draftId}`, draftId, status, scheduledPublishAt: "2026-09-20T09:00:00Z", updatedAt: "2026-09-17T09:00:00.000Z", draft: draft(draftId),
  targets: states.map((state, index) => ({ id: `t${index}`, platform: ["linkedin", "twitter"][index], status: state, revision: 0, updatedAt: "2026-09-17T09:00:00.000Z", lastError: state === "failed" ? "Reconnect the account" : null })),
});
const consentForFixture = (item = draft(), previous: ReturnType<typeof schedule> | null = null) => capturePublishingConsent(item, previous)!;
const fixture = () => ({
  drafts: [draft()], schedules: [],
  profile: { timezone: "Asia/Kolkata", preferredPublishTime: "18:45", defaultPlatform: "twitter", enabledPlatforms: ["linkedin", "twitter", "bluesky", "mastodon", "devto", "telegram", "medium"] },
  integrations: ["linkedin", "twitter", "bluesky", "mastodon", "devto", "telegram", "medium"].map((key) => ({ key, enabled: true })),
  rules: [], postSchedules: [schedule(["published", "queued"])], scheduleError: false, clipboardError: false, popupBlocked: false, publishError: false,
});

beforeAll(async () => {
  const result = await build({
    absWorkingDir: root,
    stdin: { resolveDir: root, sourcefile: "publishing-test-harness.tsx", loader: "tsx", contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClientProvider } from "@tanstack/react-query";
      import { queryClient } from "@/lib/queryClient";
      import Drafts from "@/pages/drafts";
      import Overview from "@/pages/overview";
      import Calendar from "@/pages/calendar";
      import { ScheduleArticleModal } from "@/components/schedule-article-modal";
      import { AppTourProvider } from "@/components/app-tour";
      import { usePublishStatus, useDraftPublishStatus } from "@/hooks/use-publish-status";
      import { recheckPublishingRecovery } from "@/lib/publishing";
      import { assertPublishingConsent } from "@shared/publishing-consent";
      import { Link, useLocation } from "wouter";
      window.__calls = []; window.__toasts = []; window.__copies = []; window.__opens = []; window.__pending = [];
      window.__handoffs = []; window.__popupCloses = 0; window.__clipboardPending = [];
      window.__directPending = []; window.__detailPending = [];
      window.__refresh = () => queryClient.invalidateQueries();
      window.open = (...args) => {
        window.__opens.push(args);
        if (window.__state.popupThrows) throw new Error("Popup denied");
        if (window.__state.popupBlocked) return null;
        return { opener: {}, closed: false, close() { this.closed = true; window.__popupCloses++; }, document: {
          createElement: () => ({ href: "", target: "", rel: "", referrerPolicy: "", click() { window.__handoffs.push({ href: this.href, rel: this.rel, referrerPolicy: this.referrerPolicy }); } }),
          body: { appendChild() {} },
        } };
      };
      Object.defineProperty(navigator, "clipboard", { value: window.__state.clipboardMissing ? undefined : { writeText: async text => {
        if (window.__state.deferClipboard) await new Promise(resolve => window.__clipboardPending.push(resolve));
        if (window.__state.clipboardError) throw new Error("Clipboard denied"); window.__copies.push(text);
      } } });
      window.fetch = async (url, options = {}) => {
        window.__calls.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null, signal: options.signal });
        const s = window.__state;
        const findDraft = id => [...s.drafts, ...(s.detailDrafts || [])].find(item => item.id === id);
        if (String(url).endsWith("/details")) {
          const current = findDraft(decodeURIComponent(String(url).split("/")[3]));
          if (s.deferDetails) await new Promise(resolve => window.__detailPending.push(resolve));
          if (s.detailsError) return new Response(JSON.stringify({ message: "Details unavailable" }), { status: Number(s.detailsError) || 503 });
          return new Response(JSON.stringify(current || { message: "Draft not found" }), { status: current ? 200 : 404 });
        }
        if ((options.method === "POST" || options.method === "PUT") && (String(url).endsWith("/schedule") || String(url).endsWith("/publish-now"))) {
          const id = decodeURIComponent(String(url).split("/")[3]);
          try { assertPublishingConsent(JSON.parse(options.body || "{}").consent, findDraft(id), s.schedules.find(item => item.draftId === id) || null); }
          catch { return new Response(JSON.stringify({ code: "publishing_reconfirm_required", message: "Draft or publishing targets changed. Refresh and review, then confirm again. Nothing was admitted by this request." }), { status: 409 }); }
          if (s.tourStep && String(url).endsWith("/schedule")) {
            return new Response(JSON.stringify(s.failSchedule ? { message: "Schedule not saved" } : {
              id: "saved", draftId: id, status: "scheduled", scheduledPublishAt: JSON.parse(options.body).publishAt, message: "Saved",
            }), { status: s.failSchedule ? 500 : 200 });
          }
        }
        if (String(url).endsWith("/bulk-schedule")) {
          const input = JSON.parse(options.body), scheduled = [], failed = [], errors = {};
          for (const id of input.draftIds) {
            try { assertPublishingConsent(input.consents?.[id], findDraft(id), s.schedules.find(item => item.draftId === id) || null); scheduled.push(id); }
            catch { failed.push(id); errors[id] = { code: "publishing_reconfirm_required", status: 409, message: "Draft or publishing targets changed. Review and confirm again." }; }
          }
          return new Response(JSON.stringify({ scheduled, failed, errors, message: scheduled.length + " scheduled, " + failed.length + " failed" }));
        }
        if (String(url).endsWith("/publish-status")) {
          const draftId = decodeURIComponent(String(url).split("/")[3]);
          const snapshot = JSON.stringify({ schedule: s.schedules.find(item => item.draftId === draftId) || null });
          if (s.deferStatus) await new Promise(resolve => window.__pending.push(resolve));
          return new Response(s.scheduleError ? JSON.stringify({ message: "Temporarily unavailable" }) : snapshot, { status: s.scheduleError ? 503 : 200 });
        }
        if (String(url).includes("/publish-logs")) {
          if (s.deferLogs) await new Promise(resolve => window.__pending.push(resolve));
          return new Response(JSON.stringify(s.logs || []), { status: s.logError ? 503 : 200 });
        }
        if (url === "/api/drafts" && options.method === "POST") {
          const copy = { ...JSON.parse(options.body), id: "copy", status: "draft", publishStatus: "draft", publishedAt: null, scheduledAt: null };
          s.drafts.push(copy); return new Response(JSON.stringify(copy));
        }
        if (options.method === "PATCH") {
          if (s.patchError) return new Response(JSON.stringify({ code: "draft_immutable", message: "Published draft is immutable" }), { status: 409 });
          const current = s.drafts.find(item => item.id === decodeURIComponent(String(url).split("/")[3]));
          const input = JSON.parse(options.body);
          if (!current || input.expectedContent !== current.content || input.expectedUpdatedAt !== current.updatedAt) return new Response(JSON.stringify({ code: "draft_conflict", message: "Draft changed elsewhere" }), { status: 409 });
          Object.assign(current, { content: input.content.trim(), updatedAt: new Date().toISOString() });
          return new Response(JSON.stringify(current));
        }
        if (String(url).endsWith("/editing-snapshot")) {
          if (s.snapshotError) return new Response(JSON.stringify({ message: "Snapshot unavailable" }), { status: 503 });
          const current = s.drafts.find(item => item.id === decodeURIComponent(String(url).split("/")[3]));
          return new Response(JSON.stringify(current || { message: "Draft not found" }), { status: current ? 200 : 404 });
        }
        if (String(url).includes("/api/jobs/")) {
          if (s.deferJob && String(url).includes("old")) await new Promise(resolve => window.__pending.push(resolve));
          return new Response(JSON.stringify({ id: String(url).includes("old") ? "old" : "new", state: "completed", progress: { platform: "linkedin", status: "skipped" } }));
        }
        if (String(url).includes("publish-now")) {
          if (s.deferPublish) await new Promise(resolve => window.__directPending.push(resolve));
          s.schedules = s.postSchedules;
          if (s.publishError) throw new TypeError("Failed to fetch");
          return new Response(JSON.stringify({ jobId: "first", jobIds: ["first", "second"], status: "queued" }));
        }
        if (String(url).endsWith("/repetition-check")) return new Response(JSON.stringify({ matches: [] }));
        if (String(url).endsWith("/approve-publishing")) {
          const current = findDraft(decodeURIComponent(String(url).split("/")[3]));
          const expected = JSON.parse(options.body);
          if (s.approvalError || !current || expected.content !== current.content || expected.updatedAt !== current.updatedAt) return new Response(JSON.stringify({ message: "Draft revision changed. Review the current draft." }), { status: 409 });
          current.publishApprovedAt = new Date().toISOString();
          return new Response(JSON.stringify(current));
        }
        if (String(url).includes("/targets/")) {
          if (s.recoverySchedules) s.schedules = s.recoverySchedules;
          if (s.recoveryError === "network") throw new TypeError("Failed to fetch");
          return new Response(JSON.stringify({ message: "Request processed" }), { status: s.recoveryError ? 503 : 200 });
        }
        if ((options.method || "GET") !== "GET") return new Response(JSON.stringify({ id: "saved", scheduled: ["d"], failed: [], message: "Saved" }));
        if (String(url).startsWith("/api/drafts/scheduled")) {
          if (s.scheduleError) return new Response(JSON.stringify({ message: "Temporarily unavailable" }), { status: 503 });
          return new Response(JSON.stringify({ items: s.schedules, total: s.schedules.length }));
        }
        if (url === "/api/drafts" || String(url).startsWith("/api/drafts?")) {
          const params = new URL(String(url), "http://localhost").searchParams;
          const offset = Number(params.get("offset") || 0);
          const limit = Number(params.get("limit") || 200);
          return new Response(JSON.stringify(s.draftsError ? { message: "Unavailable" } : s.drafts.slice(offset, offset + limit)), { status: s.draftsError ? 503 : 200 });
        }
        if (url === "/api/profile") return new Response(JSON.stringify(s.profile));
        if (String(url).startsWith("/api/inbox?")) {
          const offset = Number(new URL(String(url), "http://localhost").searchParams.get("offset") || 0);
          return new Response(JSON.stringify((s.inbox || []).slice(offset, offset + 200)));
        }
        if (url === "/api/me") return new Response(JSON.stringify({ firstName: "Local" }));
        if (url === "/api/analytics/summary") return new Response(JSON.stringify({}));
        if (url === "/api/team/context") return new Response(JSON.stringify({ tenantKind: "personal", role: "owner" }));
        if (url === "/api/integrations") return new Response(JSON.stringify(s.integrations));
        if (url === "/api/publishing-rules") return new Response(JSON.stringify(s.rules));
        if (String(url).includes("/status")) return new Response(JSON.stringify(s.connections?.[String(url).split("/")[3]] ?? { connected: true, assessment: { canPublish: true, status: "connected" } }));
        // Calendar reads the layout and, in the Inbox layout only, the 30-day plan. Default: Classic, no plan.
        if (url === "/api/features") return new Response(JSON.stringify(s.features || {}));
        if (String(url).startsWith("/api/plan?")) return new Response(JSON.stringify(s.plan || { timezone: "UTC", from: "2026-09-17", to: "2026-10-17", days: 30, postsPerWeek: 0, hasStrategy: false, entries: [], states: {} }));
        throw new Error("Unmocked URL: " + url);
      };
      function JobHarness() {
        const [id, setId] = useState("old"); const result = usePublishStatus(id, 100);
        return <><button onClick={() => setId("new")}>Switch job</button><output>{JSON.stringify(result.status)}</output></>;
      }
      function MonitorHarness() {
        const [id, setId] = useState("d"); const result = useDraftPublishStatus(id, 100);
        return <><button onClick={() => setId("other")}>Switch draft</button><button onClick={() => recheckPublishingRecovery("d")}>Recover draft</button><button onClick={() => recheckPublishingRecovery("unrelated")}>Recover unrelated</button><output>{JSON.stringify({ schedule: result.schedule, outcome: result.outcome, error: result.error })}</output></>;
      }
      function App() {
        const [open, setOpen] = useState(true);
        const [location, navigate] = useLocation();
        window.__navigate = navigate;
        return <QueryClientProvider client={queryClient}><AppTourProvider scope="publishing-fixture" enabled={Boolean(window.__state.tourStep)}><Link id="leave-content" href="/elsewhere">Leave Content</Link>{location === "/elsewhere" ? <Link href="/">Return to Content</Link> : window.__surface === "overview" ? <Overview /> : window.__surface === "calendar" ? <Calendar /> : window.__surface === "modal" ? <><button onClick={() => setOpen(true)}>Reopen modal</button><ScheduleArticleModal draftId="d" open={open} onOpenChange={setOpen} /></> : window.__surface === "jobs" ? <JobHarness /> : window.__surface === "monitor" ? <MonitorHarness /> : <Drafts />}</AppTourProvider></QueryClientProvider>;
      }
      createRoot(document.getElementById("root")).render(<App />);
    ` },
    bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [{ name: "mock-user-boundaries", setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/(dev-auth|auth)$|^@\/hooks\/(use-toast|use-inbox-refresh-job)$|^@\/components\/dashboard\/create-post-provider$/ }, args => ({ path: args.path, namespace: "mock" }));
      builder.onLoad({ filter: /.*/, namespace: "mock" }, args => {
        const mocks: Record<string, string> = {
          "@/lib/dev-auth": "export const useIsSignedIn = () => true;",
          "@/lib/auth": "export const useAuth = () => ({ user: { firstName: 'Local' } });",
          "@/hooks/use-toast": "export const useToast = () => ({ toast: value => window.__toasts.push(value) });",
          "@/hooks/use-inbox-refresh-job": "export const useInboxRefreshJob = () => ({ status: 'idle', progress: {}, isLoading: false, startRefresh() {}, checkAgain() {} }); export const refreshJobMessage = () => '';",
          "@/components/dashboard/create-post-provider": "export const useCreatePost = () => ({ hasCreation: false, openCreate() {}, startNewCreate() {} });",
        };
        return { contents: mocks[args.path], loader: "js" };
      });
    } }],
  });
  bundle = result.outputFiles[0].text;
  const stylesheet = readFileSync(path.join(root, "client/src/index.css"), "utf8")
    .replace('@import "./design/tokens.generated.css";', readFileSync(path.join(root, "client/src/design/tokens.generated.css"), "utf8"));
  css = (await postcss([tailwindcss(path.join(root, "tailwind.config.ts"))]).process(stylesheet, { from: path.join(root, "client/src/index.css") })).css;
  browser = await chromium.launch({ headless: true });
}, 30_000);
afterEach(async () => { await page?.close(); });
afterAll(async () => { await browser?.close(); });

async function mount(surface = "drafts", overrides: Record<string, unknown> = {}, width = 1280, initialPath = "/") {
  page = await browser.newPage({ viewport: { width, height: 850 }, timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  await page.route("https://publishing.test/", route => route.fulfill({ contentType: "text/html", body: '<div id="root" style="height:100dvh"></div>' }));
  await page.goto("https://publishing.test/");
  await page.evaluate(initialPath => history.replaceState({ retained: "handoff-context" }, "", initialPath), initialPath);
  await page.clock.install({ time: new Date("2026-09-17T10:00:00Z") });
  await page.evaluate(({ surface, state }) => Object.assign(window, { __surface: surface, __state: state }), { surface, state: { ...fixture(), ...overrides } });
  if (typeof overrides.tourStep === "number") {
    await page.evaluate(step => localStorage.setItem("tsp-app-tour:v3:publishing-fixture",
      JSON.stringify({ step, draftId: "d", dismissed: false, completed: false })), overrides.tourStep);
  }
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle });
}
async function calls() {
  // Repetition-check is a read-only, auto-firing advisory (POST only because
  // of body size, not a mutation) — excluded so it doesn't pollute the many
  // "no write happened" assertions below, which predate this background check.
  return page.evaluate(() => (window as any).__calls
    .filter((call: any) => !String(call.url).endsWith("/repetition-check"))
    .map((call: any) => ({ url: call.url, method: call.method, body: call.body, aborted: call.signal?.aborted })));
}
async function change(overrides: Record<string, unknown>, refresh = false) {
  await page.evaluate(async ({ overrides, refresh }) => { Object.assign((window as any).__state, overrides); if (refresh) await (window as any).__refresh(); }, { overrides, refresh });
}
async function openPublish(scheduled = false) {
  if (scheduled) await page.getByTestId("tab-scheduled").click();
  await page.getByTestId("button-post-d").click();
  await browserExpect(page.getByTestId("button-publish-now")).toBeEnabled();
}

describe("tour with real publishing controls", () => {
  it("waits for target delivery rather than accepting a publish-now request as success", async () => {
    await mount("drafts", { tourStep: 10, postSchedules: [schedule(["queued"], "scheduled")] });
    page.setDefaultTimeout(3000);
    await openPublish();
    await tourNext();
    await browserExpect(page.getByTestId("dialog-app-tour")).toContainText("Confirm your publishing choice");
    await page.getByTestId("button-publish-now").click();
    await browserExpect(page.getByTestId("dialog-app-tour")).toContainText("Confirm your publishing choice");
    await browserExpect(page.getByTestId("dialog-app-tour")).not.toContainText("Done. Select Next");
    await change({ schedules: [schedule(["published"], "published")] }, true);
    await tourNext();
    await browserExpect(page.getByTestId("app-tour-outcome")).toContainText("Publication confirmed");
    expect((await calls()).filter((call: { url: string; method: string }) => call.url.endsWith("/publish-now") && call.method === "POST")).toHaveLength(1);
  }, 15000);

  it("does not advance on failed copying and labels a successful handoff as manual", async () => {
    await mount("drafts", { tourStep: 10, clipboardError: true });
    await openPublish();
    await tourNext();
    await page.getByTestId("button-copy-and-post").click();
    await browserExpect(page.getByTestId("dialog-app-tour")).toContainText("Confirm your publishing choice");
    await browserExpect(page.getByTestId("dialog-app-tour")).not.toContainText("Done. Select Next");
    await change({ clipboardError: false });
    await page.getByTestId("button-copy-and-post").click();
    await tourNext();
    await browserExpect(page.getByTestId("app-tour-outcome")).toContainText("has not verified publication");
    expect((await calls()).filter((call: { method: string }) => call.method !== "GET")).toEqual([]);
  });

  it.each([1280, 390])("waits for scheduling consent and a successful server response at %i px", async width => {
    await mount("drafts", { tourStep: 10, failSchedule: true }, width);
    await page.getByTestId("button-schedule-d").click();
    await tourNext();
    page.setDefaultTimeout(3000);
    const dialog = page.getByRole("dialog", { name: "Schedule Article Publication" });
    const submit = dialog.getByRole("button", { name: "Schedule Article", exact: true });
    if (width < 900) await page.getByRole("button", { name: "Minimize guide" }).click();
    await dialog.getByLabel("Publication Date", { exact: true }).fill("2026-09-20");
    await browserExpect(submit).toBeDisabled();
    await dialog.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." }).check();
    await submit.click();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__toasts.some((toast: { description: string }) => toast.description === "Schedule not saved"))).toBe(true);
    if (width < 900) {
      await browserExpect(page.getByRole("button", { name: "Show guide, step 9 of 10" })).toBeVisible(); // Workspace steps only.
    } else await browserExpect(page.getByTestId("dialog-app-tour")).toContainText("Confirm your publishing choice");
    await change({ failSchedule: false });
    await dialog.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." }).check();
    await submit.click();
    await tourNext();
    await browserExpect(page.getByTestId("app-tour-outcome")).toContainText("not published yet");
  }, 15000);

  it("reconciles a resumed exact draft from persisted delivery status without resending", async () => {
    await mount("drafts", { tourStep: 11, drafts: [draft("d", "published")], schedules: [schedule(["published"], "published")] });
    await tourNext();
    await browserExpect(page.getByTestId("app-tour-outcome")).toContainText("Publication confirmed");
    expect((await calls()).filter((call: { method: string }) => call.method !== "GET")).toEqual([]);
  });
});

async function tourNext() {
  await browserExpect(page.getByTestId("dialog-app-tour")).toContainText("Done. Select Next to continue.");
  await page.getByTestId("button-app-tour-next").click();
}

describe("Home dashboard metric mappings (isolated browser)", () => {
  it("renders complete totals, confirmed streaks, durations and every pipeline stage", async () => {
    const posts = [
      ...Array.from({ length: 205 }, (_, index) => draft(`ready-${index}`)),
      ...["16", "17"].map(day => ({
        ...draft(`published-${day}`, "published"), publishedAt: `2026-09-${day}T09:00:00Z`, createdAt: `2026-09-${day}T06:00:00Z`,
      })),
      draft("queued", "queued"), draft("mixed", "scheduled"), draft("unknown", "unknown"),
    ];
    await mount("overview", {
      drafts: posts,
      schedules: [schedule(["queued"], "scheduled", "queued"), schedule(["queued", "failed"], "scheduled", "mixed")],
      inbox: [
        ...Array.from({ length: 205 }, (_, index) => ({ id: `article-${index}`, status: "active", headline: "A useful industry story", summary: "Story summary", articleUrl: "https://news.test/story" })),
        { id: "dismissed", status: "dismissed", headline: "Dismissed story", articleUrl: "https://news.test/story" },
        { id: "login", status: "active", headline: "Login", articleUrl: "https://news.test/login" },
      ],
    });
    await browserExpect(page.getByTestId("kpi-published")).toContainText("2");
    await browserExpect(page.getByTestId("kpi-pipeline")).toContainText("205");
    await browserExpect(page.getByTestId("kpi-time-to-publish")).toContainText("3.0h");
    await browserExpect(page.getByTestId("kpi-attention")).toContainText("2");
    await browserExpect(page.getByTestId("card-posting-streak")).toContainText("2 days");
    const pipeline = page.getByTestId("card-content-funnel");
    await browserExpect(pipeline.getByTestId("pipeline-count-discover")).toHaveText("205");
    await browserExpect(pipeline.getByTestId("pipeline-count-ready")).toHaveText("205");
    await browserExpect(pipeline.getByTestId("pipeline-count-scheduled")).toHaveText("1");
    await browserExpect(pipeline.getByTestId("pipeline-count-published")).toHaveText("2");
    await browserExpect(pipeline.getByTestId("pipeline-stage-ready")).toHaveAttribute("data-next-action", "true");
    await browserExpect(pipeline.getByRole("link", { name: "Review drafts" })).toHaveAttribute("href", "/dashboard/content?view=ready");
    await browserExpect(pipeline.getByTestId("card-attention-required")).toContainText("2 posts need attention");
    await browserExpect(pipeline.getByRole("link", { name: "Review posts" })).toHaveAttribute("href", "/dashboard/content?view=attention");
    expect((await calls()).some((call: { url: string }) => call.url === "/api/drafts?limit=200&offset=200")).toBe(true);
    expect((await calls()).some((call: { url: string }) => call.url === "/api/inbox?limit=200&offset=200")).toBe(true);
    await change({ drafts: [...posts, draft("new-ready")] }, true);
    await browserExpect(page.getByTestId("kpi-pipeline")).toContainText("206");
  });

  it("shows unavailable data and retry, not false zeros, when the schedule read fails", async () => {
    await mount("overview", { scheduleError: true });
    await browserExpect(page.getByText("Couldn't load dashboard data.")).toBeVisible();
    await browserExpect(page.getByTestId("section-kpi-strip")).toHaveCount(0);
    await browserExpect(page.getByTestId("card-content-funnel")).toHaveCount(0);
    await change({ scheduleError: false });
    await page.getByRole("button", { name: "Try again" }).click();
    await browserExpect(page.getByTestId("kpi-pipeline")).toContainText("1");
    await browserExpect(page.getByTestId("kpi-time-to-publish")).toContainText("—");
  });

  it.each([320, 375, 768, 1024, 1280])("keeps the pipeline actionable without horizontal overflow at %ipx", async width => {
    await mount("overview", { drafts: [] }, width);
    const pipeline = page.getByTestId("card-content-funnel");
    await browserExpect(pipeline.getByRole("link", { name: "Create a post" })).toHaveAttribute("href", "/dashboard/create");
    await browserExpect(pipeline.getByRole("link", { name: "Explore stories" })).toHaveAttribute("href", "/dashboard/discover");
    await browserExpect(pipeline.getByRole("link", { name: "Open calendar" })).toHaveAttribute("href", "/dashboard/calendar");
    await browserExpect(pipeline.getByRole("link", { name: "View published" })).toHaveAttribute("href", "/dashboard/content?view=published");
    await browserExpect(pipeline.getByRole("link", { name: "View all content" })).toHaveAttribute("href", "/dashboard/content?view=all");
    await browserExpect(pipeline.getByText("No posts scheduled. Schedule a reviewed draft when ready.")).toHaveCount(0);
    await browserExpect(pipeline.getByText("No confirmed publications in the last 30 days.")).toHaveCount(0);
    await browserExpect(pipeline.getByTestId("card-attention-required")).toHaveCount(0);
    const stages = await pipeline.locator("li").evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth };
    }));
    const workflowWidth = await pipeline.getByRole("list", { name: "Content workflow" }).evaluate(node => ({ client: node.clientWidth, scroll: node.scrollWidth }));
    expect(workflowWidth.scroll).toBeLessThanOrEqual(workflowWidth.client);
    const textFits = await pipeline.locator("li > p, li > a").evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth));
    expect(textFits).toBe(true);
    if (width < 1024) {
      expect(stages.every(stage => stage.x === stages[0].x)).toBe(true);
      expect(stages[1].y).toBeGreaterThan(stages[0].y);
      const targets = await pipeline.getByRole("link").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
      expect(targets.every(height => height >= (width < 768 ? 44 : 32))).toBe(true);
    } else {
      expect(stages.every(stage => stage.y === stages[0].y)).toBe(true);
      expect(stages[1].x).toBeGreaterThan(stages[0].x);
    }
    await browserExpect(pipeline.getByRole("link", { name: "Review posts" })).toHaveCount(0);
    await pipeline.getByRole("link", { name: "Create a post" }).focus();
    await browserExpect(pipeline.getByRole("link", { name: "Create a post" })).toBeFocused();
    await page.keyboard.press("Enter");
    expect(new URL(page.url()).pathname).toBe("/dashboard/create");
    expect((await calls()).filter((call: { method: string }) => call.method !== "GET")).toEqual([]);
  });

  it("prioritizes ready drafts over a larger Discover count, then discovery or scheduled work", async () => {
    const article = { status: "active", headline: "A useful industry story", summary: "Story summary", articleUrl: "https://news.test/story" };
    await mount("overview", { inbox: Array(20).fill(article) });
    await browserExpect(page.getByTestId("pipeline-stage-ready")).toHaveAttribute("data-next-action", "true");
    await change({ drafts: [] }, true);
    await browserExpect(page.getByTestId("pipeline-stage-discover")).toHaveAttribute("data-next-action", "true");
    await change({ inbox: [], drafts: [draft("queued", "queued")], schedules: [schedule(["queued"], "scheduled", "queued")] }, true);
    await browserExpect(page.getByTestId("pipeline-stage-scheduled")).toHaveAttribute("data-next-action", "true");
    await browserExpect(page.getByTestId("card-content-funnel").getByText("Next step")).toHaveCount(1);
  });

  it("keeps KPI cards and pipeline stages free of supporting descriptions", async () => {
    await mount("overview", { inbox: [{ status: "active", headline: "Industry news", articleUrl: "https://news.test/story" }] });
    const kpis = page.getByTestId("section-kpi-strip");
    await browserExpect(kpis).toBeVisible();
    for (const text of ["Same as last week", "Monday → today · your publishing timezone", "Ready to review or schedule", "Draft created → live · 30d", "Nothing stuck right now"]) {
      await browserExpect(kpis.getByText(text, { exact: true })).toHaveCount(0);
    }
    await browserExpect(kpis.locator("p")).toHaveCount(8);
    const pipeline = page.getByTestId("card-content-funnel");
    for (const text of ["Find your next idea from your curated stories.", "Review your drafts, then copy or schedule a post.", "No posts scheduled. Schedule a reviewed draft when ready.", "No confirmed publications in the last 30 days."]) {
      await browserExpect(pipeline.getByText(text, { exact: true })).toHaveCount(0);
    }
    await browserExpect(pipeline.locator("li > p")).toHaveCount(4);
    await browserExpect(pipeline.getByRole("link", { name: "Review drafts" })).toBeVisible();
  });
});

describe("content library redesign", () => {
  afterEach(async () => {
    expect((await calls()).filter((call: { method: string }) => call.method !== "GET")).toEqual([]);
  });
  const rows = () => page.locator('[data-testid^="content-row-"]');
  const preview = () => page.getByRole("region", { name: "Post preview", exact: true });
  it("toggles Content filters after Published and retains active selections while collapsed", async () => {
    await mount("drafts", { drafts: [draft(), draft("other", "draft", "twitter")] });
    const toggle = page.getByRole("button", { name: "Filter", exact: true });
    const labels = ["Search drafts", "Filter by platform", "Sort posts"];
    await browserExpect(toggle).toHaveAttribute("aria-expanded", "false");
    for (const label of labels) await browserExpect(page.getByLabel(label, { exact: true })).toBeHidden();
    await browserExpect(page.getByTestId("tab-all")).toBeVisible();
    expect(await toggle.evaluate(node => !!(node.compareDocumentPosition(document.querySelector('[data-testid="tab-published"]')!) & Node.DOCUMENT_POSITION_PRECEDING))).toBe(true);
    const publishedBounds = await page.getByTestId("tab-published").boundingBox();
    const filterBounds = await toggle.boundingBox();
    expect(filterBounds!.x).toBeGreaterThanOrEqual(publishedBounds!.x + publishedBounds!.width);
    expect(filterBounds!.y).toBe(publishedBounds!.y);
    await toggle.click();
    for (const label of labels) await browserExpect(page.getByLabel(label, { exact: true })).toBeVisible();
    await page.getByLabel("Filter by platform", { exact: true }).selectOption("twitter");
    await page.getByLabel("Sort posts", { exact: true }).selectOption("oldest");
    await browserExpect(rows()).toHaveCount(1);
    await toggle.click();
    await browserExpect(toggle).toHaveAttribute("aria-expanded", "false");
    await browserExpect(page.getByLabel("Filter by platform", { exact: true })).toBeHidden();
    await browserExpect(rows()).toHaveCount(1);
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await browserExpect(rows()).toHaveCount(2);
    await toggle.focus(); await page.keyboard.press("Enter");
    await browserExpect(page.getByLabel("Sort posts", { exact: true })).toHaveValue("oldest");
    await browserExpect(page.getByLabel("Filter by platform", { exact: true })).toHaveValue("all");
  });
  it.each([375, 1280])("keeps the Twitter/X preview header evenly padded at %ipx", async width => {
    await mount("drafts", { drafts: [draft("twitter-post", "draft", "twitter")] }, width);
    await page.getByTestId("button-preview-twitter-post").click();
    const spacing = await page.getByTestId("card-draft-twitter-post").evaluate(card => {
      const content = card.firstElementChild!;
      const header = content.firstElementChild!;
      const box = card.getBoundingClientRect(), headerBox = header.getBoundingClientRect();
      return { top: headerBox.top - box.top, left: headerBox.left - box.left, right: box.right - headerBox.right };
    });
    const padding = width < 640 ? 16 : 20;
    expect(spacing).toEqual({ top: padding, left: padding, right: padding });
  });
  it("opens a compact list beside one full preview without selecting drafts for bulk publishing", async () => {
    await mount("drafts", { drafts: [draft(), draft("other", "draft", "twitter")] });
    await browserExpect(rows()).toHaveCount(2);
    await browserExpect(page.getByTestId("tab-ready")).toContainText("Drafts");
    await browserExpect(page.locator('[data-testid^="card-draft-"]')).toHaveCount(1);
    await browserExpect(preview()).toContainText(draft().content);
    await browserExpect(page.getByTestId("button-edit-preview-d")).toBeEnabled();
    await browserExpect(page.getByTestId("checkbox-select-d")).not.toBeChecked();
    const listBox = await page.getByRole("region", { name: "Post library" }).boundingBox();
    const previewBox = await preview().boundingBox();
    expect(previewBox!.x).toBeGreaterThan(listBox!.x + listBox!.width);
    await page.getByTestId("button-preview-other").click();
    await browserExpect(preview()).toContainText(draft("other").content);
    await browserExpect(page.getByTestId("card-draft-d")).toHaveCount(0);
    await browserExpect(page.getByTestId("checkbox-select-other")).not.toBeChecked();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
  });
  it("keeps a chosen post selected across sort changes and background refreshes", async () => {
    const first = { ...draft(), createdAt: "2026-08-01T10:00:00Z" };
    const second = { ...draft("other"), createdAt: "2026-09-01T10:00:00Z", updatedAt: "2026-09-18T09:00:00Z" };
    await mount("drafts", { drafts: [first, second] });
    await browserExpect(rows().first()).toHaveAttribute("data-testid", "content-row-other");
    await page.getByTestId("button-preview-d").click();
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Sort posts").selectOption("oldest");
    await browserExpect(rows().first()).toHaveAttribute("data-testid", "content-row-d");
    await page.getByLabel("Sort posts").selectOption("newest");
    await browserExpect(rows().first()).toHaveAttribute("data-testid", "content-row-other");
    await browserExpect(preview()).toContainText(first.content);
    await change({ drafts: [first, { ...second, content: "Changed elsewhere", updatedAt: "2026-09-19T09:00:00Z" }] }, true);
    await browserExpect(page.getByTestId("content-row-other")).toContainText("Changed elsewhere");
    await browserExpect(preview()).toContainText(first.content);
  });
  it("searches and filters every status, including scheduled sibling platforms, and resets filters", async () => {
    await mount("drafts", { drafts: [draft(), draft("planned", "scheduled"), draft("done", "published"), draft("review", "unknown")], schedules: [schedule(["scheduled", "scheduled"], "scheduled", "planned")] });
    await page.getByTestId("tab-all").click();
    await browserExpect(rows()).toHaveCount(4);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Filter by platform").selectOption("twitter");
    await browserExpect(rows()).toHaveCount(1);
    await browserExpect(rows().first()).toContainText("planned");
    await page.getByLabel("Search drafts", { exact: true }).fill("missing words");
    await browserExpect(page.getByText("No matching posts", { exact: true })).toBeVisible();
    await browserExpect(page.locator('[data-testid^="card-draft-"]')).toHaveCount(0);
    await page.keyboard.press("Escape"); // Close the filter panel first, as a person would.
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await browserExpect(rows()).toHaveCount(4);
    await page.getByTestId("tab-attention").click();
    await browserExpect(rows()).toHaveCount(1);
    await browserExpect(preview()).toContainText("review");
  });
  it("separates preview selection from bulk checkboxes, including hidden selected drafts", async () => {
    await mount("drafts", { drafts: [draft(), draft("other", "draft", "twitter")] });
    await page.getByTestId("checkbox-select-d").check();
    await browserExpect(page.getByRole("checkbox", { name: "Select all visible drafts" })).toHaveAttribute("aria-checked", "mixed");
    await page.getByRole("checkbox", { name: "Select all visible drafts" }).check();
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Filter by platform").selectOption("twitter");
    await browserExpect(page.getByText("1 not in this view", { exact: false })).toBeVisible();
    await page.keyboard.press("Escape"); // Close the filter panel first, as a person would.
    await page.getByRole("button", { name: "Schedule 2 selected", exact: true }).click();
    await browserExpect(page.getByRole("dialog")).toContainText(draft().content);
    await browserExpect(page.getByRole("dialog")).toContainText(draft("other").content);
    await browserExpect(page.getByRole("button", { name: "Schedule 2 drafts", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Clear selection", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: "Schedule 2 selected", exact: true })).toHaveCount(0);
  });
  it("opens the exact selected post for editing and scheduling only after an explicit action", async () => {
    await mount("drafts", { drafts: [draft(), draft("other", "draft", "twitter")] });
    await page.getByTestId("button-preview-other").click();
    await page.getByTestId("button-edit-preview-other").click();
    await browserExpect(page.getByLabel("Draft content")).toHaveValue(draft("other").content);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByTestId("button-schedule-other").click();
    await browserExpect(page.getByTestId("schedule-exact-text")).toHaveText(draft("other").content);
    await browserExpect(page.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." })).not.toBeChecked();
  });
  it("shows full text without truncation and resets expanded receipts when switching posts", async () => {
    const longText = "An important detail. ".repeat(40) + "Final review line.";
    await mount("drafts", { drafts: [{ ...draft("long", "published"), content: longText }, draft("other", "published")] });
    await page.getByTestId("tab-published").click();
    await browserExpect(preview().locator("#draft-content-long")).toHaveText(longText);
    expect(await preview().locator("#draft-content-long").evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await page.getByRole("button", { name: "Show delivery history", exact: true }).click();
    await page.getByTestId("button-preview-other").click();
    await browserExpect(page.getByRole("button", { name: "Show delivery history", exact: true })).toBeVisible();
    expect((await calls()).filter((call: { url: string }) => call.url === "/api/drafts/other/publish-logs")).toHaveLength(0);
  });
  it("shows connection blockers only in the selected preview and keeps review scheduling accessible", async () => {
    await mount("drafts", { drafts: [draft(), draft("other")], connections: { linkedin: { connected: false } } });
    await browserExpect(page.getByRole("region", { name: "Post library" })).not.toContainText("Connect or reconnect");
    await browserExpect(preview()).toContainText("Connect or reconnect this account before publishing.");
    await browserExpect(page.getByTestId("button-schedule-d")).toBeDisabled();
    await page.getByRole("button", { name: "Resolve scheduling for LinkedIn draft" }).click();
    await browserExpect(page.getByRole("dialog")).toBeVisible();
  });
  it.each([375, 768, 1024])("uses an accessible list-to-preview flow at %ipx without overflow", async width => {
    await mount("drafts", { drafts: [draft(), draft("other", "draft", "twitter")] }, width);
    await browserExpect(page.getByRole("region", { name: "Post library" })).toBeVisible();
    await browserExpect(preview()).not.toBeVisible();
    await page.getByTestId("button-preview-other").focus(); await page.keyboard.press("Enter");
    await browserExpect(preview()).toBeVisible();
    await browserExpect(preview()).toBeFocused();
    await browserExpect(page.getByRole("region", { name: "Post library" })).not.toBeVisible();
    await browserExpect(preview()).toContainText(draft("other").content);
    await page.getByRole("button", { name: "Back to posts", exact: true }).click();
    await browserExpect(page.getByTestId("button-preview-other")).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
  it("does not replace a missing exact linked preview with the first post", async () => {
    await mount("drafts", {}, 1280, "/dashboard/content?draft=missing");
    await browserExpect(page.getByText("Linked draft not found", { exact: true })).toBeVisible();
    await browserExpect(page.locator('[data-testid^="card-draft-"]')).toHaveCount(0);
    await browserExpect(page.getByTestId("button-preview-d")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("button-preview-d").click();
    await browserExpect(preview()).toContainText(draft().content);
    expect(new URL(page.url()).searchParams.has("draft")).toBe(false);
  });
  it("retains an honest empty state and errors without reporting zero saved posts on a failed read", async () => {
    await mount("drafts", { drafts: [] });
    await browserExpect(page.getByText("No drafts yet", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "Create post", exact: true })).toHaveAttribute("href", "/dashboard/create");
    await change({ draftsError: true }, true);
    await browserExpect(page.getByRole("alert")).toContainText("Content could not be loaded");
    await browserExpect(page.getByTestId("tab-ready")).not.toContainText("0");
  });
  it("uses Calendar's honest delivery labels, including uncertain and simulated outcomes", async () => {
    await mount("drafts", { drafts: [draft("pending", "scheduled"), draft("done", "published"), draft("unknown", "unknown"), draft("demo", "simulated"), draft("legacy", "published")],
      schedules: [schedule(["scheduled"], "scheduled", "pending"), schedule(["published"], "published", "done"), schedule(["unknown"], "unknown", "unknown"), schedule(["simulated"], "simulated", "demo")] });
    await page.getByTestId("tab-all").click();
    await browserExpect(page.getByTestId("content-row-pending")).toContainText("Scheduled");
    await browserExpect(page.getByTestId("content-row-done")).toContainText("Published");
    await browserExpect(page.getByTestId("content-row-unknown")).toContainText("Needs attention");
    await browserExpect(page.getByTestId("content-row-demo")).toContainText("Demo only");
    await browserExpect(page.getByTestId("content-row-legacy")).toContainText("Check delivery");
    await page.getByTestId("button-preview-unknown").click();
    await browserExpect(page.getByTestId("button-edit-preview-unknown")).toBeDisabled();
    await browserExpect(preview()).toContainText("Needs checking");
    await browserExpect(preview()).toContainText("Is this post on LinkedIn?");
  });
});

async function beginSchedule(surface: "modal" | "calendar", overrides: Record<string, unknown> = {}) {
  await mount(surface, overrides);
  if (surface === "calendar") await page.getByRole("button", { name: "Schedule draft", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const date = dialog.getByLabel(surface === "modal" ? "Publication Date" : "Date", { exact: true });
  const time = dialog.getByLabel(surface === "modal" ? "Publication Time (Asia/Kolkata)" : "Time (Asia/Kolkata)", { exact: true });
  const confirmation = dialog.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." });
  const submit = dialog.getByRole("button", { name: surface === "modal" ? "Schedule Article" : /^Schedule \d* platforms?$/, exact: true });
  const hasExistingSchedule = surface === "modal" && Array.isArray(overrides.schedules) && overrides.schedules.length > 0;
  await browserExpect(time).toHaveValue(hasExistingSchedule ? "14:30" : "18:45");
  await date.fill("2026-09-20");
  return { dialog, date, time, confirmation, submit };
}

describe("calendar planner redesign", () => {
  afterEach(async () => {
    expect((await calls()).filter((call: { method: string }) => call.method !== "GET")).toEqual([]);
  });
  const day = (key: string) => page.locator(`[data-select-day="${key}"]`);
  it("toggles all calendar filters before Month without resetting active selections", async () => {
    await mount("calendar", { schedules: [schedule(["scheduled"])] });
    const toggle = page.getByRole("button", { name: "Filter", exact: true });
    await browserExpect(toggle).toHaveAttribute("aria-expanded", "false");
    const labels = ["Search posts", "Platform", "Status", "Display & scheduling timezone"];
    for (const label of labels) await browserExpect(page.getByLabel(label, { exact: true })).toBeHidden();
    expect(await toggle.evaluate(node => !!(node.compareDocumentPosition(document.querySelector('[aria-label="Calendar view"]')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await toggle.click();
    await browserExpect(toggle).toHaveAttribute("aria-expanded", "true");
    for (const label of labels) await browserExpect(page.getByLabel(label, { exact: true })).toBeVisible();
    await page.getByLabel("Search posts", { exact: true }).fill("no-match");
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 0 posts$/);
    await toggle.click();
    await browserExpect(page.getByLabel("Search posts", { exact: true })).toBeHidden();
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 0 posts$/);
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 1 post$/);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await browserExpect(page.getByLabel("Search posts", { exact: true })).toHaveValue("");
  });
  it("opens a real seven-column month with selected-day details and a draft queue", async () => {
    await mount("calendar");
    await browserExpect(page.getByRole("button", { name: "Month", exact: true })).toHaveAttribute("aria-pressed", "true");
    await browserExpect(page.getByTestId("calendar-period")).toHaveText("September 2026");
    await browserExpect(page.locator("[data-calendar-day]")).toHaveCount(35);
    const bounds = await page.locator("[data-calendar-day]").evaluateAll(elements => elements.slice(0, 8).map(element => {
      const { x, y } = element.getBoundingClientRect(); return { x, y };
    }));
    expect(new Set(bounds.slice(0, 7).map(box => box.y)).size).toBe(1);
    expect(bounds[7].y).toBeGreaterThan(bounds[0].y);
    await browserExpect(day("2026-09-17")).toHaveAttribute("aria-current", "date");
    await browserExpect(day("2026-09-17")).toHaveAttribute("aria-pressed", "true");
    await browserExpect(page.getByRole("region", { name: "Draft queue", exact: true })).toContainText(draft().content);
  });
  it("changes month, week and agenda periods and returns to today", async () => {
    await mount("calendar");
    await page.getByRole("button", { name: "Next period" }).click();
    await browserExpect(page.getByTestId("calendar-period")).toHaveText("October 2026");
    await page.getByRole("button", { name: "Previous period" }).click();
    await browserExpect(page.getByTestId("calendar-period")).toHaveText("September 2026");
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await browserExpect(page.locator("[data-calendar-day]")).toHaveCount(7);
    await browserExpect(day("2026-09-13")).toBeVisible();
    await page.getByRole("button", { name: "Next period" }).click();
    await browserExpect(day("2026-09-20")).toBeVisible();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await browserExpect(day("2026-09-17")).toHaveAttribute("aria-pressed", "true");
  });
  it("shows full selected-day details and opens scheduling on that exact date", async () => {
    await mount("calendar", { schedules: [schedule(["scheduled"], "scheduled", "planned")] });
    await day("2026-09-20").click();
    await browserExpect(page.getByRole("region", { name: "Selected day", exact: true })).toContainText("Review this planned post");
    await page.getByRole("button", { name: "Next day", exact: true }).click();
    await browserExpect(day("2026-09-21")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Previous day", exact: true }).click();
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Schedule draft on 2026-09-20", exact: true }).click();
    await browserExpect(page.getByRole("dialog").getByLabel("Date", { exact: true })).toHaveValue("2026-09-20");
    await browserExpect(page.getByRole("dialog").getByRole("button", { name: "Schedule 1 platform", exact: true })).toBeDisabled();
  });
  it("plans the explicitly chosen queue draft, not the first draft", async () => {
    await mount("calendar", { drafts: [draft(), draft("second", "draft", "twitter")] });
    await day("2026-09-22").click();
    await page.getByTestId("queue-draft-second").getByRole("button", { name: /^Plan Twitter/ }).click();
    const dialog = page.getByRole("dialog");
    await browserExpect(dialog.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue("second");
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(draft("second").content);
    await browserExpect(dialog.getByLabel("Date", { exact: true })).toHaveValue("2026-09-22");
    await browserExpect(dialog.getByRole("checkbox", { name: "Twitter/X", exact: true })).toBeChecked();
    await browserExpect(dialog.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." })).not.toBeChecked();
  });
  it("keeps scheduled or uncertain drafts out of the planning queue even when draft flags are stale", async () => {
    await mount("calendar", { drafts: [draft(), draft("blocked")], schedules: [schedule(["unknown"], "unknown", "blocked")] });
    await browserExpect(page.getByTestId("queue-draft-d")).toBeVisible();
    await browserExpect(page.getByTestId("queue-draft-blocked")).toHaveCount(0);
  });
  it("filters both calendar posts and draft queue by platform and text, then resets all filters", async () => {
    const xSchedule = schedule(["scheduled"], "scheduled", "x");
    xSchedule.targets[0].platform = "twitter";
    await mount("calendar", { drafts: [draft(), draft("x-draft", "draft", "twitter")], schedules: [schedule(["scheduled"]), xSchedule] });
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Platform", { exact: true }).selectOption("twitter");
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 1 post$/);
    await browserExpect(page.getByTestId("queue-draft-x-draft")).toBeVisible();
    await browserExpect(page.getByTestId("queue-draft-d")).toHaveCount(0);
    await page.getByLabel("Search posts", { exact: true }).fill("not-a-matching-post");
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 0 posts$/);
    await browserExpect(page.getByRole("region", { name: "Draft queue", exact: true })).toContainText("No matching drafts");
    // The filter panel is a popover over the toolbar; close it as a person would to reach "Clear filters".
    await page.keyboard.press("Escape");
    await browserExpect(page.getByRole("dialog", { name: "Filter calendar posts" })).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 2 posts$/);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await browserExpect(page.getByLabel("Search posts", { exact: true })).toHaveValue("");
    await browserExpect(page.getByLabel("Platform", { exact: true })).toHaveValue("all");
  });
  it.each([
    ["published", "published", "Published"],
    ["unknown", "attention", "Needs attention"],
    ["simulated", "simulated", "Demo only"],
    ["cancelled", "cancelled", "Cancelled"],
  ])("filters %s outcomes without treating them as verified publication", async (status, filter, label) => {
    await mount("calendar", { schedules: [schedule([status], status)] });
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Status", { exact: true }).selectOption(filter);
    await page.getByRole("button", { name: "Agenda", exact: true }).click();
    await browserExpect(page.getByLabel("Monthly agenda")).toContainText(label);
    await browserExpect(page.getByLabel("Monthly agenda").locator("article")).toHaveCount(1);
    if (status !== "published") await browserExpect(page.getByLabel("Monthly agenda").getByText("Published", { exact: true })).toHaveCount(0);
  });
  it("moves posts between calendar dates when the display timezone changes", async () => {
    await mount("calendar", { schedules: [{ ...schedule(["scheduled"]), scheduledPublishAt: "2026-09-20T00:15:00Z" }] });
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 1 post$/);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Display & scheduling timezone").selectOption("America/Los_Angeles");
    await browserExpect(day("2026-09-19")).toHaveAttribute("aria-label", /, 1 post$/);
    await browserExpect(day("2026-09-20")).toHaveAttribute("aria-label", /, 0 posts$/);
    await day("2026-09-19").click();
    await browserExpect(page.getByRole("region", { name: "Selected day", exact: true })).toContainText("Times in America/Los_Angeles");
  });
  it("paginates the agenda by month instead of showing unrelated dates", async () => {
    await mount("calendar", { schedules: [schedule(["scheduled"]), { ...schedule(["scheduled"], "scheduled", "october"), scheduledPublishAt: "2026-10-03T09:00:00Z" }] });
    await page.getByRole("button", { name: "Agenda", exact: true }).click();
    await browserExpect(page.getByLabel("Monthly agenda")).toContainText("Review this d post");
    await browserExpect(page.getByLabel("Monthly agenda")).not.toContainText("Review this october post");
    await page.getByRole("button", { name: "Next period" }).click();
    await browserExpect(page.getByLabel("Monthly agenda")).toContainText("Review this october post");
    await browserExpect(page.getByLabel("Monthly agenda")).not.toContainText("Review this d post");
  });
  it("supports keyboard date navigation across month boundaries without opening scheduling", async () => {
    await mount("calendar"); await day("2026-09-30").focus(); await page.keyboard.press("ArrowRight");
    await browserExpect(page.getByTestId("calendar-period")).toHaveText("October 2026");
    await browserExpect(day("2026-10-01")).toBeFocused();
    await page.keyboard.press("ArrowDown"); await browserExpect(day("2026-10-08")).toBeFocused();
    await page.keyboard.press("Home"); await browserExpect(day("2026-10-04")).toBeFocused();
    await page.keyboard.press("Home");
    await day("2026-10-06").click(); await browserExpect(day("2026-10-06")).toBeFocused();
    await page.keyboard.press("PageUp"); await browserExpect(day("2026-09-01")).toBeFocused();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
  });
  it("navigates to the correct month for a linked schedule outside the current month", async () => {
    const existing = { ...schedule(["unknown"], "unknown", "linked"), scheduledPublishAt: "2026-12-03T09:00:00Z" };
    await mount("calendar", { drafts: [draft("linked", "unknown")], schedules: [existing] }, 1280, "/dashboard/calendar?draft=linked");
    await browserExpect(page.getByTestId("calendar-period")).toHaveText("December 2026");
    await browserExpect(page.locator('article[data-linked-draft="true"]')).toContainText("Linked draft schedule");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
  });
  it("shows a data failure rather than an empty calendar on a failed read", async () => {
    await mount("calendar", { scheduleError: true });
    await browserExpect(page.getByText("Could not load publishing data. Scheduling is disabled until status is verified.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("group", { name: "Month calendar", exact: true })).toHaveCount(0);
    await change({ scheduleError: false });
    await page.getByRole("button", { name: "Refresh status", exact: true }).click();
    await browserExpect(page.getByRole("group", { name: "Month calendar", exact: true })).toBeVisible();
  });
  it("brings selected-day details into view on a narrow screen without horizontal overflow", async () => {
    await mount("calendar", { schedules: [schedule(["scheduled"])] }, 390);
    await day("2026-09-20").click();
    const region = page.getByRole("region", { name: "Selected day", exact: true });
    await browserExpect(region).toContainText("Review this d post");
    await browserExpect.poll(async () => (await region.boundingBox())!.y).toBeLessThan(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await browserExpect(region.getByRole("button", { name: /^Reschedule/ })).toBeVisible();
  });
  it("fills empty days with plan suggestions that open the plan, without counting them as posts", async () => {
    const slot = (at: string, title: string, id: string) => ({ kind: "suggestion", key: `slot:${at}`, date: at.slice(0, 10), time: "09:00", at,
      idea: { id: id.repeat(16), title, angle: `Why ${title} matters`, pillar: null, kind: "pillar", why: "", score: 1, state: null } });
    await mount("calendar", { features: { linkedinInbox: true }, plan: { timezone: "America/Los_Angeles", from: "2026-09-17", to: "2026-10-17", days: 30, postsPerWeek: 2, hasStrategy: true, states: {}, entries: [
      slot("2026-09-16T16:00:00.000Z", "Yesterday's idea", "a"),
      slot("2026-09-22T16:00:00.000Z", "Lessons from a launch", "b"),
      { kind: "open", key: "slot:2026-09-24T16:00:00.000Z", date: "2026-09-24", time: "09:00", at: "2026-09-24T16:00:00.000Z" },
    ] } });
    const name = "Suggested: Lessons from a launch";
    await browserExpect(page.getByRole("link", { name, exact: true })).toHaveCount(1);
    await browserExpect(page.getByTestId("calendar-count")).toHaveText("0 posts this month · 1 suggestion from your plan");
    await browserExpect(page.getByText("Yesterday's idea")).toHaveCount(0);
    await browserExpect(day("2026-09-22")).toHaveAttribute("aria-label", "Tuesday, September 22, 2026, 0 posts, 1 suggestion");
    await day("2026-09-22").click();
    await page.keyboard.press("Tab");
    await browserExpect(page.locator('[data-calendar-day="2026-09-22"]').getByRole("link", { name, exact: true })).toBeFocused();
    const region = page.getByRole("region", { name: "Selected day", exact: true });
    await browserExpect(region.getByRole("link", { name, exact: true })).toContainText("Draft it from your plan");
    await browserExpect(region).not.toContainText("Nothing planned yet");
    await region.getByRole("link", { name, exact: true }).click();
    await browserExpect.poll(() => page.evaluate(() => location.pathname + location.search)).toBe(`/dashboard?folder=ideas&view=plan&entry=${encodeURIComponent("slot:2026-09-22T16:00:00.000Z")}`);
    expect((await calls()).filter((call: { url: string }) => call.url.startsWith("/api/plan?"))).toHaveLength(1);
  });
});

describe("UX-07 and UX-08 counts and scheduling intent (isolated browser)", () => {
  it.each(["modal", "calendar"] as const)("rejects silent writer B after %s confirmation of A, despite B being approved", async surface => {
    const { dialog, confirmation, submit } = await beginSchedule(surface);
    await confirmation.check();
    const newer = { ...draft(), content: "B was saved and approved in another tab", updatedAt: "2026-09-17T09:30:00.000Z", publishApprovedAt: "2026-09-17T09:31:00.000Z" };
    await change({ drafts: [newer] }); // No refetch before admission.
    await submit.click();
    await browserExpect(dialog).toBeVisible();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__toasts.some((toast: any) => /confirm again/.test(toast.description)))).toBe(true);
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(newer.content);
    await browserExpect(confirmation).not.toBeChecked(); await browserExpect(submit).toBeDisabled();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes).toHaveLength(1); expect(writes[0].body.consent).toEqual(consentForFixture());
    expect(await page.evaluate(() => (window as any).__state.schedules)).toEqual([]);
    await page.clock.runFor(1000);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toHaveLength(1);
  });

  it("rejects a changed reschedule target generation and requires another confirmation", async () => {
    const original = schedule(["scheduled"]);
    const { dialog, confirmation, submit } = await beginSchedule("modal", { drafts: [draft("d", "scheduled")], schedules: [original] });
    await confirmation.check();
    const replacement = { ...original, targets: [{ ...original.targets[0], id: "new-generation", platform: "twitter" }] };
    await change({ schedules: [replacement] });
    await submit.click();
    await browserExpect(dialog).toContainText("Destinations: Twitter/X");
    await browserExpect(confirmation).not.toBeChecked(); await browserExpect(submit).toBeDisabled();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes).toHaveLength(1); expect(writes[0].body.consent.expectedSchedule.targets[0].id).toBe("t0");
    expect(await page.evaluate(() => (window as any).__state.schedules[0].targets[0].id)).toBe("new-generation");
  });

  it("confirms only retained reschedule destinations while binding consent to cancelled targets too", async () => {
    const original = schedule(["scheduled", "cancelled"]);
    const { dialog, confirmation, submit } = await beginSchedule("modal", {
      drafts: [draft("d", "scheduled")], schedules: [original], rules: [{ platform: "twitter", enabled: false }],
    });
    await browserExpect(dialog).toContainText("Destinations: LinkedIn");
    await browserExpect(dialog).not.toContainText("Twitter/X:");
    await confirmation.check(); await browserExpect(submit).toBeEnabled();
    await submit.click();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: "PUT", body: { consent: consentForFixture(draft("d", "scheduled"), original) } });
    expect(writes[0].body.consent.expectedSchedule.targets).toHaveLength(2);
  });

  it("retains only failed bulk selections and their reconfirm errors without adopting/resubmitting B", async () => {
    await mount("drafts", { drafts: [draft(), draft("other", "draft", "twitter")] });
    await page.getByTestId("checkbox-select-d").click(); await page.getByTestId("checkbox-select-other").click();
    await page.getByRole("button", { name: "Schedule 2 selected" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Date", { exact: true }).fill("2026-09-20");
    await dialog.getByRole("checkbox", { name: "I confirm these texts, destinations and timezone." }).check();
    await change({ drafts: [draft(), { ...draft("other", "draft", "twitter"), content: "B", updatedAt: "2026-09-17T09:30:00.000Z", publishApprovedAt: "2026-09-17T09:31:00.000Z" }] });
    await dialog.getByRole("button", { name: "Schedule 2 drafts", exact: true }).click();
    await browserExpect(dialog).toContainText("Selected drafts need another review");
    await browserExpect(dialog.getByRole("button", { name: "Schedule 1 drafts", exact: true })).toBeDisabled();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes).toHaveLength(1); expect(writes[0].body.consents).toEqual({ d: consentForFixture(), other: consentForFixture(draft("other", "draft", "twitter")) });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await browserExpect(page.getByTestId("checkbox-select-d")).not.toBeChecked(); await browserExpect(page.getByTestId("checkbox-select-other")).toBeChecked();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toHaveLength(1);
  });

  it("returns explicit publish-now reconfirmation for silent B without a delivery attempt or automatic retry", async () => {
    await mount(); await openPublish();
    await change({ drafts: [{ ...draft(), content: "B", updatedAt: "2026-09-17T09:30:00.000Z", publishApprovedAt: "2026-09-17T09:31:00.000Z" }] });
    await page.getByTestId("button-publish-now").click();
    await browserExpect(page.getByRole("dialog")).toContainText("Confirm the latest draft again");
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled(); await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes).toHaveLength(1); expect(writes[0].body).toEqual({ consent: consentForFixture() });
    expect(await page.evaluate(() => (window as any).__state.schedules)).toEqual([]);
  });

  it("uses the shared weighted count in Content, while exposing the independent raw cap", async () => {
    await mount("drafts", { drafts: [draft("d", "draft", "twitter")] });
    await page.getByTestId("button-menu-d").click(); await page.getByTestId("button-edit-d").click();
    const input = page.getByLabel("Draft content");
    const save = page.getByTestId("button-save-edit");
    const text = `${"x".repeat(256)} https://a.test/${"y".repeat(800)}`;
    await input.fill(text);
    // One counter, in the platform's terms (user testing: a second "raw characters (UTF-16)" counter).
    await browserExpect(page.getByRole("dialog")).toContainText("280 / 280 (X links count as 23)");
    await browserExpect(page.getByRole("dialog")).not.toContainText("raw characters");
    await browserExpect(save).toBeEnabled();
    await input.fill(`${text}!`); await browserExpect(save).toBeDisabled();
    await input.fill("😀".repeat(140)); await browserExpect(save).toBeEnabled();
    await input.fill("😀".repeat(140) + "!"); await browserExpect(save).toBeDisabled();
    await input.fill(" \n\t"); await browserExpect(save).toBeDisabled();
    await input.fill("https://a.test/" + "x".repeat(5000 - "https://a.test/".length)); await browserExpect(save).toBeEnabled();
    await input.fill("https://a.test/" + "x".repeat(5001 - "https://a.test/".length));
    await browserExpect(input).toHaveAttribute("aria-invalid", "true");
    await browserExpect(page.getByRole("alert")).toContainText("too long to save: 5,001 of 5,000 characters");
    await browserExpect(save).toBeDisabled();
    await input.fill(text); await save.click();
    expect((await calls()).filter((call: any) => call.method === "PATCH").map((call: any) => call.body)).toEqual([{ content: text, expectedContent: draft().content, expectedUpdatedAt: draft().updatedAt }]);
  });

  it.each(["modal", "calendar"] as const)("shows consistent counts, exact text and explicit consent in %s", async surface => {
    const text = `${"x".repeat(256)} https://a.test/${"y".repeat(800)}`;
    const current = { ...draft("d", "draft", "twitter"), content: text };
    const { dialog, confirmation, submit } = await beginSchedule(surface, { drafts: [current], profile: { ...fixture().profile, defaultPlatform: "linkedin" } });
    await browserExpect(dialog.getByRole("checkbox", { name: "Twitter/X", exact: true })).toBeChecked();
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).not.toBeChecked();
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(text);
    await browserExpect(dialog).toContainText("Twitter/X: 280 / 280 characters (X links count as 23)");
    await browserExpect(dialog).not.toContainText("raw characters");
    await browserExpect(submit).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await confirmation.check(); await browserExpect(submit).toBeEnabled();
    await submit.click();
    expect((await calls()).filter((call: any) => call.method !== "GET").map((call: any) => call.body)).toEqual([{ publishAt: "2026-09-20T13:15:00.000Z", platforms: ["twitter"], consent: consentForFixture(current) }]);
  });

  it.each(["modal", "calendar"] as const)("approves the exact revision together with scheduling in %s: one confirmation, no separate approval", async surface => {
    // User testing: three approval steps, one of them circular. The confirmation that shows the
    // exact text, destinations and time is now the review.
    const original = draft();
    const { dialog, date, time, confirmation, submit } = await beginSchedule(surface, { profile: { ...fixture().profile, requirePublishReview: true } });
    await time.fill("20:10");
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).toBeChecked();
    expect(await dialog.getByRole("button", { name: "I reviewed this exact draft — approve publishing" }).count()).toBe(0);
    await browserExpect(dialog).not.toContainText("approve this exact draft in Publishing options first");
    await browserExpect(dialog).toContainText("Confirming also records your review of this exact text");
    await browserExpect(date).toHaveValue("2026-09-20"); await browserExpect(time).toHaveValue("20:10");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await confirmation.check(); await submit.dblclick();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ url: "/api/drafts/d/approve-publishing", body: { content: original.content, updatedAt: original.updatedAt } });
    expect(writes[1]).toMatchObject({ url: "/api/drafts/d/schedule", body: { platforms: ["linkedin"], publishAt: "2026-09-20T14:40:00.000Z" } });
  });

  it.each(["modal", "calendar"] as const)("keeps %s context through connection/preference repair and never substitutes the default", async surface => {
    const { dialog, date, time, confirmation, submit } = await beginSchedule(surface, { connections: { linkedin: { connected: false, assessment: { canPublish: false, status: "expired", reason: "Reconnect LinkedIn" } } } });
    await time.fill("20:10");
    await browserExpect(dialog).toContainText("Draft destination LinkedIn is unavailable: Reconnect LinkedIn");
    await browserExpect(dialog.getByRole("checkbox", { name: "Twitter/X", exact: true })).not.toBeChecked();
    const fix = dialog.getByRole("link", { name: "Connect or reconnect LinkedIn (new tab)" });
    await browserExpect(fix).toHaveAttribute("target", "_blank");
    await browserExpect(fix).toHaveAttribute("href", "/dashboard/settings?tab=integrations");
    // Explicit alternative, not a fallback chosen by hydration or reconnection.
    await dialog.getByRole("checkbox", { name: "Twitter/X", exact: true }).check();
    await change({ connections: {}, profile: { ...fixture().profile, timezone: "UTC", preferredPublishTime: "06:00", defaultPlatform: "bluesky" } });
    await dialog.getByRole("button", { name: "Refresh scheduling readiness" }).click();
    await browserExpect(dialog.getByRole("button", { name: "Refresh scheduling readiness" })).toBeEnabled();
    await browserExpect(date).toHaveValue("2026-09-20"); await browserExpect(time).toHaveValue("20:10");
    await browserExpect(dialog.getByRole("checkbox", { name: "Twitter/X", exact: true })).toBeChecked();
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).not.toBeChecked();
    await browserExpect(dialog).toContainText("One saved draft, identical text on every selected destination");
    await browserExpect(dialog).toContainText("2026-09-20 at 20:10 (Asia/Kolkata)");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await confirmation.check(); await browserExpect(submit).toBeEnabled();
  });

  it("refuses a stale revision at confirmation, schedules nothing, and keeps the modal context", async () => {
    const { dialog, date, time, confirmation, submit } = await beginSchedule("modal", { profile: { ...fixture().profile, requirePublishReview: true } });
    await time.fill("20:10");
    const newer = { ...draft(), content: "A newer saved revision", updatedAt: "2026-09-17T10:00:00.000Z" };
    await change({ drafts: [newer] }); // The open modal is still displaying the previous snapshot.
    await confirmation.check(); await submit.click();
    // The review of the old text is refused: nothing is scheduled.
    await browserExpect.poll(async () => (await calls()).filter((call: any) => call.method !== "GET").length).toBe(1);
    expect((await calls()).filter((call: any) => call.method !== "GET")[0].url).toBe("/api/drafts/d/approve-publishing");
    await dialog.getByRole("button", { name: "Refresh scheduling readiness" }).click();
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(newer.content);
    await browserExpect(date).toHaveValue("2026-09-20"); await browserExpect(time).toHaveValue("20:10");
    await browserExpect(confirmation).not.toBeChecked(); // The new text needs its own confirmation.
    await confirmation.check(); await submit.click();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes.slice(1).map((call: any) => call.url)).toEqual(["/api/drafts/d/approve-publishing", "/api/drafts/d/schedule"]);
    expect(writes[1].body).toEqual({ content: newer.content, updatedAt: newer.updatedAt });
  });

  it("can refresh a failed readiness check without leaving the scheduling context", async () => {
    const { dialog, date, time, confirmation, submit } = await beginSchedule("modal", { scheduleError: true });
    await browserExpect(dialog).toContainText("Schedule status must be checked");
    await time.fill("20:10");
    await browserExpect(submit).toBeDisabled();
    await change({ scheduleError: false });
    await dialog.getByRole("button", { name: "Refresh scheduling readiness" }).click();
    await browserExpect(dialog.getByRole("button", { name: "Refresh scheduling readiness" })).toBeEnabled();
    await browserExpect(date).toHaveValue("2026-09-20"); await browserExpect(time).toHaveValue("20:10");
    await confirmation.check(); await browserExpect(submit).toBeEnabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["modal", "calendar"] as const)("invalidates %s consent when destinations, time or the saved revision changes", async surface => {
    const { dialog, time, confirmation, submit } = await beginSchedule(surface);
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).toBeChecked();
    await confirmation.check();
    await dialog.getByRole("checkbox", { name: "Twitter/X", exact: true }).check();
    await browserExpect(confirmation).not.toBeChecked(); await browserExpect(submit).toBeDisabled();
    await confirmation.check(); await time.fill("19:00");
    await browserExpect(confirmation).not.toBeChecked();
    await confirmation.check();
    await change({ drafts: [{ ...draft(), content: "Changed externally", updatedAt: "2026-09-17T10:00:00.000Z" }] }, true);
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText("Changed externally");
    await browserExpect(confirmation).not.toBeChecked(); await browserExpect(submit).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("cross-posts one selected text, while tailored drafts require their own explicit selection", async () => {
    const linkedin = { ...draft(), content: "Tailored LinkedIn text" };
    const twitter = { ...draft("x-version", "draft", "twitter"), content: "Separate tailored X text" };
    const { dialog, date, time, confirmation, submit } = await beginSchedule("calendar", { drafts: [linkedin, twitter] });
    await dialog.getByRole("checkbox", { name: "Twitter/X", exact: true }).check();
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(linkedin.content);
    await browserExpect(dialog).toContainText("This does not schedule other tailored drafts");
    await confirmation.check();
    await dialog.getByRole("combobox", { name: "Draft", exact: true }).selectOption(twitter.id);
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(twitter.content);
    await browserExpect(dialog.getByRole("checkbox", { name: "Twitter/X", exact: true })).toBeChecked();
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).not.toBeChecked();
    await browserExpect(confirmation).not.toBeChecked();
    await browserExpect(date).toHaveValue("2026-09-20"); await browserExpect(time).toHaveValue("18:45");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await confirmation.check(); await submit.click();
    expect((await calls()).filter((call: any) => call.method !== "GET").map((call: any) => ({ url: call.url, body: call.body }))).toEqual([{ url: "/api/drafts/x-version/schedule", body: { platforms: ["twitter"], publishAt: "2026-09-20T13:15:00.000Z", consent: consentForFixture(twitter) } }]);
  });

  it("never greys out Schedule just because review is on, and never unlocks an uncertain draft", async () => {
    // User testing: Schedule was disabled with no tooltip until a separate approval elsewhere.
    await mount("drafts", { profile: { ...fixture().profile, requirePublishReview: true } });
    await browserExpect(page.getByTestId("button-schedule-d")).toBeEnabled();
    await browserExpect(page.getByRole("button", { name: "Resolve scheduling for LinkedIn draft" })).toHaveCount(0);
    await change({ schedules: [schedule(["unknown"], "unknown")] }, true);
    await browserExpect(page.getByRole("button", { name: "Resolve scheduling for LinkedIn draft" })).toHaveCount(0);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["unknown", "publishing", "published", "accepted_unverified"])("keeps %s targets non-replaceable even with confirmation", async state => {
    const { dialog, confirmation, submit } = await beginSchedule("modal", { drafts: [draft("d", "scheduled")], schedules: [schedule([state], "scheduled")] });
    await browserExpect(dialog).toContainText("Use target recovery for this schedule");
    await confirmation.check(); await browserExpect(submit).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("keeps stale draft flags from creating a second Calendar schedule", async () => {
    const { confirmation, submit, dialog } = await beginSchedule("calendar", { schedules: [schedule(["unknown"], "unknown")] });
    await browserExpect(dialog).toContainText("already has a schedule");
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).toBeChecked();
    await confirmation.check(); await browserExpect(submit).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("turns a Calendar drop into an explicit time/target confirmation, not an immediate PUT", async () => {
    await mount("calendar", { drafts: [draft("d", "scheduled")], schedules: [schedule(["scheduled"])] });
    await page.locator('article[draggable="true"]').dragTo(page.locator('[data-calendar-day="2026-09-21"]'));
    const dialog = page.getByRole("dialog");
    await browserExpect(dialog.getByLabel("Publication Date")).toHaveValue("2026-09-21");
    await browserExpect(dialog.getByLabel("Publication Time (Asia/Kolkata)")).toHaveValue("14:30");
    await browserExpect(dialog).toContainText("Destinations: LinkedIn");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await dialog.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." }).check();
    await dialog.getByRole("button", { name: "Schedule Article", exact: true }).click();
    expect((await calls()).filter((call: any) => call.method !== "GET").map((call: any) => ({ method: call.method, body: call.body }))).toEqual([{ method: "PUT", body: { publishAt: "2026-09-21T09:00:00.000Z", consent: consentForFixture(draft("d", "scheduled"), schedule(["scheduled"])) } }]);
  });
});

describe("Content and Calendar page-adoption layout (authored, isolated browser)", () => {
  it.each((["drafts", "calendar"] as const).flatMap(surface => [320, 375, 768, 1024, 1440, 1920].map(width => ({ surface, width }))))("aligns $surface containers and wrapping filter targets at $width px", async ({ surface, width }) => {
    await mount(surface, {}, width);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    // Simulate the space taken by the unowned desktop sidebar, not its internals.
    if (width >= 768) await page.locator("#root").evaluate(element => {
      element.style.marginLeft = "256px"; element.style.width = "calc(100% - 256px)";
    });
    await page.getByRole("heading", { level: 1 }).waitFor();
    const result = await page.evaluate(() => {
      const boxes = ["[data-page-header]", "[data-page-body]"].map(selector => {
        const outer = document.querySelector<HTMLElement>(selector)!;
        const inner = outer.querySelector<HTMLElement>("[data-page-container]")!;
        const outerBounds = outer.getBoundingClientRect(), bounds = inner.getBoundingClientRect();
        return { x: bounds.x, right: bounds.right, width: bounds.width, outerX: outerBounds.x, outerRight: outerBounds.right,
          max: getComputedStyle(inner).maxWidth, preset: inner.dataset.pageWidth,
          gutter: getComputedStyle(outer).paddingLeft, rightGutter: getComputedStyle(outer).paddingRight };
      });
      const clipped = [...document.querySelectorAll<HTMLElement>("[data-page-container], [data-page-toolbar], [data-page-filters], [data-page-actions]")]
        .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.outerHTML.slice(0, 150));
      return { boxes, clipped, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    expect(result.boxes[0]).toEqual(result.boxes[1]);
    const gutter = width < 640 ? 16 : 24;
    expect(result.boxes[0]).toMatchObject({ max: "1280px", preset: "workbench", gutter: `${gutter}px`, rightGutter: `${gutter}px` });
    const leftSpace = result.boxes[0].x - result.boxes[0].outerX;
    const rightSpace = result.boxes[0].outerRight - result.boxes[0].right;
    expect(leftSpace).toBeGreaterThanOrEqual(gutter);
    expect(leftSpace).toBe(rightSpace);
    expect(result.clipped).toEqual([]);
    expect(result.overflow).toBe(false);
    await browserExpect(page.getByRole("main")).toHaveCount(1);
    await browserExpect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const toolbar = page.locator("[data-page-toolbar]");
    expect(await toolbar.evaluate(element => Boolean(element.closest("[data-page-body]")) && getComputedStyle(element).position === "static")).toBe(true);
    const targets = await toolbar.locator('button:not([role="checkbox"]), input:not([type="checkbox"]), select, a').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every(height => height >= (width < 768 ? 44 : 32))).toBe(true);
    const fields = await toolbar.locator('input:not([type="checkbox"]), select, [role="combobox"]').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
    expect(fields.every(height => height >= 44)).toBe(true);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["drafts", "calendar"])("scrolls the %s toolbar with its content, not with page identity", async surface => {
    await mount(surface, { drafts: Array.from({ length: 16 }, (_, index) => draft(`draft-${index}`)) }, 375);
    if (surface === "drafts") await page.getByTestId("content-row-draft-0").waitFor();
    else await page.locator("[data-calendar-day]").first().waitFor();
    const positions = await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>("[data-page-body]")!;
      const toolbar = document.querySelector("[data-page-toolbar]")!;
      const header = document.querySelector("[data-page-header]")!;
      const before = { toolbar: toolbar.getBoundingClientRect().y, header: header.getBoundingClientRect().y };
      body.scrollTop = 160;
      return { before, after: { toolbar: toolbar.getBoundingClientRect().y, header: header.getBoundingClientRect().y }, scroll: body.scrollTop };
    });
    expect(positions.scroll).toBe(160);
    expect(positions.after.header).toBe(positions.before.header);
    expect(positions.after.toolbar).toBe(positions.before.toolbar - 160);
  });
});

describe("page adoption: exact draft handoffs and revision safety (authored, isolated browser)", () => {
  it.each(["drafts", "calendar"])("independently resolves an older %s draft outside the 500-row listing", async surface => {
    const older = { ...draft("older/é + ?", "draft", "twitter"), content: "Older exact saved text", updatedAt: "2025-01-01T00:00:00.000Z" };
    await mount(surface, { drafts: Array.from({ length: 500 }, (_, index) => draft(`new-${index}`)), detailDrafts: [older] }, 1280, `/dashboard/${surface === "drafts" ? "content" : "calendar"}?draft=${encodeURIComponent(older.id)}`);
    if (surface === "drafts") {
      await browserExpect(page.locator('[data-linked-draft="true"]')).toContainText(older.content);
      await browserExpect(page.getByTestId(`checkbox-select-${older.id}`)).not.toBeChecked();
      await page.getByTestId(`button-schedule-${older.id}`).click();
      await browserExpect(page.getByTestId("schedule-exact-text")).toHaveText(older.content);
    } else {
      await browserExpect(page.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue(older.id);
      await browserExpect(page.getByTestId("schedule-exact-text")).toHaveText(older.content);
    }
    expect((await calls()).some((call: any) => call.url === `/api/drafts/${encodeURIComponent(older.id)}/details`)).toBe(true);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  }, 15000);
  it.each(["drafts", "calendar"])("retains receipt-projected legacy delivery on the older %s detail", async surface => {
    const older = draft("older", "legacy_unverified");
    await mount(surface, { detailDrafts: [older] }, 1280, `/dashboard/${surface === "drafts" ? "content" : "calendar"}?draft=older`);
    if (surface === "drafts") {
      await browserExpect(page.getByTestId("tab-attention")).toHaveAttribute("aria-pressed", "true");
      await page.getByTestId("button-post-older").click();
      await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
      await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    } else {
      await browserExpect(page.getByText("This draft is not ready for a new schedule.", { exact: false })).toBeVisible();
      await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    }
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
  it.each([403, 503])("does not call HTTP %s a missing link or fall back to the cached listed draft", async status => {
    await mount("calendar", { detailsError: status }, 1280, "/dashboard/calendar?draft=d");
    await browserExpect(page.getByText("Linked draft could not be checked", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Linked draft not found", { exact: true })).toHaveCount(0);
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Schedule draft", exact: true }).click();
    await browserExpect(page.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue("");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
  it("closes the previous Calendar draft when a different exact link is still being checked", async () => {
    await mount("calendar", {}, 1280, "/dashboard/calendar?draft=d");
    await browserExpect(page.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue("d");
    await change({ deferDetails: true });
    await page.evaluate(() => (window as any).__navigate("/dashboard/calendar?draft=missing"));
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect.poll(() => page.evaluate(() => (window as any).__detailPending.length)).toBe(1);
    await page.evaluate(() => (window as any).__detailPending.shift()());
    await browserExpect(page.getByText("Linked draft not found", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await change({ deferDetails: false });
    await page.evaluate(() => (window as any).__navigate("/dashboard/calendar?draft=d"));
    await browserExpect(page.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue("d");
    await browserExpect(page.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." })).not.toBeChecked();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("refreshes a linked detail after saving without waiting for the periodic list refresh", async () => {
    await mount("drafts", {}, 1280, "/dashboard/content?draft=d");
    await browserExpect(page.locator('[data-linked-draft="true"]')).toContainText(draft().content);
    const readsBefore = (await calls()).filter((call: any) => call.url.endsWith("/details")).length;
    await page.getByTestId("button-menu-d").click(); await page.getByTestId("button-edit-d").click();
    await page.getByLabel("Draft content").fill("Updated linked draft");
    await page.getByTestId("button-save-edit").click();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.locator('[data-linked-draft="true"]')).toContainText("Updated linked draft");
    expect((await calls()).filter((call: any) => call.url.endsWith("/details")).length).toBeGreaterThan(readsBefore);
    expect((await calls()).filter((call: any) => call.method !== "GET").map((call: any) => call.body)).toEqual([
      { content: "Updated linked draft", expectedContent: draft().content, expectedUpdatedAt: draft().updatedAt },
    ]);
  });
  it("highlights only the exact Content draft, retaining siblings, route context and an unselected bulk queue", async () => {
    const linked = draft("saved/é + ?", "draft", "twitter");
    await mount("drafts", { drafts: [draft("first"), linked] }, 375, `/dashboard/content?keep=context&draft=${encodeURIComponent(linked.id)}`);
    const selected = page.locator('[data-linked-draft="true"]');
    await browserExpect(selected).toHaveCount(1);
    await browserExpect(selected.getByTestId(`card-draft-${linked.id}`)).toBeVisible();
    await page.getByRole("button", { name: "Back to posts", exact: true }).click();
    await browserExpect(page.getByTestId("content-row-first")).toBeVisible();
    await browserExpect(page.getByTestId(`checkbox-select-${linked.id}`)).not.toBeChecked();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    expect(new URL(page.url()).searchParams.get("draft")).toBe(linked.id);
    expect(await page.evaluate(() => history.state.retained)).toBe("handoff-context");
    await page.getByTestId("tab-scheduled").click();
    expect(new URL(page.url()).searchParams.get("keep")).toBe("context");
    expect(new URL(page.url()).searchParams.has("draft")).toBe(false);
    await page.getByTestId("tab-ready").click();
    await browserExpect(page.getByTestId(`content-row-${linked.id}`)).toBeVisible();
  });

  it.each(["scheduled", "unknown", "published"])("selects a linked %s Content record's actual view without opening publishing", async status => {
    await mount("drafts", { drafts: [draft("first"), draft("linked", status)] }, 1280, "/dashboard/content?view=ready&draft=linked");
    const expected = status === "unknown" ? "attention" : status;
    await browserExpect(page.getByTestId(`tab-${expected}`)).toHaveAttribute("aria-pressed", "true");
    await browserExpect(page.locator('[data-linked-draft="true"]')).toContainText("Review this linked post");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["drafts", "calendar"])("does not substitute a different draft for a missing %s link", async surface => {
    await mount(surface, {}, 375, `/dashboard/${surface === "drafts" ? "content" : "calendar"}?draft=missing&keep=context`);
    await browserExpect(page.getByText("Linked draft not found", { exact: true })).toBeVisible();
    await browserExpect(page.locator('[data-linked-draft="true"]')).toHaveCount(0);
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    if (surface === "calendar") {
      await page.getByRole("button", { name: "Schedule draft", exact: true }).click();
      await browserExpect(page.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue("");
      await browserExpect(page.getByTestId("schedule-exact-text")).toHaveCount(0);
      await browserExpect(page.getByRole("button", { name: /^Schedule\s+platforms$/ })).toBeDisabled();
    } else {
      await browserExpect(page.getByTestId("content-row-d")).toBeVisible();
      await browserExpect(page.locator('[data-testid^="card-draft-"]')).toHaveCount(0);
      await browserExpect(page.getByTestId("checkbox-select-d")).not.toBeChecked();
    }
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("keeps a failed deep-link read distinct from a missing draft and selects only after retry", async () => {
    await mount("drafts", { detailsError: 503 }, 1280, "/dashboard/content?draft=d");
    await browserExpect(page.getByRole("alert")).toContainText("Linked draft could not be checked");
    await browserExpect(page.getByText("Linked draft not found", { exact: true })).toHaveCount(0);
    await change({ detailsError: false });
    await page.getByRole("button", { name: "Retry linked draft", exact: true }).click();
    await browserExpect(page.locator('[data-linked-draft="true"]')).toContainText(draft().content);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("opens only the linked Calendar draft and records review with the destination/text/timezone confirmation", async () => {
    const linked = { ...draft("target", "draft", "twitter"), content: "Café 🧠 — line one\n#Review https://a.test/a?b=1&c=2" };
    await mount("calendar", { drafts: [draft("first"), linked], profile: { ...fixture().profile, requirePublishReview: true } }, 375, `/dashboard/calendar?draft=${encodeURIComponent(linked.id)}`);
    const dialog = page.getByRole("dialog");
    await browserExpect(dialog.getByRole("combobox", { name: "Draft", exact: true })).toHaveValue(linked.id);
    await browserExpect(dialog.getByTestId("schedule-exact-text")).toHaveText(linked.content);
    await browserExpect(dialog.getByLabel("Time (Asia/Kolkata)", { exact: true })).toHaveValue("18:45");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await dialog.getByLabel("Date", { exact: true }).fill("2026-09-20");
    await browserExpect(dialog.getByRole("checkbox", { name: "Twitter/X", exact: true })).toBeChecked();
    await browserExpect(dialog.getByRole("checkbox", { name: "LinkedIn", exact: true })).not.toBeChecked();
    const submit = dialog.getByRole("button", { name: "Schedule 1 platform", exact: true });
    await browserExpect(submit).toBeDisabled();
    await dialog.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." }).check();
    await submit.click();
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes.map((call: any) => call.url)).toEqual([`/api/drafts/${encodeURIComponent(linked.id)}/approve-publishing`, `/api/drafts/${encodeURIComponent(linked.id)}/schedule`]);
    expect(writes[1].body).toEqual({ platforms: ["twitter"], publishAt: "2026-09-20T13:15:00.000Z", consent: consentForFixture(linked) });
  });

  it.each(["scheduled", "unknown"])("highlights an existing %s Calendar schedule rather than creating another", async status => {
    const existing = schedule([status], status, "linked");
    await mount("calendar", { drafts: [draft("first"), draft("linked", status)], schedules: [existing] }, 1280, "/dashboard/calendar?draft=linked");
    await browserExpect(page.getByRole("button", { name: "Agenda", exact: true })).toHaveAttribute("aria-pressed", "true");
    await browserExpect(page.locator('article[data-linked-draft="true"]')).toContainText("Linked draft schedule");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.getByRole("link", { name: "Review linked draft in Content" })).toHaveAttribute("href", "/dashboard/content?draft=linked");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("never replaces the captured editing baseline with background cache data, including after a failed conflict read", async () => {
    const original = draft();
    const newer = { ...original, content: "Remote saved wording", updatedAt: "2026-09-17T09:30:00.000Z" };
    await mount();
    await page.getByTestId("button-menu-d").click(); await page.getByTestId("button-edit-d").click();
    await page.getByLabel("Draft content").fill("My local wording");
    await change({ drafts: [newer] }, true);
    await browserExpect(page.getByLabel("Draft content")).toHaveValue("My local wording");
    await page.getByTestId("button-save-edit").click();
    await browserExpect(page.getByRole("dialog")).toContainText("Draft changed elsewhere");
    await browserExpect(page.getByTestId("button-save-edit")).toBeDisabled();
    let writes = (await calls()).filter((call: any) => call.method === "PATCH");
    expect(writes.map((call: any) => call.body)).toEqual([{ content: "My local wording", expectedContent: original.content, expectedUpdatedAt: original.updatedAt }]);
    await change({ snapshotError: true });
    await page.getByRole("button", { name: "Check latest draft", exact: true }).click();
    await browserExpect(page.getByRole("dialog")).toContainText("Cached data is not confirmation");
    await browserExpect(page.getByLabel("Draft content")).toHaveValue("My local wording");
    await browserExpect(page.getByTestId("button-save-edit")).toBeDisabled();
    await change({ snapshotError: false });
    await page.getByRole("button", { name: "Check latest draft", exact: true }).click();
    await browserExpect(page.getByRole("dialog")).toContainText(newer.content);
    await browserExpect(page.getByTestId("button-save-edit")).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method === "PATCH")).toHaveLength(1);
    await page.getByRole("button", { name: "Use reviewed latest as baseline", exact: true }).click();
    await page.getByTestId("button-save-edit").click();
    writes = (await calls()).filter((call: any) => call.method === "PATCH");
    expect(writes[1].body).toEqual({ content: "My local wording", expectedContent: newer.content, expectedUpdatedAt: newer.updatedAt });
  });
});

describe("UX-22 shared Content manual handoff (authored, isolated browser)", () => {
  it("synchronously blocks direct POST while clipboard is pending, then permits only the original manual opening", async () => {
    await mount("drafts", { deferClipboard: true }); await openPublish();
    await page.evaluate(() => {
      (document.querySelector('[data-testid="button-copy-and-post"]') as HTMLButtonElement).click();
      (document.querySelector('[data-testid="button-publish-now"]') as HTMLButtonElement).click();
    });
    await browserExpect.poll(() => page.evaluate(() => (window as any).__clipboardPending.length)).toBe(1);
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    expect(await page.evaluate(() => (window as any).__handoffs)).toEqual([]);
    await page.evaluate(() => (window as any).__clipboardPending.shift()());
    await browserExpect.poll(() => page.evaluate(() => (window as any).__handoffs.length)).toBe(1);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
  it("blocks same-turn manual opening after direct admission, including after direct delivery completes", async () => {
    await mount("drafts", { deferPublish: true, postSchedules: [schedule(["published"], "published")] }); await openPublish();
    await page.evaluate(() => {
      (document.querySelector('[data-testid="button-publish-now"]') as HTMLButtonElement).click();
      (document.querySelector('[data-testid="button-copy-and-post"]') as HTMLButtonElement).click();
    });
    expect((await calls()).filter((call: any) => call.method !== "GET")).toHaveLength(1);
    expect(await page.evaluate(() => ({ opens: (window as any).__opens, copies: (window as any).__copies }))).toEqual({ opens: [], copies: [] });
    await page.evaluate(() => (window as any).__directPending.shift()());
    await browserExpect(page.getByRole("dialog")).toContainText("All targets are recorded as published");
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
    await page.getByTestId("button-copy-and-post").evaluate((element: HTMLButtonElement) => element.click());
    expect(await page.evaluate(() => (window as any).__handoffs)).toEqual([]);
  });
  it.each([
    { label: "text change", update: { drafts: [{ ...draft(), content: "Changed during permission prompt" }] } },
    { label: "unchanged text with new revision", update: { drafts: [{ ...draft(), updatedAt: "2026-09-17T09:30:00.000Z" }] } },
    { label: "unsafe target state", update: { schedules: [schedule(["unknown"], "unknown")] } },
    { label: "failed status read", update: { scheduleError: true } },
    { label: "refetch of unchanged content", update: {} },
  ])("closes a real fake popup without external handoff after $label while clipboard is pending", async ({ update }) => {
    await mount("drafts", { deferClipboard: true }); await openPublish();
    await page.getByTestId("button-copy-and-post").click();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__clipboardPending.length)).toBe(1);
    await change(update, true);
    await page.evaluate(() => (window as any).__clipboardPending.shift()());
    await browserExpect.poll(() => page.evaluate(() => (window as any).__popupCloses)).toBe(1);
    expect(await page.evaluate(() => (window as any).__handoffs)).toEqual([]);
    await browserExpect(page.getByRole("link", { name: /^Continue to/ })).toHaveCount(0);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
  it("prevents an old draft's pending clipboard from opening after switching publishing dialogs", async () => {
    await mount("drafts", { drafts: [draft(), draft("other")], deferClipboard: true }); await openPublish();
    await page.getByTestId("button-copy-and-post").click();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__clipboardPending.length)).toBe(1);
    await page.getByTestId("button-cancel-post").click(); await page.getByTestId("button-preview-other").click(); await page.getByTestId("button-post-other").click();
    await page.evaluate(() => (window as any).__clipboardPending.shift()());
    await browserExpect.poll(() => page.evaluate(() => (window as any).__popupCloses)).toBe(1);
    expect(await page.evaluate(() => (window as any).__handoffs)).toEqual([]);
    await browserExpect(page.getByTestId("button-publish-now")).toBeEnabled();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
  it("hands off exact latest Unicode, whitespace, links and hashtags without changing saved media or delivery", async () => {
    const media = [{ id: "asset", type: "image", name: "Review image", url: "/image.png" }];
    await mount("drafts", { drafts: [{ ...draft("d", "draft", "twitter"), media }] });
    await page.getByTestId("button-post-d").click();
    const latest = { ...draft("d", "draft", "twitter"), content: "  Café 🧠 e\u0301\nExact links: https://a.test/a?b=1&c=2 #Review\n", media, updatedAt: "2026-09-17T09:30:00.000Z" };
    await change({ drafts: [latest] }, true);
    await browserExpect(page.getByRole("dialog")).toContainText("image: Review image");
    await browserExpect(page.getByRole("dialog")).toContainText("Media must be attached there separately");
    await page.getByTestId("button-copy-and-post").click();
    await browserExpect(page.getByRole("dialog")).toContainText("Post text copied. Opening Twitter/X");
    const result = await page.evaluate(() => ({ copies: (window as any).__copies, handoffs: (window as any).__handoffs, saved: (window as any).__state.drafts[0] }));
    expect(result.copies).toEqual([latest.content]);
    expect(new URL(result.handoffs[0].href).searchParams.get("text")).toBe(latest.content);
    expect(result.handoffs[0]).toMatchObject({ rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
    expect(result.saved).toEqual(latest);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["popupBlocked", "popupThrows"])("provides explicit latest-text recovery for %s and resets copied status after edits", async popupFailure => {
    const original = draft("d", "draft", "twitter");
    await mount("drafts", { drafts: [original], [popupFailure]: true });
    await page.getByTestId("button-post-d").click();
    await page.getByTestId("button-copy-and-post").click();
    const recovery = page.getByRole("link", { name: "Continue to Twitter/X", exact: true });
    await browserExpect(recovery).toBeVisible();
    await browserExpect(page.getByRole("dialog")).toContainText("new tab could not be opened");
    expect(new URL((await recovery.getAttribute("href"))!).searchParams.get("text")).toBe(original.content);
    const updated = { ...original, content: "Latest 🧠 revision #Two", updatedAt: "2026-09-17T09:30:00.000Z" };
    await change({ drafts: [updated] }, true);
    await browserExpect(recovery).toHaveCount(0);
    await browserExpect(page.getByRole("dialog").getByText(/Post text copied/)).toHaveCount(0);
    await change({ drafts: [original] }, true); // Returning to old text must not resurrect old copy feedback.
    await browserExpect(recovery).toHaveCount(0);
    await page.getByTestId("button-copy-and-post").click();
    await browserExpect(recovery).toBeVisible();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["clipboardError", "clipboardMissing"])("keeps %s text selectable and removes stale recovery on a revision change", async clipboardFailure => {
    const original = { ...draft("d", "draft", "medium"), content: "  Exact 🧠 copy\n#Review  " };
    await mount("drafts", { drafts: [original], [clipboardFailure]: true });
    await page.getByTestId("button-post-d").click();
    await page.getByTestId("button-copy-and-post").click();
    const fallback = page.getByRole("textbox", { name: "Text to copy for Medium" });
    await browserExpect(fallback).toHaveValue(original.content);
    await browserExpect(fallback).toHaveAttribute("readonly", "");
    await fallback.focus();
    expect(await fallback.evaluate((element: HTMLTextAreaElement) => element.selectionEnd - element.selectionStart)).toBe(original.content.length);
    expect(await page.evaluate(() => (window as any).__handoffs)).toEqual([]);
    expect(await page.evaluate(() => (window as any).__popupCloses)).toBe(1);
    await change({ drafts: [{ ...original, content: "New exact text" }] }, true);
    await browserExpect(fallback).toHaveCount(0);
    await browserExpect(page.getByRole("link", { name: /Continue to Medium/ })).toHaveCount(0);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each(["scheduled", "unknown", "partial", "published"])("disables handoff and removes recovery links when background delivery becomes %s", async state => {
    await mount("drafts", { popupBlocked: true });
    await openPublish(); await page.getByTestId("button-copy-and-post").click();
    await browserExpect(page.getByRole("link", { name: "Continue to LinkedIn", exact: true })).toBeVisible();
    await change({ drafts: [draft("d", state)], schedules: [schedule([state], state)] }, true);
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
    await browserExpect(page.getByRole("link", { name: /^Continue to/ })).toHaveCount(0);
    await page.getByTestId("button-copy-and-post").evaluate((element: HTMLButtonElement) => element.click());
    expect(await page.evaluate(() => (window as any).__copies)).toHaveLength(1);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it("ignores late copy feedback after the current text changes and prevents double handoffs", async () => {
    await mount("drafts", { deferClipboard: true, popupBlocked: true });
    await openPublish();
    await page.getByTestId("button-copy-and-post").evaluate((element: HTMLButtonElement) => { element.click(); element.click(); });
    await browserExpect.poll(() => page.evaluate(() => (window as any).__clipboardPending.length)).toBe(1);
    await change({ drafts: [{ ...draft(), content: "Newer text while clipboard permission is pending" }] }, true);
    await page.evaluate(() => (window as any).__clipboardPending.shift()());
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeEnabled();
    await browserExpect(page.getByRole("link", { name: /^Continue to/ })).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__opens)).toHaveLength(1);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });

  it.each([
    { label: "missing draft", update: { drafts: [] } },
    { label: "failed draft read", update: { draftsError: true } },
    { label: "failed schedule read", update: { scheduleError: true } },
    { label: "stale draft flag with an existing schedule", update: { schedules: [schedule(["unknown"], "unknown")] } },
  ])("blocks clipboard, popup and direct writes for $label while preserving the stale preview", async ({ update }) => {
    await mount(); await openPublish();
    await change(update, true);
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    await browserExpect(page.getByRole("dialog")).toContainText(draft().content);
    await page.getByTestId("button-copy-and-post").evaluate((element: HTMLButtonElement) => element.click());
    expect(await page.evaluate(() => ({ copies: (window as any).__copies, opens: (window as any).__opens }))).toEqual({ copies: [], opens: [] });
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
});

describe("audited publishing UX (isolated browser)", () => {
  it("shows simulation without a live success message or receipt", async () => {
    await mount("drafts", { postSchedules: [schedule(["simulated"], "simulated")] });
    await openPublish(); await page.getByTestId("button-publish-now").click();
    await browserExpect(page.getByRole("dialog")).toContainText("Simulation completed. Nothing was posted externally");
    expect(await page.getByText(/All targets are recorded as published/).count()).toBe(0);
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(1);
  });
  it("records review of the exact revision as part of Publish, in one step", async () => {
    const reviewed = { ...draft(), updatedAt: "2026-09-17T09:00:00.000Z" };
    await mount("drafts", { drafts: [reviewed], profile: { ...fixture().profile, requirePublishReview: true } });
    await page.getByTestId("button-post-d").click();
    // The dialog shows the exact text; Publish is the review (user testing: a separate approval first).
    await browserExpect(page.getByTestId("button-publish-now")).toBeEnabled();
    expect(await page.getByRole("button", { name: "I reviewed this exact draft — approve publishing" }).count()).toBe(0);
    await page.getByTestId("button-publish-now").click();
    await browserExpect.poll(async () => (await calls()).filter((call: any) => call.method === "POST").length).toBe(2);
    const writes = (await calls()).filter((call: any) => call.method === "POST");
    expect(writes[0]).toMatchObject({ url: "/api/drafts/d/approve-publishing", body: { content: reviewed.content, updatedAt: reviewed.updatedAt } });
    expect(writes[1].url).toBe("/api/drafts/d/publish-now");
  });

  it("publishes nothing when the reviewed revision is stale", async () => {
    const reviewed = { ...draft(), updatedAt: "2026-09-17T09:00:00.000Z" };
    await mount("drafts", { drafts: [reviewed], approvalError: true, profile: { ...fixture().profile, requirePublishReview: true } });
    await page.getByTestId("button-post-d").click();
    await page.getByTestId("button-publish-now").click();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__toasts.at(-1)?.title)).toBe("Not published");
    expect((await calls()).filter((call: any) => call.method === "POST").map((call: any) => call.url)).toEqual(["/api/drafts/d/approve-publishing"]);
  });
  it("lets the author confirm an unconfirmed post is on LinkedIn without sending it again (no operator form)", async () => {
    const pending = schedule(["unknown"], "unknown");
    Object.assign(pending.targets[0], { revision: 3, executionMode: "live" });
    await mount("drafts", { drafts: [draft("d", "unknown")], schedules: [pending] });
    await page.getByTestId("tab-attention").click();
    // User testing: "Record manual reconciliation", receipts and worker checkboxes were shown to authors.
    expect(await page.getByRole("button", { name: "Record manual reconciliation" }).count()).toBe(0);
    await browserExpect(page.getByText("Is this post on LinkedIn?").first()).toBeVisible();
    await page.getByTestId("button-delivered-t0").first().click();
    await page.getByLabel("Link to the post (optional)").first().fill("https://www.linkedin.com/feed/update/urn:li:share:1");
    await page.getByRole("button", { name: "Mark as posted" }).first().click();
    await browserExpect.poll(async () => (await calls()).filter((call: any) => call.method === "POST").length).toBe(1);
    const writes = (await calls()).filter((call: any) => call.method === "POST");
    expect(writes[0]).toMatchObject({ url: "/api/drafts/d/schedule/targets/t0/reconcile",
      body: { expectedRevision: 3, decision: "delivered", receipt: "https://www.linkedin.com/feed/update/urn:li:share:1", workerStopped: true } });
  });
  it("renders draft query failures with retry, not an empty list", async () => {
    await mount("drafts", { draftsError: true });
    await browserExpect(page.getByRole("alert")).toContainText("Content could not be loaded");
    expect(await page.getByText("No drafts yet").count()).toBe(0);
    await change({ draftsError: false });
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await browserExpect(page.getByTestId("card-draft-d")).toBeVisible();
  });
  it("preserves Content query-string navigation, published media/time and lazy honest receipts", async () => {
    await mount("drafts", { drafts: [{ ...draft("d", "published"), publishedAt: "2026-09-17T10:00:00Z", media: [{ id: "image", type: "image", name: "Receipt image", url: "/image.png" }] }], deferLogs: true });
    await page.evaluate(() => (window as any).__navigate("/?view=published"));
    await browserExpect(page.getByTestId("tab-published")).toHaveAttribute("aria-pressed", "true");
    await browserExpect(page.getByTestId("card-draft-d")).toContainText("Published Sep 17, 2026 at 03:30 PM (Asia/Kolkata)");
    await browserExpect(page.getByAltText("Receipt image")).toHaveCount(1);
    expect((await calls()).some((call: any) => call.url.includes("publish-logs"))).toBe(false);
    await page.getByRole("button", { name: "Show delivery history" }).click();
    await browserExpect(page.getByText("Loading delivery history…")).toBeVisible();
    await page.evaluate(() => (window as any).__pending.shift()());
    await browserExpect(page.getByText(/No publish log is available/)).toBeVisible();
    await change({ deferLogs: false, logError: true }, true);
    await browserExpect(page.getByRole("alert")).toContainText("Delivery history couldn't be loaded");
    await change({ logError: false, logs: [{ id: "log", platform: "twitter", status: "published", executionMode: "live", receiptKind: "provider_id", attempt: 2, maxAttempts: 3, publishedPostId: "provider-42", startedAt: "2026-09-17T10:00:00Z" }] });
    await page.getByRole("button", { name: "Try again" }).click();
    // Plain words (user testing: "Provider post ID", raw states and "Mode: live").
    await browserExpect(page.getByText("Confirmed by the platform (post provider-42).")).toBeVisible();
    await browserExpect(page.getByText(/Twitter\/X · Posted · try 2 of 3/)).toBeVisible();
  });
  it("disables published edit and only copies safe fields after explicit confirmation", async () => {
    const original = { ...draft("d", "published"), status: "published", publishedAt: "2026-09-17T10:00:00Z", scheduledAt: "2026-09-17T09:00:00Z" };
    await mount("drafts", { drafts: [original] });
    await page.getByTestId("tab-published").click();
    await page.getByTestId("button-menu-d").click();
    await browserExpect(page.getByTestId("button-edit-d")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Copy to new draft", exact: true }).click();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
    await page.getByRole("button", { name: "Create new draft", exact: true }).click();
    await browserExpect(page.getByTestId("card-draft-copy")).toBeVisible();
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([{ url: "/api/drafts", method: "POST", body: { content: original.content, platform: original.platform, tone: original.tone, media: [] }, aborted: false }]);
    expect(await page.evaluate(() => (window as any).__state.drafts[0])).toEqual(original);
  });
  it("keeps edits after failed saves and guards Cancel, Escape, navigation and reload", async () => {
    await mount("drafts", { patchError: true });
    await page.getByTestId("button-menu-d").click(); await page.getByTestId("button-edit-d").click();
    await page.getByLabel("Draft content").fill("Unsaved wording");
    page.once("dialog", dialog => dialog.dismiss()); await page.getByTestId("button-cancel-edit").click();
    await browserExpect(page.getByLabel("Draft content")).toHaveValue("Unsaved wording");
    page.once("dialog", dialog => dialog.dismiss()); await page.keyboard.press("Escape");
    page.once("dialog", dialog => dialog.dismiss()); await page.evaluate(() => (window as any).__navigate("/elsewhere"));
    expect(new URL(page.url()).pathname).toBe("/");
    expect(await page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })).toBe(true);
    await page.getByTestId("button-save-edit").click();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__toasts.at(-1)?.description)).toContain("Your text is retained");
    await browserExpect(page.getByLabel("Draft content")).toHaveValue("Unsaved wording");
    page.once("dialog", dialog => dialog.accept()); await page.getByTestId("button-cancel-edit").click();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })).toBe(false);
  });
  it("blocks a stale editor when a target delivers before saving", async () => {
    await mount(); await page.getByTestId("button-menu-d").click(); await page.getByTestId("button-edit-d").click();
    await page.getByLabel("Draft content").fill("Too late");
    await change({ schedules: [schedule(["published", "queued"])] }, true);
    await page.getByTestId("button-save-edit").click();
    await browserExpect.poll(() => page.evaluate(() => (window as any).__toasts.at(-1)?.title)).toBe("Draft is read-only");
    expect((await calls()).filter((call: any) => call.method === "PATCH")).toEqual([]);
    await browserExpect(page.getByLabel("Draft content")).toHaveValue("Too late");
  });
  it("guards Back/Forward without losing edits, and releases navigation after saving", async () => {
    await mount();
    await page.getByTestId("tab-scheduled").click(); await page.getByTestId("tab-ready").click();
    await page.getByTestId("button-menu-d").click(); await page.getByTestId("button-edit-d").click();
    await page.getByLabel("Draft content").fill("Keep across Back");
    page.once("dialog", dialog => dialog.dismiss()); await page.evaluate(() => history.back());
    await browserExpect(page.getByLabel("Draft content")).toHaveValue("Keep across Back");
    expect(new URL(page.url()).search).toBe("?view=ready");
    await page.getByTestId("button-save-edit").click();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await page.evaluate(() => history.back());
    await browserExpect(page.getByTestId("tab-scheduled")).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() => history.forward());
    await browserExpect(page.getByTestId("tab-ready")).toHaveAttribute("aria-pressed", "true");
  });
  it.each(["published", "partial", "unknown", "publishing"])("disables edits for a %s target despite a stale draft flag", async (status) => {
    await mount("drafts", { schedules: [schedule([status], "scheduled")] });
    if (status !== "publishing") await page.getByTestId("tab-attention").click();
    await page.getByTestId("button-menu-d").click();
    await browserExpect(page.getByTestId("button-edit-d")).toHaveAttribute("aria-disabled", "true");
  });
  it("loads drafts beyond the first page and maps mixed target failures to attention", async () => {
    await mount("drafts", {
      drafts: [...Array.from({ length: 200 }, (_, index) => draft(`ready-${index}`)), draft("older", "scheduled")],
      schedules: [schedule(["queued", "failed"], "scheduled", "older")],
    });
    await browserExpect(page.getByTestId("tab-attention")).toContainText("1");
    await page.getByTestId("tab-attention").click();
    await browserExpect(page.getByTestId("button-preview-older")).toBeVisible();
    await browserExpect(page.getByTestId("tab-scheduled")).toContainText("0");
    expect((await calls()).some((call: { url: string }) => call.url === "/api/drafts?limit=200&offset=200")).toBe(true);
  });
  it("still checks every scheduled target's readiness, not just the draft platform", async () => {
    await mount("drafts", { drafts: [draft("d", "scheduled")], schedules: [schedule(["scheduled", "scheduled"])], rules: [{ platform: "twitter", enabled: false }] });
    await page.getByTestId("tab-scheduled").click(); await page.getByTestId("button-post-d").click();
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    await browserExpect(page.getByRole("dialog")).toContainText("Twitter/X: Disabled by a publishing rule");
    expect((await calls()).filter((call: any) => call.method === "POST")).toEqual([]);
  });
  it("scopes unknown blocking to its draft and preserves uncertainty after dismissal and remount", async () => {
    await mount("drafts", { drafts: [draft(), draft("other")], postSchedules: [], publishError: true });
    await openPublish(); await page.getByTestId("button-publish-now").click();
    await browserExpect(page.getByRole("button", { name: "Dismiss monitor", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Dismiss monitor", exact: true }).click();
    await page.getByTestId("button-preview-other").click();
    await page.getByTestId("button-post-other").click();
    await browserExpect(page.getByTestId("button-publish-now")).toBeEnabled();
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeEnabled();
    await page.getByTestId("button-cancel-post").click();
    await page.locator("#leave-content").click();
    await page.clock.runFor(6 * 60_000);
    await page.getByRole("link", { name: "Return to Content" }).click();
    await page.getByTestId("button-post-d").click();
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
    await page.getByRole("button", { name: "Check delivery status", exact: true }).click();
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(1);
  });
  it("keeps partial/unknown/new statuses visible and offers only failed-target recovery", async () => {
    await mount("drafts", { drafts: [draft("d", "partial"), draft("u", "unknown"), draft("future", "future-state")], schedules: [schedule(["published", "failed"], "partial"), schedule(["unknown"], "unknown", "u")] });
    await page.getByTestId("tab-attention").click();
    await browserExpect(page.getByTestId("tab-attention")).toContainText("3");
    for (const id of ["d", "u", "future"]) await browserExpect(page.getByTestId(`content-row-${id}`)).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Retry twitter", exact: true })).toBeEnabled();
    expect(await page.getByRole("button", { name: "Retry linkedin", exact: true }).count()).toBe(0);
    await page.getByTestId("button-preview-u").click();
    await browserExpect(page.getByTestId("card-draft-u")).toContainText("Needs checking");
    await page.getByTestId("button-preview-d").click();
    await page.getByRole("button", { name: "Retry twitter", exact: true }).click();
    expect((await calls()).filter((call: any) => call.method === "POST").map((call: any) => call.url)).toEqual(["/api/drafts/d/schedule/targets/t1/retry"]);
  });
  it("does not announce success on the first job, waits for all persisted targets, and prevents duplicate POSTs", async () => {
    await mount("drafts", { drafts: [draft("d", "scheduled")], schedules: [schedule(["scheduled", "scheduled"])] });
    await openPublish(true);
    await page.getByTestId("button-publish-now").dblclick();
    await browserExpect(page.getByRole("dialog")).toContainText("Twitter/X: Sending soon");
    expect(await page.getByText(/All targets are recorded as published/).count()).toBe(0);
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(1);
    await change({ schedules: [schedule(["published", "published"], "published")] });
    await page.clock.runFor(1100);
    await browserExpect(page.getByRole("dialog")).toContainText("All targets are recorded as published");
    expect((await calls()).some((call: any) => call.url.includes("/api/jobs/"))).toBe(false);
    expect(await page.evaluate(() => (window as any).__toasts.some((toast: any) => /live/i.test(JSON.stringify(toast))))).toBe(false);
  });
  it("treats skipped outcomes and network interruption as uncertain, never successful", async () => {
    await mount("drafts", { publishError: true, postSchedules: [schedule(["skipped"], "completed")] });
    await openPublish();
    await page.getByTestId("button-publish-now").click();
    await browserExpect(page.getByRole("dialog")).toContainText("Delivery is uncertain");
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    await browserExpect(page.getByTestId("button-copy-and-post")).toBeDisabled();
    await page.getByRole("button", { name: "Check delivery status" }).click();
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(1);
  });
  it.each(["retry", "cancel"])("refreshes terminal dialog targets after %s without a manual status check", async (action) => {
    await mount("drafts", { postSchedules: [schedule(["published", "failed"], "failed")] });
    await openPublish(); await page.getByTestId("button-publish-now").click();
    const dialog = page.getByRole("dialog");
    await browserExpect(dialog).toContainText("Not all targets published");
    const next = schedule(["published", action === "retry" ? "queued" : "cancelled"], action === "retry" ? "queued" : "partial");
    if (action === "retry") next.targets[1].id = "replacement";
    await change({ recoverySchedules: [next] });
    await dialog.getByRole("button", { name: `${action === "retry" ? "Retry" : "Cancel"} twitter`, exact: true }).dblclick();
    await browserExpect(dialog).toContainText(`Twitter/X: ${action === "retry" ? "Sending soon" : "Cancelled"}`);
    expect(await dialog.getByRole("button", { name: "Retry twitter", exact: true }).count()).toBe(0);
    expect(await dialog.getByRole("button", { name: "Retry linkedin", exact: true }).count()).toBe(0);
    expect(await dialog.getByRole("button", { name: "Cancel linkedin", exact: true }).count()).toBe(0);
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    if (action === "retry") {
      await change({ schedules: [schedule(["published", "published"], "published")] });
      await page.clock.runFor(1100);
      await browserExpect(dialog).toContainText("All targets are recorded as published");
    } else expect(await dialog.getByText(/All targets are recorded as published/).count()).toBe(0);
    const writes = (await calls()).filter((call: any) => call.method !== "GET");
    expect(writes.map((call: any) => [call.method, call.url])).toEqual([
      ["POST", "/api/drafts/d/publish-now"],
      [action === "retry" ? "POST" : "DELETE", `/api/drafts/d/schedule/targets/t1${action === "retry" ? "/retry" : ""}`],
    ]);
    const reads = (await calls()).filter((call: any) => call.url.endsWith("/publish-status")).length;
    await page.clock.runFor(5000);
    expect((await calls()).filter((call: any) => call.url.endsWith("/publish-status"))).toHaveLength(reads);
  });
  it.each(["network", "503"])("reconciles a saved retry after a %s response without replaying it", async (recoveryError) => {
    await mount("drafts", { postSchedules: [schedule(["published", "failed"], "failed")] });
    await openPublish(); await page.getByTestId("button-publish-now").click();
    const dialog = page.getByRole("dialog");
    await browserExpect(dialog).toContainText("Twitter/X: Not posted");
    await change({ recoveryError, recoverySchedules: [schedule(["published", "unknown"], "unknown")] });
    await dialog.getByRole("button", { name: "Retry twitter", exact: true }).click();
    await browserExpect(dialog).toContainText("Twitter/X: Needs checking");
    await browserExpect(dialog).toContainText("Is this post on Twitter/X?");
    expect(await dialog.getByRole("button", { name: /^Retry / }).count()).toBe(0);
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(2);
  });
  it("reconciles mixed-time all-published targets before announcing success", async () => {
    await mount("drafts", { postSchedules: [schedule(["published", "published"], "scheduled")] });
    await openPublish(); await page.getByTestId("button-publish-now").click();
    const dialog = page.getByRole("dialog");
    await browserExpect(dialog).toContainText("Delivery is uncertain");
    expect(await dialog.getByText(/All targets are recorded as published/).count()).toBe(0);
    await change({ schedules: [schedule(["published", "published"], "published")] });
    await page.clock.runFor(1100);
    await browserExpect(dialog).toContainText("All targets are recorded as published");
    expect((await calls()).filter((call: any) => call.method !== "GET")).toHaveLength(1);
  });
  it("keeps reading a missing schedule until actual target evidence arrives", async () => {
    await mount("monitor");
    await browserExpect.poll(async () => (await calls()).length).toBeGreaterThan(0);
    await browserExpect(page.locator("output")).toContainText('"outcome":"unknown"');
    await change({ schedules: [schedule(["published"], "published")] });
    await page.clock.runFor(200);
    await browserExpect(page.locator("output")).toContainText('"outcome":"published"');
    const count = (await calls()).length;
    await change({}, true);
    await page.clock.runFor(130_000);
    expect(await calls()).toHaveLength(count);
    expect(await page.locator("output").textContent()).not.toContain("Still awaiting");
  });
  it("stops after three failed status reads and resumes only on explicit recovery", async () => {
    await mount("monitor", { scheduleError: true });
    await browserExpect(page.locator("output")).toContainText("could not be verified");
    await browserExpect.poll(async () => {
      await page.clock.runFor(200);
      return (await calls()).length;
    }).toBe(3);
    await change({ scheduleError: false, schedules: [schedule(["cancelled"], "cancelled")] });
    await page.clock.runFor(130_000);
    expect(await calls()).toHaveLength(3);
    await page.getByRole("button", { name: "Recover draft", exact: true }).click();
    await browserExpect(page.locator("output")).toContainText('"outcome":"attention"');
    expect(await calls()).toHaveLength(4);
    expect((await calls()).every((call: any) => call.method === "GET")).toBe(true);
  });
  it.each([false, true])("bounds unconfirmed reconciliation, including hung reads (%s)", async (deferStatus) => {
    await mount("monitor", { schedules: [schedule(["published"], "scheduled")], deferStatus });
    await browserExpect.poll(async () => (await calls()).length).toBeGreaterThan(0);
    await page.clock.runFor(121_000);
    await browserExpect(page.locator("output")).toContainText("Still awaiting delivery confirmation");
    expect(await page.locator("output").textContent()).not.toContain('"outcome":"published"');
    const count = (await calls()).length;
    await page.clock.runFor(10_000);
    expect(await calls()).toHaveLength(count);
    if (deferStatus) {
      await page.evaluate(() => (window as any).__pending.shift()());
      await browserExpect(page.locator("output")).toContainText("Still awaiting delivery confirmation");
    }
  });
  it.each(["Recover draft", "Switch draft"])("aborts and ignores an old status response on %s", async (action) => {
    await mount("monitor", { schedules: [schedule(["published"], "published")], deferStatus: true });
    await browserExpect.poll(async () => (await calls()).length).toBe(1);
    await page.getByRole("button", { name: "Recover unrelated", exact: true }).click();
    expect(await calls()).toHaveLength(1);
    await change({ deferStatus: false, schedules: [schedule(["unknown"], "unknown", action === "Switch draft" ? "other" : "d")] });
    await page.getByRole("button", { name: action, exact: true }).click();
    await browserExpect(page.locator("output")).toContainText('"outcome":"attention"');
    await browserExpect.poll(async () => (await calls()).length).toBeGreaterThan(1);
    await page.evaluate(() => (window as any).__pending.shift()());
    await browserExpect(page.locator("output")).toContainText('"status":"unknown"');
    expect((await calls())[0].aborted).toBe(true);
    await page.locator("#leave-content").click();
    const count = (await calls()).length;
    await page.clock.runFor(150_000);
    expect(await calls()).toHaveLength(count);
  });
  it("shows polling failure without exposing a second publish action", async () => {
    await mount(); await openPublish();
    await change({ scheduleError: true });
    await page.getByTestId("button-publish-now").click();
    await browserExpect(page.getByRole("dialog")).toContainText("Delivery status could not be verified");
    await page.clock.runFor(2500);
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(1);
  });
  it("separates manual copy/open from direct publishing and handles clipboard failures", async () => {
    await mount("drafts", { drafts: [draft("d", "draft", "substack")], clipboardError: true });
    await page.getByTestId("button-post-d").click();
    await browserExpect(page.getByTestId("button-publish-now")).toBeDisabled();
    await browserExpect(page.getByRole("dialog")).toContainText("you must publish there yourself");
    await page.getByTestId("button-copy-and-post").click();
    expect(await page.evaluate(() => (window as any).__handoffs)).toEqual([]);
    expect(await page.evaluate(() => (window as any).__opens)).toEqual([["about:blank", "_blank"]]);
    expect(await page.evaluate(() => (window as any).__popupCloses)).toBe(1);
    await browserExpect(page.getByRole("textbox", { name: "Text to copy for Substack Notes" })).toHaveValue(draft("d", "draft", "substack").content);
    await change({ clipboardError: false });
    await page.getByTestId("button-copy-and-post").click();
    expect(await page.evaluate(() => (window as any).__copies)).toHaveLength(1);
    expect((await calls()).filter((call: any) => call.method !== "GET")).toEqual([]);
  });
  it("uses profile zone and preferred time for modal scheduling despite a different browser zone", async () => {
    await mount("modal");
    await browserExpect(page.getByLabel("Publication Time (Asia/Kolkata)")).toHaveValue("18:45");
    await page.getByLabel("Publication Date").fill("2026-09-20");
    await page.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." }).check();
    await page.getByRole("button", { name: "Schedule Article", exact: true }).click();
    await browserExpect.poll(async () => (await calls()).filter((call: any) => call.method === "POST").length).toBe(1);
    expect((await calls()).find((call: any) => call.method === "POST").body).toEqual({ publishAt: "2026-09-20T13:15:00.000Z", platforms: ["linkedin"], consent: consentForFixture() });
  });
  it("uses the same timezone/defaults in bulk scheduling", async () => {
    await mount();
    await page.getByLabel("Select LinkedIn draft", { exact: true }).click();
    await page.getByRole("button", { name: "Schedule 1 selected" }).click();
    await browserExpect(page.getByLabel("Time (Asia/Kolkata)", { exact: true })).toHaveValue("18:45");
    await page.getByLabel("Date", { exact: true }).fill("2026-09-20");
    await page.getByRole("checkbox", { name: "I confirm these texts, destinations and timezone." }).check();
    await page.getByRole("button", { name: "Schedule 1 drafts", exact: true }).click();
    await browserExpect.poll(async () => (await calls()).filter((call: any) => call.method === "POST").length).toBe(1);
    expect((await calls()).find((call: any) => call.method === "POST").body).toMatchObject({ publishAt: "2026-09-20T13:15:00.000Z", draftIds: ["d"] });
  });
  it("honors Calendar defaults, allows available Bluesky, and prevents a fifth target or manual schedule", async () => {
    await mount("calendar");
    await page.getByRole("button", { name: "Schedule draft", exact: true }).click();
    await browserExpect(page.getByLabel("Time (Asia/Kolkata)", { exact: true })).toHaveValue("18:45");
    await browserExpect(page.getByRole("checkbox", { name: "LinkedIn", exact: true })).toBeChecked();
    for (const name of ["Twitter/X", "Bluesky", "Mastodon"]) await page.getByRole("checkbox", { name, exact: true }).check();
    await browserExpect(page.getByRole("checkbox", { name: "Dev.to", exact: true })).toBeDisabled();
    await browserExpect(page.getByRole("checkbox", { name: /Substack/ })).toHaveCount(0);
    // Unusable platforms aren't listed at all (user testing: a scrolling list of 23); one line points to Integrations.
    await browserExpect(page.getByRole("dialog")).not.toContainText("Substack");
    await browserExpect(page.getByRole("dialog").getByTestId("text-more-platforms")).toContainText("Connect more");
    await page.getByLabel("Date", { exact: true }).fill("2026-09-20");
    await page.getByRole("checkbox", { name: "I confirm this exact text, destinations and timezone." }).check();
    await page.getByRole("button", { name: "Schedule 4 platforms", exact: true }).click();
    await browserExpect.poll(async () => (await calls()).filter((call: any) => call.method === "POST").length).toBe(1);
    expect((await calls()).find((call: any) => call.method === "POST").body.platforms).toEqual(["linkedin", "twitter", "bluesky", "mastodon"]);
  });
  it("disables Calendar submission when readiness changes to globally unavailable", async () => {
    await mount("calendar");
    await page.getByRole("button", { name: "Schedule draft", exact: true }).click();
    await browserExpect(page.getByRole("checkbox", { name: "LinkedIn", exact: true })).toBeChecked();
    // Explicitly select it so background preference hydration cannot replace it.
    await page.getByRole("checkbox", { name: "Twitter/X", exact: true }).check();
    await change({ integrations: fixture().integrations.map((item) => ({ ...item, enabled: item.key !== "twitter" })) }, true);
    await browserExpect(page.getByRole("dialog").locator('[data-workflow-status="warning"]').filter({ hasText: "Cannot schedule yet" })).toContainText("Unavailable platform-wide");
    await browserExpect(page.getByRole("button", { name: "Schedule 2 platforms" })).toBeDisabled();
    expect((await calls()).filter((call: any) => call.method === "POST")).toHaveLength(0);
  });
  it("keeps recovery visible in list/month and provides keyboard rescheduling", async () => {
    await mount("calendar", { drafts: [draft("d", "scheduled")], schedules: [schedule(["scheduled"])] });
    await page.getByRole("button", { name: "Agenda", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: "Cancel linkedin", exact: true })).toBeVisible();
    const rescheduleButton = page.getByRole("button", { name: /^Reschedule Review/ });
    await rescheduleButton.focus(); await page.keyboard.press("Enter");
    await browserExpect(page.getByRole("dialog")).toBeVisible();
    await browserExpect(page.getByLabel("Publication Time (Asia/Kolkata)")).toHaveValue("14:30");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: "Cancel linkedin", exact: true })).toBeVisible();
  });
  it("stops terminal/skipped job polling and ignores an old job's late response", async () => {
    await mount("jobs", { deferJob: true });
    await browserExpect.poll(async () => (await calls()).length).toBe(1);
    await page.getByRole("button", { name: "Switch job" }).click();
    await browserExpect(page.locator("output")).toContainText('"id":"new"');
    await page.evaluate(() => (window as any).__pending.shift()());
    await page.clock.runFor(1000);
    await browserExpect(page.locator("output")).toContainText('"id":"new"');
    expect((await calls()).filter((call: any) => call.url.includes("/api/jobs/"))).toHaveLength(2);
    expect((await calls())[0].aborted).toBe(true);
  });
  it("fits mobile cards and scheduling dialog with named keyboard controls", async () => {
    await mount("drafts", {}, 375);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await browserExpect(page.getByLabel("Search drafts", { exact: true })).toBeVisible();
    // On a phone the filter popover opens over the first card; close it before using the card.
    await page.keyboard.press("Escape");
    await browserExpect(page.getByRole("dialog", { name: "Filter content" })).toHaveCount(0);
    await page.getByTestId("button-preview-d").click();
    await browserExpect(page.getByRole("button", { name: "Actions for LinkedIn draft" })).toBeVisible();
    await browserExpect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByTestId("button-schedule-d").click();
    await browserExpect(page.getByRole("dialog")).toBeVisible();
    expect(await page.getByRole("dialog").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.getByRole("button", { name: "Cancel", exact: true }).focus(); await page.keyboard.press("Enter");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
  });
});