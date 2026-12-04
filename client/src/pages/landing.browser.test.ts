import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import config from "../../../tailwind.config";
import { FACTS, FAQS, FIELD_TABS, FINAL_CTA, HERO, HERO_DEMO, PRODUCT_CARDS, SAME_STORY } from "@/components/landing/landing-content";

// The real landing page, header and footer with the app's CSS, signed out. Images resolve
// to stand-in paths and every network request is refused, so nothing leaves the page.
const fixture = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import LandingPage from "@/pages/landing";
  createRoot(document.getElementById("root")).render(React.createElement(LandingPage));
`;

let browser: Browser;
let script: string;
let css: string;

beforeAll(async () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const bundle = await build({
    stdin: { contents: fixture, resolveDir: root, loader: "tsx" },
    absWorkingDir: root,
    alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") },
    bundle: true, write: false, format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [{ name: "stub-app-boundaries", setup(builder) {
      builder.onResolve({ filter: /\.webp$/ }, args => ({ path: path.basename(args.path), namespace: "image" }));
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

async function openLanding(width: number, height = 900, hash = "", reducedMotion: "reduce" | "no-preference" = "reduce"): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion });
  page.setDefaultTimeout(5_000);
  await page.route("https://landing.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.route("**/*", route => route.request().url().startsWith("https://landing.test/") ? route.fallback() : route.abort());
  await page.goto(`https://landing.test/${hash}`);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  await page.getByRole("heading", { level: 1 }).waitFor();
  return page;
}

/** Words of marketing copy in <main>: product UI inside the visuals, hidden text and scripts don't count. */
const marketingText = (page: Page) => page.evaluate(() => {
  const blocks: string[] = [];
  const walker = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    if (parent.closest("script, .sr-only, [data-product-ui]") || !parent.checkVisibility()) continue;
    if (node.textContent!.trim()) blocks.push(node.textContent!.trim());
  }
  return blocks;
});
const words = (text: string) => text.split(/\s+/).filter(word => /[A-Za-z0-9]/.test(word)).length;

