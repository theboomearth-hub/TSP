import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import config from "../../../../tailwind.config";

// The real public pages inside the app's page transition, with the app's CSS, signed out. Images
// resolve to stand-in paths and every request except the plan catalog is refused.
const fixture = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { Route, Switch } from "wouter";
  import { QueryClientProvider } from "@tanstack/react-query";
  import { queryClient } from "@/lib/queryClient";
  import { RouteTransition } from "@/components/route-transition";
  import LandingPage from "@/pages/landing";
  import Pricing from "@/pages/pricing";
  import HowItWorks from "@/pages/how-it-works";
  import UseCases from "@/pages/use-cases";
  const h = React.createElement;
  createRoot(document.getElementById("root")).render(
    h(QueryClientProvider, { client: queryClient },
      h(RouteTransition, { transitionKey: location => location },
        location => h(Switch, { location },
          h(Route, { path: "/", component: LandingPage }),
          h(Route, { path: "/pricing", component: Pricing }),
          h(Route, { path: "/how-it-works", component: HowItWorks }),
          h(Route, { path: "/use-cases", component: UseCases })))));
`;
const plan = (key: string, name: string, amount: number, interval: string) =>
  ({ id: key, key, name, description: name, amount, currency: "USD", interval, features: ["Unlimited AI drafts"], recurringAvailable: false, available: true });
const catalog = { plans: [plan("free", "Free", 0, "monthly"), plan("pro_monthly", "Pro Monthly", 2000, "monthly"), plan("pro_yearly", "Pro Yearly", 20000, "annual")] };

let browser: Browser;
let script: string;
let css: string;

beforeAll(async () => {
  const root = path.resolve(import.meta.dirname, "../../../..");
  const bundle = await build({
    stdin: { contents: fixture, resolveDir: root, loader: "tsx" },
    absWorkingDir: root,
    alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") },
    bundle: true, write: false, format: "iife", jsx: "automatic", logLevel: "error",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [{ name: "stub-app-boundaries", setup(builder) {
      builder.onResolve({ filter: /\.(webp|png|jpe?g|avif)$/ }, args => ({ path: path.basename(args.path), namespace: "image" }));
      builder.onLoad({ filter: /.*/, namespace: "image" }, args => ({ loader: "js", contents: `export default "/images/${args.path}";` }));
      builder.onResolve({ filter: /^@\/lib\/(auth|dev-auth)$|^@\/components\/seo$/ }, args => ({ path: args.path, namespace: "stub" }));
      builder.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ loader: "js", contents:
        args.path.endsWith("/seo") ? "export const SEO = () => null;" :
        "export const useIsSignedIn = () => false; export const useAuth = () => ({ user: null }); export const signOut = () => {};" }));
    } }],
  });
  script = bundle.outputFiles[0].text;
  const source = readFileSync(path.join(root, "client/src/index.css"), "utf8")
    .replace('@import "./design/tokens.generated.css";', readFileSync(path.join(root, "client/src/design/tokens.generated.css"), "utf8"));
  css = (await postcss([tailwindcss(config)]).process(source, { from: path.join(root, "client/src/index.css") })).css;
  browser = await chromium.launch({ headless: true });
}, 90_000);

afterAll(async () => { await browser?.close(); });

async function open(route: string, width: number, reducedMotion: "reduce" | "no-preference"): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(5_000);
  await page.route("**/*", request => {
    const url = new URL(request.request().url());
    if (url.pathname === "/api/public/billing/plans") return request.fulfill({ contentType: "application/json", body: JSON.stringify(catalog) });
    if (url.origin === "https://motion.test" && !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/images/")) return request.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    return request.abort();
  });
  await page.goto(`https://motion.test${route}`);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  try {
    await page.locator("main").first().waitFor();
  } catch (error) {
    throw new Error(`Fixture did not render: ${errors.join("; ") || String(error)}`);
  }
  return page;
}

/** Animations (CSS or Web Animations) that move or fade something, still running. */
const movingAnimations = (page: Page) => page.evaluate(() => document.getAnimations()
  .filter(animation => animation.playState === "running")
  .filter(animation => {
    if ("transitionProperty" in animation) return /opacity|transform|translate|scale|height|all/.test(String((animation as CSSTransition).transitionProperty));
    const frames = (animation.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
    return frames.some(frame => ["opacity", "transform", "translate", "scale", "height"].some(property => property in frame));
  })
  .map(animation => `${(animation as CSSAnimation).animationName ?? (animation as CSSTransition).transitionProperty ?? "waapi"} on ${((animation.effect as KeyframeEffect | null)?.target as Element | null)?.className?.toString().slice(0, 60)}`));

/**
 * Visible text and images whose own or inherited opacity is below 1. `ignoreDemo` leaves out the
 * hero's product walkthrough, a deliberate three-second animation, while it plays.
 */
const fadedContent = (page: Page, ignoreDemo = false) => page.evaluate(ignore => {
  const faded: string[] = [];
  const effectiveOpacity = (element: Element | null) => {
    let opacity = 1;
    for (let node = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
    return opacity;
  };
  const skip = (element: Element) => Boolean(element.closest('[aria-hidden="true"], .sr-only, script, style, [hidden], details:not([open]) > :not(summary)'))
    || Boolean(ignore && element.closest("[data-demo-step]"))
    || element.getClientRects().length === 0
    || getComputedStyle(element).visibility === "hidden";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const parent = text.parentElement;
    if (!parent || !text.textContent?.trim() || skip(parent)) continue;
    if (effectiveOpacity(parent) < 0.99) faded.push(text.textContent.trim().slice(0, 50));
  }
  for (const image of Array.from(document.images)) if (!skip(image) && effectiveOpacity(image) < 0.99) faded.push(`img ${image.getAttribute("src")}`);
  return faded;
}, ignoreDemo);

/** Scrolls the whole page in steps, checking each frame on the way. */
async function scrollThrough(page: Page, check: () => Promise<void>) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y <= height; y += 600) {
    await page.evaluate(top => window.scrollTo(0, top), y);
    await page.waitForTimeout(30);
    await check();
  }
}

