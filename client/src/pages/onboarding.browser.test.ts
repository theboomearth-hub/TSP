import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { build } from "esbuild";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

// Render the real page/wizard and API client. All persistence and AI responses
// are fixtures; no app server, database, .env loader, or external traffic.
let server: Server;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let origin: string;
let errors: string[];
type Body = Record<string, unknown>;
type Reply = { status?: number; data?: unknown; raw?: string };
type Box = { x: number; y: number; width: number; height: number };
type Path = "understand" | "agent" | "suggestions" | "quick-setup";
let handlers: Record<Path, (body: Body) => Reply>;
let calls: Array<{ path: Path; body: Body }>;
let completionStatus: number;
let completions: Body[];
// Stories saved to the Shortlist before Create opens them; savesFail makes saving fail.
let saves: Body[];
let savesFail: boolean;
let refreshes: Body[];
// The first refresh: whether it is admitted, and what its job reports when polled.
let refreshAdmission: number;
let refreshJob: object;
/** The server's article sourcing switch. These journeys cover setup with sourcing on unless a case turns it off. */
let articleSourcing: boolean;
const refreshFound = { status: "completed", progress: { articlesProcessed: 12, articlesMatched: 4, articlesCreated: 3, success: true } };
const refreshChecking = { status: "active", progress: { articlesProcessed: 12, articlesMatched: 0, articlesCreated: 0 } };
// What /api/profile says about setup, and accounts finished by the email link.
let profileStatus: string;
let registrations: Body[];

const focus = "I build reliable cloud infrastructure.";
const understanding = { role: "Platform engineer", industry: "Cloud infrastructure", focusAreas: ["Site reliability", "Kubernetes"], region: "India", audience: "Engineering leaders", question: null };
const sources = { step: "publications", grounded: true, note: "I picked reliability-focused trade press.", picks: ["Cloud Weekly", "SRE Digest"], followUps: ["More India-focused", "Less vendor news"], items: [
  { name: "Cloud Weekly", url: "https://cloudweekly.invalid/", reason: "Covers cloud reliability", evidence: { count: 3, headline: "Outage lessons from 2026", headlines: ["Outage lessons from 2026", "Why SLOs matter", "Chaos days at scale"] } },
  { name: "SRE Digest", url: null, reason: "Practitioner newsletter", evidence: { count: 1, headline: "On-call without burnout" } },
  { name: "Infra Daily", url: "https://infradaily.invalid/", reason: "Daily infrastructure news", evidence: { count: 2, headline: "Kubernetes ships a major release" } },
] };
const topics = { step: "topics", grounded: true, note: "Topics from your sources' headlines.", picks: ["Incident response"], followUps: ["Add platform engineering"], items: [
  { name: "Incident response", weight: 0.9, evidence: { count: 2, headline: "Outage lessons from 2026" } }, { name: "Chaos engineering", weight: 0.6 },
] };
const people = { step: "people", grounded: true, note: "People named in recent cloud news.", picks: ["Ana Rao", "Acme Cloud"], followUps: [],
  people: [{ name: "Ana Rao", reason: "SRE lead at Acme Cloud", evidence: { count: 1, headline: "Ana Rao on resilience" } }, { name: "Jane Leader", reason: "Founder of a cloud company", aiOnly: true }],
  companies: [{ name: "Acme Cloud", reason: "Cloud provider", evidence: { count: 2, headline: "Acme Cloud outage" } }, { name: "Beta Hosting", reason: "Hosting company" }],
};
const results: Record<string, object> = { publications: sources, topics, people };
const preview = { step: "preview", grounded: true, headlines: [
  { title: "Outage lessons from 2026", source: "Cloud Weekly", link: "https://news.google.com/rss/articles/outage", publishedAt: "2026-09-22T10:00:00.000Z", topic: "Incident response" },
] };
const sse = (events: object[]) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("");
const quickSaved = {
  focusDescription: focus, publications: ["Cloud Weekly", "SRE Digest"], publicationCandidates: [{ name: "Cloud Weekly", url: "https://cloudweekly.invalid/" }],
  keywords: [{ keyword: "Incident response", weight: 0.9 }], influencers: ["Ana Rao"], companies: ["Acme Cloud"],
};
const { question: _noQuestion, ...summary } = understanding;
const quickStream = (degraded = false) => sse([
  { type: "progress", step: null, message: "Reading what you do…" },
  { type: "understanding", understanding: summary },
  { type: "progress", step: null, message: 'Searching Google News for "cloud reliability"' },
  { type: "result", ...sources }, { type: "result", ...topics }, { type: "result", ...people },
  { type: "progress", step: null, message: "Saving your setup…" },
  { type: "saved", setup: quickSaved, degraded }, { type: "done" },
]);
const agentStream = (steps: string[]) => sse([...steps.flatMap(step => [
  { type: "progress", step, message: `Searching Google News for ${step}` }, { type: "result", ...results[step] },
]), { type: "done" }]);
const defaults: Record<Path, (body: Body) => Reply> = {
  understand: body => ({ data: body.clarification ? { ...understanding, region: (body.clarification as { answer: string }).answer } : understanding }),
  agent: body => ({ raw: agentStream(body.steps as string[]) }),
  "quick-setup": () => ({ raw: quickStream() }),
  suggestions: body => body.step === "preview" ? { data: preview }
    : { data: { step: body.step, grounded: true, picks: [], note: "", followUps: [], items: [{ name: "Ops Weekly", url: null, reason: "" }], people: [], companies: [] } },
};
const sent = (path: Path) => calls.filter(call => call.path === path).map(call => call.body);