describe("landing page", () => {
  it("answers what it is and what to do next in the first screen", async () => {
    const page = await openLanding(1440);
    try {
      await expect(page.getByRole("heading", { level: 1 }).innerText()).resolves.toBe(HERO.headline);
      const hero = page.getByTestId("section-hero");
      await expect(hero.getByRole("textbox", { name: HERO.focusLabel }).isVisible()).resolves.toBe(true);
      await expect(hero.getByRole("button", { name: HERO.submit }).isVisible()).resolves.toBe(true);
      await expect(hero.getByRole("link", { name: "Start free" }).getAttribute("href")).resolves.toBe("/sign-up");
      await expect(hero.innerText()).resolves.toContain(HERO.trust);
      const bottom = await hero.getByText(HERO.trust).evaluate(element => element.getBoundingClientRect().bottom);
      expect(bottom).toBeLessThan(900);
      await expect(hero.getByRole("img", { name: HERO_DEMO.label }).getAttribute("data-testid")).resolves.toBe("hero-visual");
    } finally { await page.close(); }
  });

  it("keeps the sentence for setup and goes to sign-up, or asks for a little more", async () => {
    const page = await openLanding(1440);
    try {
      const hero = page.getByTestId("section-hero");
      const box = hero.getByRole("textbox", { name: HERO.focusLabel });
      await box.fill("CFO");
      await hero.getByRole("button", { name: HERO.submit }).click();
      await hero.getByText(HERO.tooShort).waitFor();
      await expect(page.evaluate(() => ({ path: location.pathname, saved: localStorage.getItem("tsp:pending-focus") }))).resolves.toEqual({ path: "/", saved: null });
      await expect(box.getAttribute("aria-invalid")).resolves.toBe("true");
      await expect(page.evaluate(() => document.activeElement?.id)).resolves.toBe("what-do-you-do");
      await expect(hero.locator("#what-do-you-do-hint").getAttribute("aria-live")).resolves.toBe("polite");

      await box.fill("Growth lead at a B2B fintech in India");
      await expect(hero.getByText(HERO.tooShort).count()).resolves.toBe(0);
      await box.press("Enter");
      await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/sign-up");
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("tsp:pending-focus") ?? "null"));
      expect(saved?.focus).toBe("Growth lead at a B2B fintech in India");
    } finally { await page.close(); }
  });

  it("shows the demo's final state at once under reduced motion", async () => {
    const page = await openLanding(1440);
    try {
      const demo = page.locator("[data-demo-step]");
      await expect(demo.getAttribute("data-demo-step")).resolves.toBe("9");
      const window = page.getByTestId("hero-visual");
      await expect(window.getByText(HERO_DEMO.scheduled).evaluate(element => getComputedStyle(element.parentElement!).opacity)).resolves.toBe("1");
      await expect(window.getByText(HERO_DEMO.approved).isVisible()).resolves.toBe(true);
      // All three steps stay readable as a legend, and there's nothing to replay.
      const steps = await page.getByRole("list", { name: HERO_DEMO.stepsLabel }).getByRole("listitem").allInnerTexts();
      expect(steps.map(step => step.replace(/\s+/g, " "))).toEqual(HERO_DEMO.steps.map((step, index) => `${index + 1} ${step}`));
      await expect(page.getByRole("button", { name: HERO_DEMO.replayLabel }).isVisible()).resolves.toBe(false);
    } finally { await page.close(); }
  });

  it("plays the walkthrough once in about three seconds, without moving the layout, and Replay restarts it", async () => {
    const page = await openLanding(1440, 900, "", "no-preference");
    try {
      const demo = page.locator("[data-demo-step]");
      const window = page.getByTestId("hero-visual");
      const before = await window.boundingBox();
      await expect.poll(() => demo.getAttribute("data-demo-step"), { timeout: 2_000 }).not.toBe("0");
      await expect(page.getByRole("list", { name: HERO_DEMO.stepsLabel }).locator('[aria-current="step"]').count()).resolves.toBe(1);
      await expect.poll(() => demo.getAttribute("data-demo-step"), { timeout: 4_000 }).toBe("9");
      expect(await window.boundingBox()).toEqual(before);
      await page.getByRole("button", { name: HERO_DEMO.replayLabel }).click();
      await expect.poll(async () => Number(await demo.getAttribute("data-demo-step")), { timeout: 1_000 }).toBeLessThan(9);
      await expect.poll(() => demo.getAttribute("data-demo-step"), { timeout: 4_000 }).toBe("9");
    } finally { await page.close(); }
  }, 20_000);

  it("keeps marketing copy short: seven light sections, one H1, short headings and lines", async () => {
    const page = await openLanding(1440);
    try {
      const layout = await page.evaluate(() => {
        const main = document.querySelector("main")!;
        const visible = (element: Element) => element.checkVisibility();
        // Over the white page: a 5% tint of cobalt is still a light surface.
        const luminance = (color: string) => {
          const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? ["255", "255", "255"]).map(Number);
          const blend = (channel: number) => channel * a + 255 * (1 - a);
          return (0.2126 * blend(r) + 0.7152 * blend(g) + 0.0722 * blend(b)) / 255;
        };
        const texts = [...main.querySelectorAll("*")].filter(element => visible(element) && !element.closest(".sr-only") && [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim()));
        return {
          sections: [...main.children].map(section => section.getAttribute("data-testid")),
          h1: document.querySelectorAll("h1").length,
          headings: [...main.querySelectorAll("h1, h2")].filter(visible).map(heading => heading.textContent!.trim()),
          darkSections: [...main.children].filter(section => luminance(getComputedStyle(section).backgroundColor) < 0.85).map(section => section.getAttribute("data-testid")),
          tiny: texts.filter(element => parseFloat(getComputedStyle(element).fontSize) < 13).map(element => element.textContent!.trim().slice(0, 40)),
          shouting: texts.filter(element => getComputedStyle(element).textTransform === "uppercase").map(element => element.textContent!.trim().slice(0, 40)),
        };
      });
      expect(layout.sections).toEqual(["section-hero", "section-product", "section-fields", "section-facts", "section-same-story", "section-faq", "section-final-cta"]);
      expect(layout.h1).toBe(1);
      for (const heading of layout.headings) expect(words(heading), heading).toBeLessThanOrEqual(6);
      expect(layout.darkSections).toEqual([]);
      expect(layout.tiny).toEqual([]);
      expect(layout.shouting).toEqual([]);
      const copy = await marketingText(page);
      expect(copy.reduce((total, block) => total + words(block), 0)).toBeLessThanOrEqual(250);
      for (const block of copy) expect(words(block), block).toBeLessThanOrEqual(15);
      // One sign-up wording everywhere.
      const signUpNames = await page.locator('a[href="/sign-up"]').evaluateAll(links => links.map(link => link.textContent!.trim()));
      expect(signUpNames.length).toBeGreaterThan(0);
      for (const name of signUpNames) expect(name).toMatch(/^Start free/);
    } finally { await page.close(); }
  });

  it("states only what the product does", async () => {
    const page = await openLanding(1440);
    try {
      const text = await page.locator("body").innerText();
      for (const banned of [/\[[^\]]*\]/, /lorem/i, /\d+\+ comments/i, /80\+/, /\bRSS\b/, /2025/, /multi-platform publishing/i, /\bWeChat\b/, /\bThreads\b/, /\bBluesky\b/, /testimonial/i, /trusted by/i, /\d+x (more )?(reach|engagement)/i, /viral/i, /fact[- ]checked/i, /no browser extension/i]) {
        expect(text, String(banned)).not.toMatch(banned);
      }
      const footerLinks = await page.locator("footer a").evaluateAll(links => links.map(link => link.getAttribute("href")));
      expect(footerLinks).not.toContain("/case-studies");
      expect(footerLinks).not.toContain("/careers");
    } finally { await page.close(); }
  });

  it("uses photos only as decoration: no alt text, reserved space, responsive widths, loaded lazily", async () => {
    const page = await openLanding(1440);
    try {
      // Photos only: the product screenshots are real content and carry alt text (tested below).
      const images = await page.locator("main img:not([data-testid='section-product'] img)").evaluateAll(list => list.map(image => ({
        alt: image.getAttribute("alt"), width: image.getAttribute("width"), height: image.getAttribute("height"),
        srcset: image.getAttribute("srcset"), sizes: image.getAttribute("sizes"), loading: image.getAttribute("loading"), decoding: image.getAttribute("decoding"),
        inHero: Boolean(image.closest('[data-testid="section-hero"]')), captioned: Boolean(image.closest("figure")?.querySelector("figcaption")),
      })));
      expect(images.length).toBeGreaterThanOrEqual(2);
      for (const image of images) {
        expect(image, JSON.stringify(image)).toMatchObject({ alt: "", loading: "lazy", decoding: "async", inHero: false, captioned: false });
        expect(Number(image.width) > 0 && Number(image.height) > 0, JSON.stringify(image)).toBe(true);
        expect(image.srcset, JSON.stringify(image)).toMatch(/ \d+w/);
        expect(image.sizes, JSON.stringify(image)).toBeTruthy();
      }
    } finally { await page.close(); }
  });

  it("shows the product as six real screenshots with alt text, each card opening How it works", async () => {
    const page = await openLanding(1440);
    try {
      const section = page.getByTestId("section-product");
      for (const card of PRODUCT_CARDS.cards) {
        await expect(section.getByRole("link", { name: card.label, exact: true }).getAttribute("href")).resolves.toBe(PRODUCT_CARDS.href);
        const shot = section.getByRole("img", { name: card.alt, exact: true });
        await expect(shot.evaluate(image => ({ lazy: image.getAttribute("loading"), decoding: image.getAttribute("decoding"), srcset: image.getAttribute("srcset"), sized: Number(image.getAttribute("width")) > 0 && Number(image.getAttribute("height")) > 0 })))
          .resolves.toMatchObject({ lazy: "lazy", decoding: "async", sized: true, srcset: expect.stringMatching(/ 1280w/) });
      }
      await expect(section.getByRole("link").count()).resolves.toBe(PRODUCT_CARDS.cards.length);
      // Flat cards: no shadows anywhere on the page's cards.
      const shadows = await page.locator("main *").evaluateAll(elements => elements.filter(element => getComputedStyle(element).boxShadow !== "none" && element.checkVisibility()).map(element => String(element.className).slice(0, 60)));
      expect(shadows).toEqual([]);
    } finally { await page.close(); }
  });

  it("switches fields with the keyboard, each with a photo, a real story card and a link for more", async () => {
    const page = await openLanding(1440);
    try {
      const section = page.getByTestId("section-fields");
      const [first, second] = FIELD_TABS.fields;
      await expect(section.getByRole("tab").allInnerTexts()).resolves.toEqual(FIELD_TABS.fields.map(field => field.label));
      const panel = section.getByRole("tabpanel");
      await expect(panel.innerText()).resolves.toContain(first.story);
      await expect(panel.locator("img").count()).resolves.toBe(1);
      await section.getByRole("tab", { name: first.label }).focus();
      // Radix moves focus on arrow keys a tick later, so poll.
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => section.getByRole("tab", { selected: true }).innerText()).toBe(second.label);
      const text = await panel.innerText();
      for (const expected of [second.story, second.excerpt, `${FIELD_TABS.sourcePrefix} ${second.source}`, ...second.bullets]) expect(text).toContain(expected);
      for (const bullet of second.bullets) expect(words(bullet)).toBeLessThanOrEqual(10);
      await expect(panel.getByRole("link", { name: second.more }).getAttribute("href")).resolves.toBe(second.href);
      await expect(section.getByRole("link", { name: "All roles" }).getAttribute("href")).resolves.toBe("/roles");
      await expect(section.getByRole("link", { name: "All industries" }).getAttribute("href")).resolves.toBe("/industries");
    } finally { await page.close(); }
  });

  it("states three honest facts, with no numbers we can't prove", async () => {
    const page = await openLanding(1440);
    try {
      const section = page.getByTestId("section-facts");
      await expect(section.locator("dd").allInnerTexts()).resolves.toEqual(FACTS.facts.map(fact => fact.big));
      await expect(section.locator("dt").allInnerTexts()).resolves.toEqual(FACTS.facts.map(fact => fact.caption));
      expect(await section.innerText()).not.toMatch(/\d/);
    } finally { await page.close(); }
  });

  it("moves through the two-post examples only when asked, announcing the position", async () => {
    const page = await openLanding(1440);
    try {
      const section = page.getByTestId("section-same-story");
      const position = section.getByTestId("same-story-position");
      const total = SAME_STORY.examples.length;
      await expect(position.innerText()).resolves.toBe(`1 of ${total}`);
      await expect(position.getAttribute("aria-live")).resolves.toBe("polite");
      await expect(section.getByRole("region", { name: SAME_STORY.carouselLabel }).count()).resolves.toBe(1);
      const take = section.getByTestId("post-take");
      await expect(take.innerText()).resolves.toContain(SAME_STORY.examples[0].take);
      await expect(take.innerText()).resolves.toContain(SAME_STORY.checked);
      await expect(section.getByTestId("post-generic").innerText()).resolves.toContain(SAME_STORY.genericLabel);
      await section.getByRole("button", { name: SAME_STORY.next }).click();
      await expect(position.innerText()).resolves.toBe(`2 of ${total}`);
      await expect(take.innerText()).resolves.toContain(SAME_STORY.examples[1].take);
      await expect(take.innerText()).resolves.toContain(`${SAME_STORY.sourcePrefix} ${SAME_STORY.examples[1].source}`);
      await section.getByRole("button", { name: SAME_STORY.previous }).click();
      await section.getByRole("button", { name: SAME_STORY.previous }).click();
      await expect(position.innerText()).resolves.toBe(`${total} of ${total}`);
      // The dimmed generic post still reads at 4.5:1 or better.
      const contrast = await section.getByTestId("post-generic").locator("blockquote").evaluate(element => {
        const rgba = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
        let background = [255, 255, 255];
        const layers: number[][] = [];
        for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor));
        for (const [r, g, b, a = 1] of layers) if (a > 0) background = [r, g, b].map((channel, index) => channel * a + background[index] * (1 - a));
        const lum = ([r, g, b]: number[]) => [r, g, b].map(value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
          .reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index], 0);
        const [fg, bg] = [lum(rgba(getComputedStyle(element).color)), lum(background)];
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
    } finally { await page.close(); }
  });

  it("answers the common questions on demand, with matching structured data", async () => {
    const page = await openLanding(1440);
    try {
      const section = page.getByTestId("section-faq");
      const questions = await section.getByRole("button").allInnerTexts();
      expect(questions).toEqual(FAQS.map(faq => faq.question));
      expect(questions).toHaveLength(5);
      const data = JSON.parse(await section.locator('script[type="application/ld+json"]').textContent() ?? "{}");
      expect(data["@type"]).toBe("FAQPage");
      expect(data.mainEntity.map((entry: { name: string }) => entry.name)).toEqual(questions);
      expect(data.mainEntity.map((entry: { acceptedAnswer: { text: string } }) => entry.acceptedAnswer.text)).toEqual(FAQS.map(faq => faq.answer));
      await section.getByRole("button", { name: FAQS[0].question }).click();
      await section.getByText(FAQS[0].answer).waitFor();
    } finally { await page.close(); }
  });

  it("ends on a light panel with one button, a quiet pricing link and a decorative photo", async () => {
    const page = await openLanding(1440);
    try {
      const section = page.getByTestId("section-final-cta");
      await expect(section.getByRole("heading", { level: 2 }).innerText()).resolves.toBe(FINAL_CTA.title);
      await expect(section.getByRole("link", { name: "Start free" }).getAttribute("href")).resolves.toBe("/sign-up");
      await expect(section.getByRole("link", { name: "See pricing" }).getAttribute("href")).resolves.toBe("/pricing");
      await expect(section.locator("img").getAttribute("alt")).resolves.toBe("");
    } finally { await page.close(); }
  });

  it("fits a phone without sideways scrolling and pins a small Start free only between the hero and the final call to action", async () => {
    for (const width of [320, 390]) {
      const page = await openLanding(width, 844);
      try {
        const wide = await page.evaluate(() => [...document.querySelectorAll("body *")]
          .filter(element => element.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(element).position !== "fixed")
          .filter(element => { for (let parent = element.parentElement; parent; parent = parent.parentElement) if (getComputedStyle(parent).overflowX !== "visible") return false; return true; })
          .filter(element => ![...element.children].some(child => child.getBoundingClientRect().right > window.innerWidth + 1))
          .slice(0, 5).map(element => `${element.tagName}.${String(element.className).slice(0, 80)}`));
        expect(wide, `${width}px`).toEqual([]);
        await expect(page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).resolves.toBeLessThanOrEqual(0);
      } finally { await page.close(); }
    }
    const page = await openLanding(390, 844);
    try {
      const pinned = page.getByTestId("sticky-mobile-cta");
      await expect(pinned.isVisible()).resolves.toBe(false);
      await page.getByTestId("section-fields").evaluate(element => element.scrollIntoView());
      await expect.poll(() => pinned.isVisible()).toBe(true);
      await expect(pinned.getByRole("link", { name: /^Start free/ }).getAttribute("href")).resolves.toBe("/sign-up");
      // Rendered straight into <body>: the app's page-transition wrapper animates a transform, which
      // would otherwise pin it to the page instead of the screen.
      await expect(pinned.evaluate(element => element.parentElement === document.body)).resolves.toBe(true);
      // Gone once the final call to action is on screen, so there's never two.
      await page.getByTestId("section-final-cta").evaluate(element => element.scrollIntoView());
      await expect.poll(() => pinned.isVisible()).toBe(false);
      await page.getByTestId("section-same-story").evaluate(element => element.scrollIntoView());
      await expect.poll(() => pinned.isVisible()).toBe(true);
      // It gives way to the cookie banner rather than stacking on top of it.
      await page.evaluate(() => { document.body.dataset.cookieBanner = "open"; });
      await expect.poll(() => pinned.isVisible()).toBe(false);
    } finally { await page.close(); }
  });

  it("opens the phone menu with the main pages and sign-up", async () => {
    const page = await openLanding(390, 844);
    try {
      await page.getByRole("button", { name: "Open menu" }).click();
      const menu = page.getByTestId("mobile-menu");
      for (const [name, href] of [["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["Blog", "/blog"], ["Start free", "/sign-up"], ["Sign in", "/sign-in"]]) {
        await expect(menu.getByRole("link", { name, exact: true }).getAttribute("href")).resolves.toBe(href);
      }
    } finally { await page.close(); }
  });

  it("signs a visitor up for the newsletter in the footer and asks them to confirm by email", async () => {
    const page = await openLanding(1440);
    try {
      const bodies: unknown[] = [];
      await page.route("https://landing.test/api/public/newsletter", route => {
        bodies.push(route.request().postDataJSON());
        return route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ message: "Check your inbox and click the link to confirm your subscription." }) });
      });
      const footer = page.locator("footer");
      await expect(footer.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).resolves.toBe("/privacy");
      await footer.getByLabel("Email address").fill("not an email");
      await footer.getByRole("button", { name: "Subscribe" }).click();
      await footer.getByText("Enter a valid email address.").waitFor();
      expect(bodies).toEqual([]);
      await footer.getByLabel("Email address").fill("reader@example.com");
      await footer.getByRole("button", { name: "Subscribe" }).click();
      await footer.getByText("Check your inbox and click the link to confirm your subscription.").waitFor();
      expect(bodies).toEqual([{ email: "reader@example.com", source: "footer" }]);
    } finally { await page.close(); }
  });

  it("tells the visitor when newsletter sign-up is busy, and lets them try again", async () => {
    const page = await openLanding(390, 844);
    try {
      await page.route("https://landing.test/api/public/newsletter", route => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ message: "Too many sign-ups from here. Please try again later." }) }));
      const footer = page.locator("footer");
      await footer.getByLabel("Email address").fill("reader@example.com");
      await footer.getByRole("button", { name: "Subscribe" }).click();
      await footer.getByText("Too many sign-ups from here. Please try again later.").waitFor();
      await expect(footer.getByRole("button", { name: "Subscribe" }).isEnabled()).resolves.toBe(true);
    } finally { await page.close(); }
  });
});