describe("motion under prefers-reduced-motion", () => {
  for (const width of [390, 1440]) {
    it(`never moves or fades anything, and shows all content, at ${width}px`, async () => {
      for (const route of ["/", "/pricing", "/how-it-works", "/use-cases"]) {
        const page = await open(route, width, "reduce");
        try {
          const still = async () => {
            expect(await movingAnimations(page), `${route} animations`).toEqual([]);
            expect(await fadedContent(page), `${route} faded content`).toEqual([]);
          };
          await still();
          await scrollThrough(page, still);
        } finally { await page.close(); }
      }
    }, 60_000);
  }

  it("switches tabs, slides, prices, menus, questions and pages without motion", async () => {
    const page = await open("/", 390, "reduce");
    try {
      const still = async (step: string) => {
        expect(await movingAnimations(page), step).toEqual([]);
        expect(await fadedContent(page), step).toEqual([]);
      };
      await page.getByTestId("button-mobile-menu").click();
      await still("menu");
      await page.getByTestId("button-mobile-menu").click();
      await page.getByTestId("section-fields").getByRole("tab").nth(1).click();
      await still("field tab");
      await page.getByTestId("button-same-story-next").click();
      await still("carousel");
      await page.getByTestId("section-faq").getByRole("button").first().click();
      await still("faq");

      // Page change: the route wrapper never fades or moves.
      await page.evaluate(() => {
        const wrapper = () => document.getElementById("root")?.firstElementChild as HTMLElement | null;
        const seen: string[] = [];
        (window as unknown as { __wrapper: string[] }).__wrapper = seen;
        const sample = () => {
          const element = wrapper();
          if (element) { const style = getComputedStyle(element); if (Number(style.opacity) < 1 || style.transform !== "none") seen.push(`${style.opacity} ${style.transform}`); }
          if (seen.length < 50) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        window.history.pushState(null, "", "/pricing");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await page.getByTestId("pricing-plans").waitFor();
      expect(await page.evaluate(() => (window as unknown as { __wrapper: string[] }).__wrapper)).toEqual([]);
      await page.getByText("Monthly", { exact: true }).click();
      await still("pricing switch");
      await page.locator("summary").first().click();
      await still("pricing question");
      await expect(page.locator("details").first().getAttribute("open")).resolves.toBe("");
    } finally { await page.close(); }
  }, 30_000);
});

describe("motion when it is allowed", () => {
  it("never hides content while it waits for a scroll, plays each entrance once, and settles fully visible", async () => {
    const page = await open("/", 1440, "no-preference");
    try {
      // Below the fold, before any scroll (once the first page's 180ms fade-in is over): everything is already at full opacity.
      await page.waitForTimeout(400);
      expect(await fadedContent(page, true)).toEqual([]);
      let played = 0;
      await scrollThrough(page, async () => {
        played = Math.max(played, (await movingAnimations(page)).length);
      });
      expect(played).toBeGreaterThan(0);
      await page.waitForFunction(() => document.querySelector("[data-demo-step]")?.getAttribute("data-demo-step") === "9");
      await page.waitForTimeout(700);
      expect(await movingAnimations(page)).toEqual([]);
      expect(await fadedContent(page)).toEqual([]);
    } finally { await page.close(); }
  }, 30_000);

  it("cross-fades a new field tab and Same story slide in 180ms, only after a choice", async () => {
    const page = await open("/", 1440, "no-preference");
    try {
      const animation = (selector: string) => page.locator(selector).first().evaluate(element => {
        const style = getComputedStyle(element);
        return `${style.animationName} ${style.animationDuration}`;
      });
      // The first panel and slide are simply there; a new one fades in over 180ms.
      await expect(animation('[data-testid^="field-panel-"][data-state="active"]')).resolves.toBe("none 0s");
      await expect(animation('[data-testid="same-story-slide"]')).resolves.toBe("none 0s");
      await page.getByTestId("section-fields").getByRole("tab").nth(1).click();
      await expect(animation('[data-testid^="field-panel-"][data-state="active"]')).resolves.toBe("enter 0.18s");
      await page.getByTestId("button-same-story-next").click();
      await expect(animation('[data-testid="same-story-slide"]')).resolves.toBe("enter 0.18s");
    } finally { await page.close(); }
  }, 30_000);
});
