import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Public pages may only promise what the product does today.
const root = path.resolve(import.meta.dirname, "../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const sources = (dir: string) => readdirSync(path.join(root, dir))
  .filter(name => /\.tsx?$/.test(name) && !name.includes(".test."))
  .map(name => `${dir}/${name}`);
const publicFiles = [
  ...["landing", "about", "how-it-works", "pricing", "contact", "use-cases", "use-case", "audience", "audience-hub", "compare", "compare-hub", "blog-post"].map(page => `client/src/pages/${page}.tsx`),
  ...["audience-pages", "audience-roles", "audience-industries", "comparisons"].map(file => `shared/${file}.ts`),
  "client/src/lib/blog-guides.ts",
  ...sources("client/src/components/landing"),
];

const staleClaims: [RegExp, string][] = [
  [/first 1,000/i, "free-for-1,000 promise, while paid plans are on sale"],
  [/80\+/, "a source count nobody measures"],
  [/hallucination/i, "a guarantee no AI product can give"],
  [/Social Inbox/, "the old name for Discover"],
  [/Gemini 2\.5/, "an AI model we no longer use"],
  [/by 2025/, "a date already in the past"],
];

// We sell your take on today's news, grounded and safe: never reach, virality or social proof
// we don't have. There are no testimonials, logos, user counts or ratings to show.
const unbackedClaims: [RegExp, string][] = [
  [/viral/i, "a promise of virality (if a page must say it, add that exact phrase to ALLOWED_PHRASES)"],
  [/\b\d+(\.\d+)?\s?[x×]\s+(more\s+)?(reach|engagement|impressions|views|followers|growth)/i, "a reach multiplier"],
  [/\b(boost|double|triple|10x|skyrocket|explode)\w*\s+(your\s+)?(reach|engagement|impressions|followers)/i, "a reach or engagement promise"],
  [/testimonial|trusted by|loved by|as seen (in|on)\b/i, "social proof we don't have"],
  [/\b\d[\d,]*\+?\s+(happy\s+)?(users|customers|professionals|creators|marketers)\s+(use|trust|love|rely)/i, "a user count"],
  [/★|\b\d(\.\d)?\s*out of\s*5\b|\b\d\.\d\s*\/\s*5\b|\b\d\/5\s+stars|\brated\s+\d/i, "a rating"],
  [/(endorsed|approved|certified|recommended) by LinkedIn|LinkedIn[- ](partner|certified|approved|endorsed)/i, "LinkedIn backing us (we only use its official connection)"],
  [/no browser extension|never a browser extension/i, "a false promise: the optional 'Save from any page' extension exists"],
  [/fact[- ]checked/i, "a fact-checking promise (say \"checked against its source\" or \"checked against the story\")"],
  [/\bverified\b/i, "a verification badge or status we don't have"],
  [/undetectable/i, "a promise that AI use can't be spotted"],
  [/sounds? exactly like you/i, "a promise no writing tool can keep"],
];

// Exact phrases that may use a banned word because they deny the claim (e.g. "Will this make me go
// viral?"). Empty today: the home page no longer needs any.
const ALLOWED_PHRASES: RegExp[] = [];
const scrub = (text: string) => ALLOWED_PHRASES.reduce((rest, phrase) => rest.replace(phrase, ""), text);

// Checked against the product: posting uses LinkedIn's OAuth connection, story drafts credit their
// source, and drafts are checked against the story (server/services/punditBrain.ts,
// editorialEvidence.ts). The guards above must never block these.
const verifiedClaims = ["Official LinkedIn connection", "Source on every story draft", "Checked against the story"];

describe("public page claims", () => {
  it.each(staleClaims)("never say %s (%s)", pattern => {
    const offenders = publicFiles.filter(file => pattern.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it.each(unbackedClaims)("never claim %s (%s)", pattern => {
    const offenders = publicFiles.filter(file => pattern.test(scrub(read(file))));
    expect(offenders).toEqual([]);
  });

  it.each(verifiedClaims)("allow the verified claim \"%s\" on the home page", claim => {
    for (const [pattern] of [...staleClaims, ...unbackedClaims]) expect(pattern.test(scrub(claim)), String(pattern)).toBe(false);
    expect(read("client/src/components/landing/landing-content.ts")).toContain(claim);
  });

  it("tell people how the newsletter uses their email address", () => {
    const privacy = read("client/src/pages/privacy.tsx");
    expect(privacy).toMatch(/<h2[^>]*>Newsletter<\/h2>/);
    expect(privacy).toMatch(/confirm/i);
    expect(privacy).toMatch(/unsubscribe/i);
    expect(privacy).not.toContain("Last updated: September 3, 2026");
  });
});
