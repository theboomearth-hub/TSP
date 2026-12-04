/**
 * Captures the product screenshots shown on the home page ("Everything from idea to post.").
 *
 *   1. Start the dev app (signed in automatically as the local dev user, inbox layout on):
 *        npm run dev            # serves http://localhost:4300
 *   2. In another terminal:
 *        npx tsx script/capture-product-shots.ts
 *      Options: --base <url> (default http://localhost:4300), --preview <dir> to also keep the full-page
 *      PNGs and crops for checking by eye.
 *
 * Writes client/src/assets/product/<name>-{640,960,1280}.webp with cwebp (Homebrew: brew install webp).
 *
 * Every response the shots depend on is SAMPLE data defined below: no real customer data and no real
 * brand or person names (the outlets are the generic ones the home page demo uses). Nothing reaches
 * the dev server's database: every POST, PATCH, PUT and DELETE is answered here, and no AI call is made
 * (the draft text is typed into the composer, not generated).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page, type Route } from "@playwright/test";
import { TONE_CATALOG } from "../shared/editorial";

const args = process.argv.slice(2);
const option = (name: string) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const BASE = option("--base") ?? "http://localhost:4300";
const PREVIEW = option("--preview");
const OUT = path.resolve("client/src/assets/product");
const WIDTHS = [640, 960, 1280];
const CWEBP = ["/opt/homebrew/bin/cwebp", "/usr/local/bin/cwebp", "cwebp"].find(bin => { try { execFileSync(bin, ["-version"], { stdio: "ignore" }); return true; } catch { return false; } });

// ---------------------------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------------------------
const now = Date.now();
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const iso = (date: Date) => date.toISOString();
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const inDays = (days: number, hour = 9) => { const date = new Date(now); date.setUTCHours(hour, 0, 0, 0); date.setUTCDate(date.getUTCDate() + days); return date; };

const STORIES = [
  { id: "sample-story-1", source: "Marketing trade press", hours: 2, topic: "Retail media", headline: "Brands shift more budget into retail media",
    summary: "Advertisers are moving spend toward retailer ad networks that can tie an ad to a sale, according to the report." },
  { id: "sample-story-2", source: "Business press", hours: 4, topic: "Retail media", headline: "Agencies rebuild teams around first-party data",
    summary: "Agencies are hiring analysts and data engineers as clients ask for planning based on their own customer data." },
  { id: "sample-story-3", source: "Media news", hours: 6, topic: "Streaming", headline: "Streaming services add cheaper ad-supported plans",
    summary: "More streaming services now offer a lower-priced plan with ads, opening new inventory for brand advertisers." },
  { id: "sample-story-4", source: "Tech news", hours: 9, topic: "Ad tech", headline: "Ad platforms test AI tools that write and size creative",
    summary: "Several ad platforms are piloting tools that produce ad variations for each placement from a single brief." },
].map(story => ({
  id: story.id, headline: story.headline, status: "active", summary: story.summary, source: story.source,
  matchedKeywords: [story.topic], relevanceReason: `Matches your topic ${story.topic}.`, articleUrl: `https://example.com/${story.id}`,
  relevanceScore: "0.8", rankingScore: "0.8", publishedAt: hoursAgo(story.hours), discoveredAt: hoursAgo(story.hours - 1),
  readAt: null, createdAt: hoursAgo(story.hours - 1),
}));

const DETAIL = { summary: null, basis: "article", keyFacts: [
  "Retailer ad networks report sales for each campaign.",
  "Budgets are moving from upper-funnel channels.",
] };

const DRAFT_TEXT = [
  "Retail media keeps growing for one reason: it shows what sold, not just what was seen.",
  "That's a high bar for every other channel in your plan.",
  "Before you move budget, ask which of your channels can offer the same proof.",
].join("\n\n");

const IDEA_TITLES = [
  "Myth vs reality: retail media",
  "What changed in pricing this year",
  "A question for CMOs",
  "Three numbers to watch in Q1",
  "What I'd tell a new brand manager",
  "Where first-party data still falls short",
  "The ad format nobody is measuring",
  "One lesson from this year's launches",
];
const idea = (title: string, index: number) => ({
  id: `sample-idea-${index + 1}`, kind: index % 3 === 0 ? "signal" : "pillar", pillar: index % 2 ? "Retail media" : "Brand marketing",
  title, angle: "Share your view with one concrete example.", why: "Fits your topics and recent news.", score: 0.8 - index * 0.02, state: null,
});
const IDEAS = { ideas: IDEA_TITLES.map(idea), states: {}, hasStrategy: true, generatedAt: hoursAgo(1) };

const PLAN_DAYS = [3, 5, 7, 10, 12, 14, 17, 19];
const PLAN = {
  timezone: "UTC", from: dayKey(inDays(0)), to: dayKey(inDays(30)), days: 30, postsPerWeek: 3, hasStrategy: true, states: {},
  entries: PLAN_DAYS.map((days, index) => ({
    key: `slot:${iso(inDays(days))}`, date: dayKey(inDays(days)), time: "09:00", at: iso(inDays(days)), kind: "suggestion", idea: idea(IDEA_TITLES[index], index),
  })),
};

const SCHEDULED = [
  { days: 1, content: "Retail media keeps growing for one reason: it shows what sold, not just what was seen." },
  { days: 4, content: "Agencies are rebuilding around first-party data. Here's the skill gap nobody mentions." },
  { days: 8, content: "Cheaper streaming plans with ads change the brand math. Three questions to ask first." },
];
const DRAFTS = SCHEDULED.map((post, index) => ({
  id: `sample-draft-${index + 1}`, tenantId: "sample", userId: "sample", inboxItemId: null, platform: "linkedin", tone: "professional",
  content: post.content, status: "scheduled", publishStatus: "scheduled", media: [], platformPublishRules: null,
  publishApprovalHash: null, publishApprovedAt: hoursAgo(2), publishApprovedBy: "sample", scheduledAt: iso(inDays(post.days)),
  publishedAt: null, createdAt: hoursAgo(30), updatedAt: hoursAgo(2),
}));
const SCHEDULES = SCHEDULED.map((post, index) => ({
  id: `sample-schedule-${index + 1}`, draftId: `sample-draft-${index + 1}`, scheduledPublishAt: iso(inDays(post.days)), status: "scheduled",
  updatedAt: hoursAgo(2), lastError: null, targets: [{ platform: "linkedin", status: "scheduled" }], draft: { content: post.content, platform: "linkedin" },
}));

const VOICE = { enabled: true, revision: 3, samples: [{
  id: "6f0c1a52-3d4b-4e8a-9a51-2b7c9d0e1f23", origin: "explicit-sample", approvedAt: hoursAgo(48), deletedAt: null,
  text: "I've run growth at three startups. Here's what I'd do differently: talk to ten customers before writing a single ad, and kill any channel that can't show a sale within a quarter.",
}] };

const SOURCES = ["Marketing trade press", "Business press", "Media news", "Tech news"].map((name, index) => ({
  id: `sample-source-${index + 1}`, tenantId: "sample", userId: "sample", name, feedUrl: `https://example.com/${name.toLowerCase().replace(/\s+/g, "-")}/feed`,
  sourceType: "feed", addedVia: "manual", isActive: true, lastFetchedAt: hoursAgo(1), lastFetchStatus: "ok", lastFetchError: null, createdAt: hoursAgo(400),
}));

/** GET responses the shots depend on. Anything else is read from the dev server unchanged. */
function sample(url: URL): unknown {
  const { pathname: route, searchParams: query } = url;
  if (route === "/api/inbox") return query.get("status") === "active" && !query.get("snoozed") ? STORIES : [];
  if (/^\/api\/inbox\/[^/]+\/detail$/.test(route)) return DETAIL;
  if (route === "/api/drafts") return DRAFTS;
  if (route === "/api/drafts/scheduled") return { items: SCHEDULES, total: SCHEDULES.length };
  if (route === "/api/plan") return PLAN;
  if (route === "/api/ideas") return IDEAS;
  if (route === "/api/moments") return [];
  if (route === "/api/topics/recent") return { topics: [] };
  if (route === "/api/watch-alerts") return [];
  if (route === "/api/editorial/voice") return VOICE;
  if (route === "/api/sources") return SOURCES;
  if (route === "/api/sources/publications" || route === "/api/sources/suggestions") return [];
  if (route === "/api/integrations/linkedin/status") {
    return { provider: "linkedin", connected: true, instance: { accountName: "Sample account" }, assessment: { status: "connected", canPublish: true, missingScopes: [], requiresRefresh: false } };
  }
  return undefined;
}

