import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRICING_FAQS } from "@shared/pricing-faqs";
import { photoForPage } from "@/components/marketing/photos";
import { firstSentence } from "@/components/marketing/calm-page";

// The inner marketing pages share one visual language with the home page: light surfaces, pill
// buttons, 6px bordered cards without shadows, product vignettes, no eyebrow labels, no dark bands.
const root = path.resolve(import.meta.dirname, "../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const pages = ["pricing", "how-it-works", "use-cases", "use-case", "audience", "audience-hub", "compare", "compare-hub", "free-tools", "about", "contact",
  "blog", "blog-post", "linkedin-hook-generator", "linkedin-post-generator", "linkedin-hashtag-generator", "linkedin-post-formatter"];
const calmFiles = [
  ...pages.map(page => `client/src/pages/${page}.tsx`),
  "client/src/components/free-tools.tsx",
  "client/src/components/marketing/calm-page.tsx",
  "client/src/components/marketing/vignettes.tsx",
  "client/src/components/marketing/field-photo.tsx",
];

describe("calm marketing pages", () => {
  it.each(calmFiles)("%s has no dark bands, hard gradients, grid patterns or all-caps eyebrows", file => {
    const source = read(file);
    expect(source).not.toMatch(/surface-ink|bg-foreground|bg-slate-9|text-white/);
    expect(source).not.toMatch(/linear-gradient|bg-gradient|blur-3xl|background-size/);
    expect(source).not.toMatch(/uppercase/);
    expect(source).not.toMatch(/text-xs\b/);
  });

  it.each(calmFiles)("%s keeps cards subtle: no shadows, 6px corners", file => {
    const source = read(file);
    expect(source).not.toMatch(/\bshadow-/);
    expect(source).not.toMatch(/\brounded-(3xl|2xl|xl)\b/);
  });

  it("uses the shared H1 and H2 sizes, with a smaller H1 only beside a hero visual", () => {
    const template = read("client/src/components/marketing/calm-page.tsx");
    expect(template).toContain("text-[clamp(2.75rem,6vw,4.5rem)] font-semibold leading-[1.02] tracking-[-0.03em]");
    expect(template).toContain("text-[clamp(2rem,3.5vw,3rem)] font-semibold leading-[1.1] tracking-[-0.02em]");
    expect(template).toContain("text-[clamp(2.25rem,3.6vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.025em] text-foreground text-balance");
    expect(template).toContain("visual ? heroHeading : displayHeading");
    expect(template).toContain("lg:grid-cols-[7fr_5fr]");
  });

  it("uses the home page's three step names on How it works, each step at most 15 words", () => {
    const source = read("client/src/pages/how-it-works.tsx");
    const steps = [...source.matchAll(/title: "([^"]+)", body: "([^"]+)"/g)];
    expect(steps.map(match => match[1])).toEqual(["Pick a story", "Get your take", "Approve and post"]);
    for (const [, title, body] of steps) expect(`${title} ${body}`.split(/\s+/).length).toBeLessThanOrEqual(15);
    expect(source).not.toContain("Get Started Free");
  });

  it("answers at most four pricing questions", () => {
    expect(PRICING_FAQS.length).toBeLessThanOrEqual(4);
  });

  it("offers Start free to visitors and Open your workspace once signed in", () => {
    const template = read("client/src/components/marketing/calm-page.tsx");
    expect(template).toContain('{ label: "Open your workspace", href: "/dashboard" }');
    expect(template).toContain('{ label: "Start free", href: "/sign-up" }');
  });

  it("matches field photos only to the fields they show", () => {
    expect(photoForPage("industries", "technology-saas")).toBe("technology");
    expect(photoForPage("industries", "advertising-media")).toBe("media");
    expect(photoForPage("industries", "financial-services")).toBe("finance");
    expect(photoForPage("industries", "healthcare-life-sciences")).toBe("healthcare");
    expect(photoForPage("industries", "consulting-professional-services")).toBe("consulting");
    expect(photoForPage("roles", "recruiters")).toBeUndefined();
    expect(photoForPage("industries", "real-estate")).toBeUndefined();
  });

  it("keeps decorative photos decorative", () => {
    const vignettes = read("client/src/components/marketing/field-photo.tsx");
    expect(vignettes).toMatch(/alt=""/);
    expect(vignettes).toContain('loading={eager ? "eager" : "lazy"}');
  });

  it("cuts long copy to its first sentence", () => {
    expect(firstSentence("One idea. Then another.")).toBe("One idea.");
    expect(firstSentence("No full stop")).toBe("No full stop");
  });
});
