import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { build } from "esbuild";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

// The real sign-in and sign-up pages and Better Auth client. Every API reply is a fixture;
// no app server, database or external traffic.
let server: Server;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let origin: string;
let errors: string[];
let requests: Array<{ path: string; body: unknown }>;
let linkedinEnabled: boolean;
let authReply: { status: number; body: unknown };

const sentence = "I lead product marketing at a SaaS company and write for B2B marketers in India.";
const KEY = "tsp:pending-focus";

beforeAll(async () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const tokens = readFileSync(path.join(root, "client/src/design/tokens.generated.css"), "utf8");
  const css = await postcss([tailwindcss({ config: path.join(root, "tailwind.config.ts") })])
    .process(readFileSync(path.join(root, "client/src/index.css"), "utf8").replace(/@import[^;]+;/, ""), { from: path.join(root, "client/src/index.css") });
  const result = await build({
    absWorkingDir: root, bundle: true, write: false, format: "esm", platform: "browser", jsx: "automatic",
    define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "false", "import.meta.env.BASE_URL": '"/"' },
    alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") },
    // Photos are served from their folder, as Vite would.
    plugins: [{ name: "images", setup(builder) {
      builder.onResolve({ filter: /\.webp$/ }, args => ({ path: path.basename(args.path), namespace: "image" }));
      builder.onLoad({ filter: /.*/, namespace: "image" }, args => ({ loader: "js", contents: `export default "/images/${args.path}";` }));
    } }],
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { StrictMode } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClientProvider } from "@tanstack/react-query";
      import { HelmetProvider } from "react-helmet-async";
      import { Route, Switch } from "wouter";
      import { queryClient } from "@/lib/queryClient";
      import { rememberPendingFocus } from "@/lib/pending-focus";
      import { SignInPage, SignUpPage, VerifyEmailPage } from "@/pages/auth";
      Object.assign(window, { rememberPendingFocus });
      createRoot(document.getElementById("root")!).render(<StrictMode><HelmetProvider><QueryClientProvider client={queryClient}><Switch>
        <Route path="/sign-in" component={SignInPage} />
        <Route path="/sign-up" component={SignUpPage} />
        <Route path="/verify-email" component={VerifyEmailPage} />
        <Route><h1>Elsewhere fixture</h1></Route>
      </Switch></QueryClientProvider></HelmetProvider></StrictMode>);
    ` },
  });
  server = createServer((req, res) => {
    if (req.url === "/fixture.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(result.outputFiles[0].text);
      return;
    }
    const image = req.url?.match(/^\/images\/([\w-]+\.webp)$/);
    if (image) {
      res.setHeader("Content-Type", "image/webp");
      res.end(readFileSync(path.join(root, "client/src/assets/landing", image[1])));
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end(`<html class="light"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}${css.css}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`);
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
  errors = []; requests = []; linkedinEnabled = true; authReply = { status: 200, body: {} };
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { errors.push(`External request blocked: ${url.origin}`); await route.abort(); return; }
    if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
    const reply = (data: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) }).catch(() => undefined);
    if (url.pathname === "/api/auth-providers") return reply({ linkedin: linkedinEnabled, google: false, twitter: false });
    if (url.pathname === "/api/auth/get-session") return reply(null);
    if (url.pathname.startsWith("/api/auth/")) {
      requests.push({ path: url.pathname, body: route.request().postDataJSON() });
      // LinkedIn's consent screen stands in as a page of this fixture.
      if (url.pathname === "/api/auth/sign-in/social") return reply({ url: `${origin}/linkedin-consent`, redirect: true });
      return reply(authReply.body, authReply.status);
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

const linkedin = () => page.getByRole("button", { name: "Continue with LinkedIn", exact: true });
const useEmail = () => page.getByText("Use email instead", { exact: true });
const email = () => page.getByRole("textbox", { name: "Email", exact: true });
const pendingLine = () => page.getByTestId("text-pending-focus");
/** What the home page's "What do you do?" box does before sending the visitor here. */
async function rememberSentence(text = sentence, ageMs = 0) {
  await page.goto(`${origin}/home-fixture`);
  expect(await page.evaluate(([focus, age]) => (window as any).rememberPendingFocus(focus, localStorage, Date.now() - age), [text, ageMs] as const)).toBe(true);
}

describe("sign-up and sign-in", () => {
  it("leads with LinkedIn and keeps email folded under Use email instead", async () => {
    await page.goto(`${origin}/sign-up`);
    await browserExpect(page.getByRole("heading", { level: 1, name: "Start free" })).toBeVisible();
    await browserExpect(linkedin()).toBeEnabled();
    await browserExpect(page.getByTestId("button-social-linkedin")).toHaveText("Continue with LinkedIn");
    // One button on the page until the visitor asks for email.
    await browserExpect(page.getByRole("button")).toHaveCount(1);
    await browserExpect(email()).toBeHidden();
    await useEmail().click();
    await browserExpect(page.getByRole("textbox", { name: "Full name", exact: true })).toBeVisible();
    await browserExpect(email()).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Create account", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/sign-in");
    await browserExpect(pendingLine()).toHaveCount(0);

    await page.goto(`${origin}/sign-in`);
    await browserExpect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
    await browserExpect(linkedin()).toBeEnabled();
    await browserExpect(email()).toBeHidden();
    await useEmail().click();
    await browserExpect(page.getByRole("button", { name: "Forgot password?", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "Create an account", exact: true })).toHaveAttribute("href", "/sign-up");
  });

  it("says setup will start from the home page's sentence, on sign-up, sign-in and the inbox check, without using it up", async () => {
    await rememberSentence();
    await page.goto(`${origin}/sign-up`);
    await browserExpect(pendingLine()).toHaveText(`Next, we'll set up your feed for: “${sentence}”`);
    await page.goto(`${origin}/sign-in`);
    await browserExpect(pendingLine()).toHaveText(`Next, we'll set up your feed for: “${sentence}”`);
    await page.goto(`${origin}/verify-email`);
    await browserExpect(pendingLine()).toContainText(sentence);
    // Setup reads it after sign-up; the sign-up page only shows it.
    expect(JSON.parse((await page.evaluate(key => localStorage.getItem(key), KEY))!)).toMatchObject({ focus: sentence });
  });

  it("doesn't mention an expired sentence", async () => {
    await rememberSentence(sentence, 3 * 60 * 60_000);
    await page.goto(`${origin}/sign-up`);
    await browserExpect(linkedin()).toBeVisible();
    await browserExpect(pendingLine()).toHaveCount(0);
  });

  it("sends LinkedIn back to the app only, whatever the URL asks for", async () => {
    await rememberSentence();
    await page.goto(`${origin}/sign-up?callbackURL=https://untrusted.example/&redirectTo=//untrusted.example`);
    await linkedin().click();
    await browserExpect(page).toHaveURL(`${origin}/linkedin-consent`);
    expect(requests).toEqual([{ path: "/api/auth/sign-in/social", body: { provider: "linkedin", callbackURL: `${origin}/dashboard` } }]);
    // Still there for setup when LinkedIn sends the visitor back.
    expect(await page.evaluate(key => localStorage.getItem(key), KEY)).not.toBeNull();
  });

  it("keeps email sign-up's verification step and shows its errors", async () => {
    await page.goto(`${origin}/sign-up`);
    await useEmail().click();
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Asha Rao");
    await email().fill("asha@example.test");
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    authReply = { status: 422, body: { code: "USER_ALREADY_EXISTS", message: "User already exists" } };
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toHaveText("User already exists");
    authReply = { status: 200, body: { token: null, user: { id: "new-user", email: "asha@example.test", name: "Asha Rao" } } };
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await browserExpect(page.getByRole("heading", { level: 1, name: "Check your inbox" })).toBeVisible();
    expect(requests.at(-1)).toEqual({ path: "/api/auth/sign-up/email", body: {
      name: "Asha Rao", email: "asha@example.test", password: "correct-horse-battery", callbackURL: `${origin}/complete-registration`,
    } });
  });

  it("shows sign-in's rate limit message and still sends password resets", async () => {
    await page.goto(`${origin}/sign-in`);
    await useEmail().click();
    await email().fill("asha@example.test");
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("wrong-password");
    authReply = { status: 429, body: { message: "Too many requests. Please try again later." } };
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("Too many requests");
    authReply = { status: 200, body: { status: true } };
    await page.getByRole("button", { name: "Forgot password?", exact: true }).click();
    await browserExpect(page.getByText("If an account exists for that email, a reset link is on its way.")).toBeVisible();
    expect(requests.at(-1)).toEqual({ path: "/api/auth/request-password-reset", body: { email: "asha@example.test", redirectTo: `${origin}/reset-password` } });
  });

  it("says when LinkedIn isn't available, and email still works", async () => {
    linkedinEnabled = false;
    await page.goto(`${origin}/sign-in`);
    await browserExpect(page.getByTestId("button-social-linkedin")).toBeDisabled();
    await browserExpect(page.getByText("LinkedIn sign-in isn't set up yet. Use your email for now.")).toBeVisible();
    await useEmail().click();
    await browserExpect(email()).toBeVisible();
  });

  it("shows the morning photo with three example stories beside the form on wide screens, and only the promises on phones", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const illustration = page.getByRole("img", { name: "Illustration: each morning Pundit picks three stories for you" });
    const promises = page.getByRole("list", { name: "Before you start" });
    for (const route of ["/sign-up", "/sign-in"]) {
      await page.goto(`${origin}${route}`);
      await browserExpect(illustration).toBeVisible();
      await browserExpect(illustration).toContainText("3 stories for you today");
      await browserExpect(promises.getByRole("listitem")).toHaveText(["Free plan · No card", "Nothing posts without you", "Official LinkedIn connection"]);
      // Form left, photo right.
      const [form, photo] = await Promise.all([linkedin().boundingBox(), illustration.boundingBox()]);
      expect(form!.x + form!.width).toBeLessThan(photo!.x);
    }
    await browserExpect.poll(() => illustration.locator("img").evaluate(img => (img as HTMLImageElement).currentSrc)).toMatch(/\/images\/hero-\d+\.webp$/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/sign-up`);
    await browserExpect(linkedin()).toBeVisible();
    await browserExpect(promises).toBeVisible();
    await browserExpect(illustration).toBeHidden();
    // Phones never download the photo.
    const hiddenPhoto = page.locator('[aria-label="Illustration: each morning Pundit picks three stories for you"] img');
    expect(await hiddenPhoto.evaluate(img => (img as HTMLImageElement).currentSrc)).toMatch(/^data:image\/gif/);
  });

  it("fits a 320 px phone without horizontal scroll", async () => {
    await page.setViewportSize({ width: 320, height: 700 });
    await rememberSentence("A".repeat(10) + " " + "B".repeat(300));
    await page.goto(`${origin}/sign-up`);
    await browserExpect(linkedin()).toBeVisible();
    await useEmail().click();
    await browserExpect(email()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