/** Writes never reach the server. Each gets a plausible answer so the UI stays calm. */
function write(route: string, body: unknown): unknown {
  // "Draft my take" asks for a draft straight away: answer with the sample, in every tone. No AI call is made.
  if (route.startsWith("/api/instant-review/")) return { posts: { linkedin: Object.fromEntries(TONE_CATALOG.map(tone => [tone.key, DRAFT_TEXT])) } };
  if (route === "/api/inbox/visit") return { previousVisitAt: hoursAgo(12), currentVisitAt: hoursAgo(0) };
  if (route.startsWith("/api/drafts")) {
    const content = body && typeof body === "object" && "content" in body ? String((body as { content: unknown }).content) : DRAFT_TEXT;
    return { id: "sample-draft-new", platform: "linkedin", tone: "professional", content, status: "draft", createdAt: hoursAgo(0), updatedAt: hoursAgo(0) };
  }
  return {};
}

// ---------------------------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------------------------
async function routeApi(page: Page) {
  const blocked: string[] = [];
  await page.route("**/api/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET") {
      blocked.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({ json: write(url.pathname, request.postDataJSON?.() ?? null) });
    }
    const data = sample(url);
    return data === undefined ? route.continue() : route.fulfill({ json: data });
  });
  // Nothing leaves for third parties either (analytics, fonts are self-hosted).
  await page.route(/^(?!https?:\/\/(localhost|127\.0\.0\.1))/, route => route.abort());
  return blocked;
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
}