beforeAll(async () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const css = await postcss([tailwindcss({ config: path.join(root, "tailwind.config.ts") })])
    .process(readFileSync(path.join(root, "client/src/index.css"), "utf8"), { from: path.join(root, "client/src/index.css") });
  const result = await build({
    absWorkingDir: root, bundle: true, write: false, format: "esm", platform: "browser", jsx: "automatic",
    define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "false", "import.meta.env.BASE_URL": '"/"' },
    alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") },
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { StrictMode, useState } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClientProvider } from "@tanstack/react-query";
      import { useLocation } from "wouter";
      import { queryClient } from "@/lib/queryClient";
      import { rememberPendingFocus } from "@/lib/pending-focus";
      import OnboardingPage from "@/pages/onboarding";
      import CompleteRegistrationPage from "@/pages/complete-registration";
      import { Toaster } from "@/components/ui/toaster";
      import { AppTourProvider } from "@/components/app-tour";
      // What the home page does with its "What do you do?" box, for tests to call.
      Object.assign(window, { rememberPendingFocus });
      // In the app the gate has already loaded the account and setup state before setup mounts.
      const loaded = (window as any).__accountLoaded;
      if (loaded) { queryClient.setQueryData(["/api/me"], loaded.me); queryClient.setQueryData(["/api/profile"], loaded.profile); }
      function Fixture() {
        const [location] = useLocation();
        // Like the app's gate when __setupAtDashboard is set: setup shows on /dashboard until it is done.
        const [setupOpen, setSetupOpen] = useState(true);
        const setup = <OnboardingPage onSetupDone={() => setSetupOpen(false)} />;
        const onboarding = window.location.search.includes("tour=1")
          ? <AppTourProvider scope="fixture-user:workspace" phase="setup" enabled>{setup}</AppTourProvider>
          : setup;
        const atSetup = location === "/onboarding" || (location === "/dashboard" && (window as any).__setupAtDashboard && setupOpen);
        const screen = location === "/complete-registration" ? <CompleteRegistrationPage existingName="Fixture User" />
          : atSetup ? onboarding : <h1>Dashboard fixture</h1>;
        return <>{screen}<Toaster /></>;
      }
      createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider></StrictMode>);
    ` },
  });
  server = createServer((req, res) => {
    if (req.url === "/fixture.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(result.outputFiles[0].text);
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
      (req.url?.includes("tour=1") ? '<style>' + css.css + '</style>' : '') +
      '</head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture did not bind");
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

beforeEach(async () => {
  errors = []; completions = []; calls = []; refreshes = []; saves = []; savesFail = false; registrations = [];
  refreshAdmission = 202; refreshJob = refreshFound; articleSourcing = true;
  completionStatus = 200; handlers = { ...defaults }; profileStatus = "not-started";
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { errors.push(`External request blocked: ${url.origin}`); await route.abort(); return; }
    if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
    const reply = (data: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) }).catch(() => undefined);
    if (url.pathname === "/api/me") return reply({ id: "fixture-user", industry: "technology-saas", country: "India" });
    if (url.pathname === "/api/profile") return reply({ onboardingStatus: profileStatus });
    if (url.pathname === "/api/features") return reply({ linkedinInbox: true, allIntegrations: false, articleSourcing });
    if (url.pathname === "/api/complete-registration") {
      registrations.push(route.request().postDataJSON());
      return reply({ registrationCompleted: true });
    }
    const path = url.pathname.replace("/api/onboarding/", "") as Path;
    if (path in defaults) {
      const body = route.request().postDataJSON() as Body;
      calls.push({ path, body });
      const { status = 200, data, raw } = handlers[path](body);
      if (raw !== undefined) return route.fulfill({ status, contentType: "text/event-stream", body: raw }).catch(() => undefined);
      return reply(data, status);
    }
    if (url.pathname === "/api/profile/complete-onboarding") {
      completions.push(route.request().postDataJSON());
      return reply(completionStatus === 200 ? { onboardingCompleted: true } : { message: "Mock save failure" }, completionStatus);
    }
    if (url.pathname === "/api/inbox/refresh") {
      refreshes.push(route.request().postDataJSON());
      return refreshAdmission === 202 ? reply({ jobId: "refresh-job", status: "queued" }, 202) : reply({ message: "Refresh unavailable" }, refreshAdmission);
    }
    if (url.pathname === "/api/inbox/refresh/refresh-job") return reply(refreshJob);
    if (url.pathname === "/api/search/news/save") {
      saves.push(route.request().postDataJSON());
      return savesFail ? reply({ message: "Couldn't save" }, 500) : reply({ id: "saved-story", status: "saved", articleUrl: "https://news.google.com/rss/articles/outage-saved" }, 201);
    }
    errors.push(`Unexpected request: ${url.pathname}`);
    return reply({ message: "Unmocked request" }, 500);
  });
  page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
});

afterEach(async () => {
  await context?.close();
  expect(errors, errors.join("\n")).toEqual([]);
});

const chip = (name: string) => page.getByRole("button", { name, exact: true });
const pundit = () => page.getByRole("region", { name: "Pundit" });
const setup = () => page.getByRole("region", { name: "Your setup" });
const section = (name: string) => setup().getByRole("region", { name });
const card = () => page.getByRole("region", { name: "What the agent understood" });

async function say(text: string) {
  await page.getByRole("textbox", { name: "Message Pundit" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

/** The step-by-step workspace, for people who pick everything themselves. */
async function openWorkspace(query = "") {
  await page.goto(`${origin}/onboarding${query}`);
  await page.getByRole("button", { name: "I'd rather choose each source myself", exact: true }).click();
  await browserExpect(pundit()).toContainText("Hi, I'm Pundit.");
}

async function start() {
  await openWorkspace();
  await say(`  ${focus}  `);
  await browserExpect(card().getByRole("textbox", { name: "Role", exact: true })).toHaveValue("Platform engineer");
}

async function buildSetup() {
  await chip("Build my setup").click();
  await browserExpect(pundit()).toContainText("I picked reliability-focused trade press.");
  await browserExpect(pundit()).toContainText("People named in recent cloud news.");
}

describe("talking to Pundit", () => {
  it("starts a conversation and shows an editable summary of what Pundit understood", async () => {
    await start();
    await browserExpect(pundit().getByRole("list", { name: "Conversation" })).toContainText(focus);
    expect(sent("understand")).toEqual([{ focusDescription: focus, industry: "technology-saas" }]);
    await card().getByRole("textbox", { name: "Role", exact: true }).fill("SRE manager");
    await card().getByRole("button", { name: "Remove focus area Kubernetes", exact: true }).click();
    await card().getByLabel("Add a focus area").fill("Observability");
    await card().getByRole("button", { name: "Add focus area", exact: true }).click();
    await buildSetup();
    expect(sent("agent")[0]).toEqual({
      focusDescription: focus, industry: "technology-saas", searchEdition: "en-IN",
      understanding: { role: "SRE manager", industry: "Cloud infrastructure", focusAreas: ["Site reliability", "Observability"], region: "India", audience: "Engineering leaders" },
      publications: [], topics: [], exclude: [], steps: ["publications", "topics", "people"],
    });
  });

  it("asks one question for a vague focus and takes the answer from a quick reply or the composer", async () => {
    handlers.understand = body => body.clarification
      ? { data: { ...understanding, region: (body.clarification as { answer: string }).answer } }
      : { data: { ...understanding, region: null, question: { text: "Which region do you mainly cover?", options: ["India", "Global"] } } };
    await openWorkspace();
    await say(focus);
    await browserExpect(card()).toContainText("Which region do you mainly cover?");
    await say("Asia-Pacific");
    await browserExpect(card().getByRole("textbox", { name: "Region", exact: true })).toHaveValue("Asia-Pacific");
    expect(sent("understand")[1]).toEqual({ focusDescription: focus, industry: "technology-saas", clarification: { question: "Which region do you mainly cover?", answer: "Asia-Pacific" } });
  });

  it("asks for more when the first message is too short to work with", async () => {
    await openWorkspace();
    await say("SRE");
    await browserExpect(pundit()).toContainText("Could you tell me a bit more");
    expect(sent("understand")).toEqual([]);
  });
});

describe("Pundit builds your setup", () => {
  it("opens the setup automatically on mobile", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await start();
    await buildSetup();
    await browserExpect(page.getByRole("tab", { name: /Your setup/ })).toHaveAttribute("aria-selected", "true");
    await browserExpect(section("Topics")).toBeVisible();
  });

  it("fills every section live with reasons and evidence, shows its progress and notes, and has no static lists", async () => {
    await start(); await buildSetup();
    const progress = pundit().getByRole("list", { name: "Pundit's progress" });
    await browserExpect(progress).toContainText("Picked 2 sources");
    await browserExpect(progress).toContainText("Picked 1 topic");
    await browserExpect(section("Sources").getByRole("button", { name: "Remove source Cloud Weekly", exact: true })).toContainText("Covers cloud reliability");
    await browserExpect(section("Sources").getByRole("button", { name: "Remove source Cloud Weekly", exact: true })).toContainText("3 recent articles");
    await browserExpect(section("Sources").getByRole("button", { name: "Select source Infra Daily", exact: true })).toBeVisible();
    await browserExpect(section("Topics").getByRole("button", { name: "Remove topic Incident response", exact: true })).toBeVisible();
    await browserExpect(section("People and companies").getByRole("button", { name: "Remove leader Ana Rao", exact: true })).toBeVisible();
    await browserExpect(section("People and companies").getByRole("button", { name: "Select leader Jane Leader", exact: true })).toContainText("AI suggestion");
    await browserExpect(pundit().getByRole("button", { name: "More India-focused", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: /^Select source (TechCrunch|The Verge|Wired)$/ })).toHaveCount(0);
    await pundit().getByText("Show what I did").click();
    await browserExpect(pundit()).toContainText("Searching Google News for topics");
  });

  it("shows the headlines behind a source", async () => {
    await start(); await buildSetup();
    await section("Sources").getByRole("button", { name: "Why Cloud Weekly?", exact: true }).click();
    await browserExpect(section("Sources").getByRole("list", { name: "Headlines behind Cloud Weekly" })).toContainText("Chaos days at scale");
  });

  it("steers with a suggested request or the composer, keeping the user's picks and never re-adding removals", async () => {
    handlers.agent = body => body.instruction === "More India-focused" ? { raw: sse([
      { type: "progress", step: "publications", message: "Searching for India news" },
      { type: "result", step: "publications", grounded: true, note: "I focused on Indian outlets.", picks: ["India Cloud Times", "SRE Digest"], followUps: [], items: [
        { name: "India Cloud Times", url: "https://ict.invalid/", reason: "Indian cloud news" }, { name: "SRE Digest", url: null, reason: "" }, { name: "Cloud Weekly", url: "https://cloudweekly.invalid/", reason: "" },
      ] }, { type: "done" }]) } : defaults.agent(body);
    await start(); await buildSetup();
    await section("Sources").getByRole("button", { name: "Remove source SRE Digest", exact: true }).click();
    await section("Sources").getByRole("button", { name: "Select source Infra Daily", exact: true }).click();
    await pundit().getByRole("button", { name: "More India-focused", exact: true }).click();
    await browserExpect(pundit()).toContainText("I focused on Indian outlets.");
    await browserExpect(section("Sources").getByRole("button", { name: "Remove source Infra Daily", exact: true })).toBeVisible();
    await browserExpect(section("Sources").getByRole("button", { name: "Remove source India Cloud Times", exact: true })).toBeVisible();
    await browserExpect(section("Sources").getByRole("button", { name: "Select source Cloud Weekly", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: /source SRE Digest$/ })).toHaveCount(0);
    expect(sent("agent")[1]).toMatchObject({ steps: ["publications"], instruction: "More India-focused", exclude: ["SRE Digest"] });
    await section("Topics").getByRole("button", { name: "Select topic Chaos engineering", exact: true }).click();
    await browserExpect(page.getByRole("radio", { name: /^Topics/ })).toHaveAttribute("aria-checked", "true");
    await say("fewer event topics");
    await browserExpect(pundit().getByRole("list", { name: "Conversation" })).toContainText("fewer event topics");
    await browserExpect.poll(() => sent("agent").length).toBe(3);
    expect(sent("agent")[2]).toMatchObject({ steps: ["topics"], instruction: "fewer event topics" });
  });

  it("adds more like the user's picks", async () => {
    await start(); await buildSetup();
    await section("Sources").getByRole("button", { name: "Select source Infra Daily", exact: true }).click();
    await browserExpect(section("Sources")).toContainText("1 new suggestion based on your picks");
    await browserExpect(section("Sources").getByRole("button", { name: "Select source Ops Weekly", exact: true })).toBeVisible();
  });

  it("says when the AI is busy and tries later failed steps again together", async () => {
    let first = true;
    handlers.agent = body => {
      if (!first) return defaults.agent(body);
      first = false;
      return { raw: sse([{ type: "result", ...sources },
        { type: "error", step: "topics", code: "ai_quota", retryAfterSeconds: 60 }, { type: "error", step: "people", code: "ai_quota", retryAfterSeconds: 60 }, { type: "done" }]) };
    };
    await start();
    await chip("Build my setup").click();
    await browserExpect(section("Topics").getByRole("alert")).toContainText("The AI service is busy right now. Try again in about a minute.");
    await browserExpect(pundit()).toContainText("The AI service is busy right now.");
    await section("Topics").getByRole("button", { name: "Try again", exact: true }).click();
    await browserExpect(section("Topics").getByRole("button", { name: "Remove topic Incident response", exact: true })).toBeVisible();
    await browserExpect(section("People and companies").getByRole("button", { name: "Remove leader Ana Rao", exact: true })).toBeVisible();
    expect(sent("agent")[1]).toMatchObject({ steps: ["topics", "people"] });
  });
});

describe("setting up manually", () => {
  it("adds the user's own entries, refuses a bad website, and lets Pundit take over", async () => {
    await start();
    await chip("Set up manually").click();
    await section("Sources").getByLabel("Source name").fill("My Blog");
    await section("Sources").getByLabel("Source website (optional)").fill("myblog.test/news");
    await section("Sources").getByRole("button", { name: "Add source", exact: true }).click();
    await browserExpect(section("Sources").getByRole("list", { name: "Selected publication URLs" })).toContainText("My Blog: https://myblog.test/news — Unverified URL");
    await section("Sources").getByLabel("Source name").fill("Bad Site");
    await section("Sources").getByLabel("Source website (optional)").fill("not a website!");
    await section("Sources").getByRole("button", { name: "Add source", exact: true }).click();
    await browserExpect(section("Sources").getByText("Enter a valid website, or leave it empty.", { exact: true })).toBeVisible();
    await section("Topics").getByLabel("Custom topic").fill("Platform engineering");
    await section("Topics").getByTestId("button-add-keyword").click();
    await section("People and companies").getByLabel("Custom leader").fill("Kelsey Hightower");
    await section("People and companies").getByTestId("button-add-influencer").click();
    await section("People and companies").getByLabel("Custom company").fill("HashiCorp");
    await section("People and companies").getByTestId("button-add-company").click();
    expect(sent("agent")).toEqual([]);
    await pundit().getByRole("button", { name: "Let Pundit help", exact: true }).click();
    await browserExpect(section("Topics").getByRole("button", { name: "Remove topic Incident response", exact: true })).toBeVisible();
    await browserExpect(section("Topics").getByRole("button", { name: "Remove topic Platform engineering", exact: true })).toBeVisible();
    expect(sent("agent")[0]).toMatchObject({ steps: ["publications", "topics", "people"], topics: ["Platform engineering"], publications: [{ name: "My Blog", url: "https://myblog.test/news" }] });
  });

  it("needs one topic, company or person to finish, so Discover has something to search for, and adds no hidden defaults", async () => {
    await start();
    // A focus alone (or an agent step that failed) would leave Discover empty.
    await browserExpect(chip("Finish setup")).toBeDisabled();
    await browserExpect(setup().getByText("Pick at least one topic, company or person to finish.", { exact: true })).toBeVisible();
    await chip("Set up manually").click();
    await section("Topics").getByLabel("Custom topic").fill("Platform engineering");
    await section("Topics").getByTestId("button-add-keyword").click();
    await browserExpect(chip("Finish setup")).toBeEnabled();
    await browserExpect(setup().getByText("Pick at least one topic, company or person to finish.", { exact: true })).toHaveCount(0);
    await chip("Finish setup").click();
    await browserExpect(page.getByRole("heading", { name: "Your Discover is ready" })).toBeVisible();
    expect(sent("agent")).toEqual([]);
    // The news region setup searched with is saved too (user testing: Discover stayed on English (US)).
    expect(completions).toEqual([{ focusDescription: focus, publications: [], keywords: [{ keyword: "Platform engineering", weight: 0.7 }], influencers: [], companies: [], searchEdition: expect.any(String) }]);
  });
});

describe("finishing", () => {
  it("guides the real chat and setup, and does not advance when saving fails", async () => {
    await openWorkspace("?tour=1");
    const tour = page.getByTestId("dialog-app-tour");
    await browserExpect(tour).toContainText("Start by talking to Pundit");
    await say(focus);
    await browserExpect(tour).toContainText("Done. Select Next to continue.");
    await tour.getByRole("button", { name: "Next", exact: true }).click();
    await browserExpect(tour).toContainText("Check what Pundit understood");
    await buildSetup();
    await browserExpect(tour).toContainText("Done. Select Next to continue.");
    await tour.getByRole("button", { name: "Next", exact: true }).click();
    await browserExpect(tour).toContainText("Review your curated setup");
    await browserExpect(tour).not.toContainText("Done. Select Next to continue.");
    completionStatus = 500;
    await chip("Finish setup").click();
    await browserExpect(page.getByText("Something went wrong", { exact: true })).toBeVisible();
    await browserExpect(tour).toContainText("Review your curated setup");
    completionStatus = 200;
    await chip("Finish setup").click();
    await browserExpect(page.getByRole("heading", { name: "Your Discover is ready" })).toBeVisible();
    await browserExpect(tour).toContainText("Done. Select Next to continue.");
    const progress = await page.evaluate(() => JSON.parse(localStorage.getItem("tsp-app-tour:v3:fixture-user:workspace")!));
    expect(progress).toMatchObject({ step: 2, ready: true, completed: false, dismissed: false });
    await tour.getByRole("button", { name: "Next", exact: true }).click();
    await browserExpect(page).toHaveURL(`${origin}/dashboard/settings?tab=integrations`);
  });

  it("starts the first Discover refresh once the setup is saved, not before", async () => {
    await start(); await buildSetup();
    completionStatus = 500;
    await chip("Finish setup").click();
    await browserExpect(page.getByText("Something went wrong", { exact: true })).toBeVisible();
    expect(refreshes).toEqual([]);
    completionStatus = 200;
    await chip("Finish setup").click();
    await browserExpect(page.getByRole("heading", { name: "Your Discover is ready" })).toBeVisible();
    await browserExpect.poll(() => refreshes.length).toBe(1);
    expect(refreshes[0]).toMatchObject({ autoRefresh: false });
  });

  it("saves URLs and weights, shows today's headlines, and Write a post opens Create with the story", async () => {
    await start(); await buildSetup();
    await section("Topics").getByRole("button", { name: "Select topic Chaos engineering", exact: true }).click();
    completionStatus = 500;
    await chip("Finish setup").click();
    await browserExpect(page.getByText("Something went wrong", { exact: true })).toBeVisible();
    await browserExpect(section("Sources").getByRole("button", { name: "Remove source Cloud Weekly", exact: true })).toBeVisible();
    completionStatus = 200;
    await chip("Finish setup").click();
    await browserExpect(page.getByRole("heading", { name: "Your Discover is ready" })).toBeVisible();
    expect(completions[1]).toEqual({
      focusDescription: focus, publications: ["Cloud Weekly", "SRE Digest"],
      publicationCandidates: [{ name: "Cloud Weekly", url: "https://cloudweekly.invalid/" }],
      keywords: [{ keyword: "Incident response", weight: 0.9 }, { keyword: "Chaos engineering", weight: 0.6 }],
      influencers: ["Ana Rao"], companies: ["Acme Cloud"], searchEdition: expect.any(String),
    });
    await browserExpect(pundit()).toContainText("All set.");
    const story = page.getByRole("region", { name: "Discover preview" }).getByRole("link", { name: "Outage lessons from 2026" });
    await browserExpect(story).toHaveAttribute("href", "https://news.google.com/rss/articles/outage");
    await page.getByRole("button", { name: "Write a post about Outage lessons from 2026", exact: true }).click();
    await browserExpect(page).toHaveURL(`${origin}/dashboard/create`);
    // Saved first, so Pundit can write from the headline even if the page can't be read.
    expect(saves).toEqual([{ url: "https://news.google.com/rss/articles/outage", title: "Outage lessons from 2026", source: "Cloud Weekly", publishedAt: "2026-09-22T10:00:00.000Z" }]);
    expect(await page.evaluate(() => window.history.state?.createFromUrl)).toBe("https://news.google.com/rss/articles/outage-saved");
  });
});

const message = () => page.getByRole("textbox", { name: "Message Pundit" });
const setMeUp = () => page.getByRole("button", { name: "Set me up", exact: true });
const progressList = () => page.getByRole("list", { name: "Pundit's progress" });
const working = () => page.getByRole("region", { name: "Pundit is setting you up" });
const question = () => page.getByRole("heading", { level: 1, name: "What do you do?", exact: true });
const workspace = () => page.getByRole("heading", { name: "Dashboard fixture" });
const step = (index: number) => progressList().getByRole("listitem").nth(index);
/** Holds quick setup's response until release(), to look at the screen while Pundit works. */
async function holdQuickSetup() {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await context.route("**/api/onboarding/quick-setup", async route => {
    calls.push({ path: "quick-setup", body: route.request().postDataJSON() });
    await held;
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: quickStream() }).catch(() => undefined);
  });
  return () => release();
}

// Each run waits for the first refresh poll (1.5 s) before the workspace opens.
describe("one-click setup", { timeout: 15_000 }, () => {
  it("sets everything up from one answer and opens the workspace: no review step and no result screen", async () => {
    await page.goto(`${origin}/onboarding`);
    await browserExpect(question()).toBeVisible();
    await message().fill(`  ${focus}  `);
    await setMeUp().click();
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page).toHaveURL(`${origin}/dashboard`);
    await browserExpect(page.getByText("Your feed is set up", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("3 new stories are waiting for you.", { exact: true })).toBeVisible();
    expect(sent("quick-setup")).toEqual([{ focusDescription: focus, industry: "technology-saas", searchEdition: "en-IN" }]);
    // The server saved it; the browser never sends a separate completion.
    expect(completions).toEqual([]);
    // Discover starts filling at once, so the first stories arrive in the workspace.
    await browserExpect.poll(() => refreshes.length).toBe(1);
    expect(sent("understand")).toEqual([]);
    expect(sent("agent")).toEqual([]);
  });

  it("shows what Pundit understood and found while it works", async () => {
    const release = await holdQuickSetup();
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await message().press("Enter");
    await browserExpect(working()).toContainText(`Setting up from what you wrote: “${focus}”`);
    await browserExpect(step(0)).toContainText("Understanding what you do, in progress");
    release();
    await browserExpect(workspace()).toBeVisible();
  });

  it("starts from an example without sending it, and needs a full sentence", async () => {
    await page.goto(`${origin}/onboarding`);
    await browserExpect(setMeUp()).toBeDisabled();
    await message().fill("SRE");
    await browserExpect(page.getByText("Add a little more. A full sentence helps Pundit find the right news.")).toBeVisible();
    await browserExpect(setMeUp()).toBeDisabled();
    await page.getByRole("button", { name: "Founder, B2B SaaS", exact: true }).click();
    await browserExpect(message()).toHaveValue("I'm the founder of a B2B SaaS startup, writing for CTOs and engineering leaders.");
    await browserExpect(message()).toBeFocused();
    expect(sent("quick-setup")).toEqual([]);
    await browserExpect(setMeUp()).toBeEnabled();
  });

  it("opens the tour's first step clear of the message box, the examples and Set me up", async () => {
    await page.goto(`${origin}/onboarding?tour=1`);
    const tour = page.getByTestId("dialog-app-tour");
    await browserExpect(tour).toContainText("Start by talking to Pundit");
    const controls = [message(), ...["Founder, B2B SaaS", "Fintech marketing", "Healthcare consultant", "Climate investor"]
      .map(name => page.getByRole("button", { name, exact: true })), setMeUp()];
    const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    await browserExpect.poll(async () => {
      const guide = await tour.boundingBox();
      // Radix keeps the popover off screen until it has been placed.
      if (!guide || guide.y < 0) return "not placed yet";
      const boxes = await Promise.all(controls.map(control => control.boundingBox()));
      return boxes.some(box => !box || overlaps(guide, box)) ? "covers a control" : "clear";
    }, { timeout: 3000 }).toBe("clear");
  });

  it("asks one question only when the description is vague, then builds from the answer or a skip", async () => {
    handlers["quick-setup"] = body => body.clarification || body.skipQuestion ? { raw: quickStream() } : { raw: sse([
      { type: "understanding", understanding: { ...summary, region: null } },
      { type: "question", question: { text: "Which region do you mainly cover?", options: ["India", "Global"] } }, { type: "done" },
    ]) };
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    const pundit = page.getByRole("region", { name: "Pundit's question" });
    await browserExpect(pundit).toContainText("Which region do you mainly cover?");
    await pundit.getByRole("button", { name: "India", exact: true }).click();
    await browserExpect(workspace()).toBeVisible();
    expect(sent("quick-setup")[1]).toEqual({ focusDescription: focus, industry: "technology-saas", searchEdition: "en-IN",
      clarification: { question: "Which region do you mainly cover?", answer: "India" } });

    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await page.getByRole("button", { name: "Skip, just set me up", exact: true }).click();
    await browserExpect(workspace()).toBeVisible();
    expect(sent("quick-setup")[3]).toMatchObject({ skipQuestion: true });
  });

  it("says when part of the setup came from the user's own words", async () => {
    handlers["quick-setup"] = () => ({ raw: quickStream(true) });
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page.getByRole("region", { name: /^Notifications/ })).toContainText("Some picks came straight from your words.");
  });

  it("offers Try again and the manual path when the setup can't be saved", async () => {
    let attempts = 0;
    handlers["quick-setup"] = () => ++attempts === 1
      ? { raw: sse([{ type: "result", ...sources }, { type: "error", step: null, code: "save_failed" }, { type: "done" }]) }
      : { raw: quickStream() };
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(page.getByRole("alert")).toContainText("couldn't save them just now");
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await browserExpect(workspace()).toBeVisible();
    expect(refreshes).toHaveLength(1);
  });

  it("says so when the user has asked too often, and the manual path still works", async () => {
    handlers["quick-setup"] = () => ({ status: 429, data: { message: "Too many requests" } });
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(page.getByRole("alert")).toContainText("You've asked Pundit a lot in the last hour.");
    await page.getByRole("button", { name: "Set up manually", exact: true }).click();
    await browserExpect(pundit()).toContainText("Hi, I'm Pundit.");
  });

  it("goes back to the question with the description kept", async () => {
    handlers["quick-setup"] = () => ({ raw: sse([{ type: "understanding", understanding: summary },
      { type: "question", question: { text: "Which region do you mainly cover?", options: ["India", "Global"] } }, { type: "done" }]) });
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await working().getByRole("button", { name: "Change", exact: true }).click();
    await browserExpect(message()).toHaveValue(focus);
  });

  it("closes the guide when Pundit saves the setup, instead of popping it up over the workspace later", async () => {
    await page.goto(`${origin}/onboarding?tour=1`);
    const tour = page.getByTestId("dialog-app-tour");
    await browserExpect(tour).toContainText("Start by talking to Pundit");
    await message().fill(focus);
    await message().press("Enter");
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(tour).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tsp-app-tour:v3:fixture-user:workspace")!))).toMatchObject({ step: 3, dismissed: true });
  });

  it("fits a 320 px phone without horizontal scroll", async () => {
    await page.setViewportSize({ width: 320, height: 700 });
    const release = await holdQuickSetup();
    await page.goto(`${origin}/onboarding`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(working()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    release();
    await browserExpect(workspace()).toBeVisible();
  });

  it("ticks each step as its real event arrives, and opens the workspace once the first stories are in", async () => {
    refreshJob = refreshChecking;
    const release = await holdQuickSetup();
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    // Before the server answers, only the first step is under way.
    await browserExpect(step(0)).toContainText("Understanding what you do, in progress");
    await browserExpect(step(1)).toContainText("Picking sources, waiting");
    await browserExpect(step(3)).toContainText("Finding your first stories, waiting");
    await browserExpect(progressList().locator('[aria-current="step"]')).toHaveCount(1);
    release();
    // Saved: the first three ticked from their results, the fourth follows the real refresh.
    await browserExpect(step(0)).toContainText("Understanding what you do, done");
    await browserExpect(step(0)).toContainText("Platform engineer · Cloud infrastructure · India · for Engineering leaders");
    await browserExpect(step(1)).toContainText("Picking sources, done");
    await browserExpect(step(1)).toContainText("2 sources: Cloud Weekly, SRE Digest");
    await browserExpect(step(2)).toContainText("Choosing topics and people, done");
    await browserExpect(step(2)).toContainText("Incident response · 2 people and companies");
    await browserExpect(step(3)).toContainText("Finding your first stories, in progress");
    await browserExpect(step(3)).toContainText("Checked 12 articles so far");
    await browserExpect(working().getByRole("button", { name: "Change", exact: true })).toHaveCount(0);
    await browserExpect(workspace()).toHaveCount(0);
    refreshJob = refreshFound;
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page.getByText("3 new stories are waiting for you.", { exact: true })).toBeVisible();
  });

  it("never holds the workspace back: Open my workspace now, or 20 seconds at most", async () => {
    refreshJob = refreshChecking;
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(step(3)).toContainText("Checked 12 articles so far");
    await page.getByRole("button", { name: "Open my workspace now", exact: true }).click();
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page.getByText("Pundit is still finding your first stories.", { exact: true })).toBeVisible();

    await page.clock.install();
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(step(3)).toContainText("Checked 12 articles so far");
    // The count shows after the first poll, 1.5 s after the save: 17 s more is still inside the 20 s.
    await page.clock.fastForward(17_000);
    await browserExpect(workspace()).toHaveCount(0);
    await browserExpect(step(3)).toContainText("Finding your first stories, in progress");
    await page.clock.fastForward(2_000);
    await browserExpect(workspace()).toBeVisible();
  });

  it("opens the workspace at once when there is nothing to wait for", async () => {
    refreshAdmission = 503;
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page.getByText("New stories will appear as the news comes in.", { exact: true })).toBeVisible();
  });
});

// The visitor typed what they do in the home page's box, then signed up: setup starts from it.
const sentence = "I write about cloud reliability for engineering leaders in India.";
const KEY = "tsp:pending-focus";
/** Does what the home page does with its box, from a neutral page of the fixture. */
async function rememberSentence(text = sentence, ageMs = 0) {
  await page.goto(`${origin}/home-fixture`);
  expect(await page.evaluate(([focus, age]) => (window as any).rememberPendingFocus(focus, localStorage, Date.now() - age), [text, ageMs] as const)).toBe(true);
}
const stored = () => page.evaluate(key => localStorage.getItem(key), KEY);
/** Mount setup with the account already loaded, as the app's gate does. */
const accountLoaded = (onboardingStatus = "not-started") => page.addInitScript(loaded => { (window as any).__accountLoaded = loaded; },
  { me: { id: "fixture-user", industry: "technology-saas", country: "India" }, profile: { onboardingStatus } });

describe("setup from the home page's sentence", { timeout: 15_000 }, () => {
  it("starts setup from it with one request and no second question, then opens the workspace", async () => {
    refreshJob = refreshChecking;
    await accountLoaded();
    await rememberSentence();
    const release = await holdQuickSetup();
    await page.goto(`${origin}/onboarding`);
    await browserExpect(working()).toContainText(`Setting up from what you wrote: “${sentence}”`);
    await browserExpect(working().getByRole("button", { name: "Change", exact: true })).toBeVisible();
    await browserExpect(question()).toHaveCount(0);
    // Used once: a reload or another tab asks instead of starting again.
    await browserExpect.poll(stored).toBeNull();
    release();
    // Saved and waiting for the first stories: still the same sentence on screen, even though the
    // setup state was reloaded meanwhile (this fixture's profile still says setup isn't done).
    await browserExpect(step(3)).toContainText("Checked 12 articles so far");
    await browserExpect(working()).toContainText(`Setting up from what you wrote: “${sentence}”`);
    refreshJob = refreshFound;
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page).toHaveURL(`${origin}/dashboard`);
    // React's development double-mount (the fixture runs in StrictMode) still sends exactly one request.
    expect(sent("quick-setup")).toEqual([{ focusDescription: sentence, industry: "technology-saas", searchEdition: "en-IN", skipQuestion: true }]);
    await browserExpect.poll(() => refreshes.length).toBe(1);
    expect(completions).toEqual([]);
  });

  it("asks as usual when nothing was saved, or what was saved is too old or too short", async () => {
    await page.goto(`${origin}/onboarding`);
    await browserExpect(question()).toBeVisible();
    await browserExpect(message()).toHaveValue("");

    await rememberSentence(sentence, 3 * 60 * 60_000);
    await page.goto(`${origin}/onboarding`);
    await browserExpect(question()).toBeVisible();
    await browserExpect(message()).toHaveValue("");
    await browserExpect.poll(stored).toBeNull();

    await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ focus: "SRE", at: Date.now() })), KEY);
    await page.goto(`${origin}/onboarding`);
    await browserExpect(question()).toBeVisible();
    await page.waitForTimeout(300);
    expect(sent("quick-setup")).toEqual([]);
  });

  it("drops the sentence without starting anything when setup is already done", async () => {
    profileStatus = "completed";
    await accountLoaded("completed");
    await rememberSentence();
    await page.goto(`${origin}/onboarding`);
    await browserExpect.poll(stored).toBeNull();
    await page.waitForTimeout(300);
    expect(sent("quick-setup")).toEqual([]);
    await browserExpect(working()).toHaveCount(0);
  });

  it("keeps the sentence editable when Pundit can't set up, and tries again or sends the edited one", async () => {
    handlers["quick-setup"] = body => body.focusDescription === sentence
      ? { raw: sse([{ type: "progress", step: null, message: "Reading what you do…" }, { type: "error", step: null, code: "ai_unavailable" }, { type: "done" }]) }
      : { raw: quickStream() };
    await rememberSentence();
    await page.goto(`${origin}/onboarding`);
    await browserExpect(page.getByRole("alert")).toContainText("Pundit stopped before finishing your setup.");
    await browserExpect(working()).toContainText(sentence);
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await browserExpect.poll(() => sent("quick-setup").length).toBe(2);
    expect(sent("quick-setup")[1]).toEqual({ focusDescription: sentence, industry: "technology-saas", searchEdition: "en-IN", skipQuestion: true });
    await browserExpect(page.getByRole("alert")).toBeVisible();
    await working().getByRole("button", { name: "Change", exact: true }).click();
    await browserExpect(message()).toHaveValue(sentence);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(workspace()).toBeVisible();
    expect(sent("quick-setup")[2]).toEqual({ focusDescription: focus, industry: "technology-saas", searchEdition: "en-IN" });
  });

  it("starts setup from it after an email sign-up, once the verification link has finished the account", async () => {
    // The verification link opens /complete-registration (often in a new tab); the app's gate then shows setup on /dashboard.
    await page.addInitScript(() => { (window as any).__setupAtDashboard = true; });
    await rememberSentence();
    await page.goto(`${origin}/complete-registration`);
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page).toHaveURL(`${origin}/dashboard`);
    expect(registrations).toEqual([expect.objectContaining({ firstName: "Fixture", lastName: "User" })]);
    expect(sent("quick-setup")).toEqual([{ focusDescription: sentence, industry: "technology-saas", searchEdition: "en-IN", skipQuestion: true }]);
    expect(await stored()).toBeNull();
  });
});

describe("one-click setup without article sourcing", { timeout: 15_000 }, () => {
  // The server sends only the summary and the save: no news search, sources or people.
  const keywordStream = () => sse([
    { type: "progress", step: null, message: "Reading what you do…" },
    { type: "understanding", understanding: summary },
    { type: "progress", step: null, message: "Choosing your keywords from what you wrote…" },
    { type: "saved", setup: { ...quickSaved, publications: [], influencers: [], companies: [] }, degraded: false }, { type: "done" },
  ]);
  beforeEach(() => { articleSourcing = false; handlers["quick-setup"] = () => ({ raw: keywordStream() }); });

  it("talks about writing, not a news feed, and offers no source picking", async () => {
    await page.goto(`${origin}/onboarding`);
    await browserExpect(question()).toBeVisible();
    await browserExpect(page.getByText("I'm Pundit. I'll set up your writing.")).toBeVisible();
    await browserExpect(page.getByText(/news feed/)).toHaveCount(0);
    await browserExpect(page.getByRole("button", { name: "I'd rather choose each source myself" })).toHaveCount(0);
  });

  it("picks keywords, starts no story search and opens Compose with a writing prompt", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await context.route("**/api/onboarding/quick-setup", async route => {
      calls.push({ path: "quick-setup", body: route.request().postDataJSON() });
      await held;
      await route.fulfill({ status: 200, contentType: "text/event-stream", body: keywordStream() }).catch(() => undefined);
    });
    await page.goto(`${origin}/onboarding`);
    await message().fill(focus);
    await setMeUp().click();
    await browserExpect(working().getByRole("heading", { name: "Setting up your writing" })).toBeVisible();
    await browserExpect(working().getByText("Compose opens as soon as your keywords are picked.")).toBeVisible();
    await browserExpect(working().getByText("Finding your first stories")).toHaveCount(0);
    await browserExpect(working().getByText("Picking sources")).toHaveCount(0);
    await browserExpect(working().getByText("Choosing your keywords")).toBeVisible();
    release();
    await browserExpect(workspace()).toBeVisible();
    await browserExpect(page).toHaveURL(`${origin}/dashboard?compose=1`);
    await browserExpect(page.getByText("You're set up", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Pick a keyword and write your first post.", { exact: true })).toBeVisible();
    expect(refreshes).toEqual([]);
  });
});