/** A screenshot of `area`, clipped to at most `width` x `height` CSS pixels from its top-left corner. */
async function crop(page: Page, area: Locator, name: string, width: number, height: number, inset = { x: 0, y: 0 }) {
  const box = await area.boundingBox();
  if (!box) throw new Error(`${name}: area not found`);
  const clip = { x: box.x + inset.x, y: box.y + inset.y, width: Math.min(width, box.width - inset.x), height: Math.min(height, box.height - inset.y) };
  const file = path.join(work, `${name}.png`);
  await page.screenshot({ path: file, clip });
  if (PREVIEW) await page.screenshot({ path: path.join(PREVIEW, `${name}-view.png`) });
  return file;
}

function exportWebp(name: string, png: string) {
  if (!CWEBP) throw new Error("cwebp not found: brew install webp");
  mkdirSync(OUT, { recursive: true });
  const written: string[] = [];
  for (const width of WIDTHS) {
    const file = path.join(OUT, `${name}-${width}.webp`);
    execFileSync(CWEBP, ["-quiet", "-q", "82", "-m", "6", "-resize", String(width), "0", png, "-o", file]);
    written.push(`${path.relative(process.cwd(), file)} ${Math.round(statSync(file).size / 1024)}KB`);
  }
  // The largest file's size goes in client/src/components/landing/product-shots.ts (width/height).
  const size = execFileSync("sips", ["-g", "pixelHeight", "-g", "pixelWidth", path.join(OUT, `${name}-1280.webp`)]).toString();
  const [height, width] = [...size.matchAll(/pixel(?:Height|Width): (\d+)/g)].map(match => match[1]);
  written.push(`  ${name}: ${width}x${height} (update product-shots.ts if this changed)`);
  if (PREVIEW) execFileSync("cp", [png, path.join(PREVIEW, `${name}.png`)]);
  return written;
}

const work = mkdtempSync(path.join(tmpdir(), "product-shots-"));
if (PREVIEW) mkdirSync(PREVIEW, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
// No cookie bar, no tour, no "Start here" tip, no "Tune your feed" prompt (it needs five or more stories).
await context.addInitScript(() => {
  try {
    localStorage.setItem("tsp-analytics-consent", "denied");
    localStorage.setItem("tsp:inbox-start-here-shown", "1");
    for (const key of Object.keys(localStorage)) if (key.includes("tour")) localStorage.removeItem(key);
  } catch { /* storage blocked */ }
});
const page = await context.newPage();
const blocked = await routeApi(page);
const errors: string[] = [];
page.on("pageerror", error => errors.push(error.message));
const closeTour = () => page.getByRole("button", { name: /close tour|skip tour|not now/i }).first().click({ timeout: 500 }).catch(() => {});
const results: string[] = [];

try {
  // a) For you feed: four sample stories, the first selected.
  await page.goto(`${BASE}/dashboard?tab=stories&story=${STORIES[0].id}`);
  await settle(page); await closeTour();
  const shell = page.locator("main").first();
  // Guard: the list shows exactly the four sample stories, never anything from the dev database.
  const shown = await shell.innerText();
  for (const story of STORIES) if (!shown.includes(story.headline)) throw new Error(`feed: sample story missing: ${story.headline}`);
  if (!/1\s*[–-]\s*4 of 4/.test(shown)) throw new Error("feed: the list holds stories other than the samples");
  results.push(...exportWebp("feed", await crop(page, shell, "feed", 860, 540)));

  // b) Draft my take: the composer opened from the first story, filled with the sample draft.
  await page.getByTestId(`button-generate-${STORIES[0].id}`).click();
  const composer = page.getByTestId("compose-inline");
  await composer.waitFor();
  await page.waitForFunction(text => (document.querySelector('[data-testid="compose-inline"] [data-testid="compose-body"]') as HTMLTextAreaElement | null)?.value === text, DRAFT_TEXT);
  await settle(page);
  results.push(...exportWebp("draft", await crop(page, composer, "draft", 640, 520)));

  // c) Your 30-day plan.
  await page.goto(`${BASE}/dashboard?folder=ideas`);
  await settle(page);
  await page.getByTestId("tab-ideas-plan").click();
  await settle(page);
  results.push(...exportWebp("plan", await crop(page, page.locator("main").first(), "plan", 860, 540)));

  // d) Calendar: the month with three scheduled posts and the plan's dashed suggestions.
  await page.goto(`${BASE}/dashboard/calendar`);
  await settle(page);
  // Start at the month header, below the page title, so the posts and suggestions fill the frame.
  const month = await page.getByRole("heading", { name: /\w+ \d{4}/ }).first().boundingBox();
  const main = await page.locator("main").first().boundingBox();
  const skip = month && main ? Math.max(0, Math.round(month.y - main.y - 24)) : 0;
  results.push(...exportWebp("calendar", await crop(page, page.locator("main").first(), "calendar", 790, 600, { x: 0, y: skip })));

  // e) Writing samples, opened with one sample.
  await page.goto(`${BASE}/dashboard/settings?tab=content`);
  await settle(page);
  const samples = page.locator("#writing-samples");
  await samples.scrollIntoViewIfNeeded();
  await samples.getByRole("button", { name: "Show my writing samples" }).click();
  await samples.getByText(VOICE.samples[0].text.slice(0, 40)).waitFor();
  await samples.evaluate(element => element.scrollIntoView({ block: "start" }));
  await settle(page);
  results.push(...exportWebp("samples", await crop(page, samples, "samples", 1200, 460)));

  // f) Sources you follow.
  await page.goto(`${BASE}/dashboard`);
  await settle(page);
  await page.getByTestId("button-connector-sources").click();
  const sources = page.getByTestId("panel-connector-sources");
  await sources.getByText(SOURCES[0].name).first().waitFor();
  await settle(page);
  results.push(...exportWebp("sources", await crop(page, sources, "sources", 420, 520)));
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}

console.log(results.join("\n"));
console.log(`Writes answered locally (never sent): ${blocked.length ? [...new Set(blocked)].join(", ") : "none"}`);
if (errors.length) console.log(`Page errors: ${errors.slice(0, 5).join(" | ")}`);
