import { describe, expect, it } from "vitest";
import { storyDetailFrom } from "./storyDetail";

const body = [
  "VIOOH and JCDecaux have expanded programmatic digital out-of-home buying across India's largest airports this quarter.",
  "The partnership lets advertisers buy screens in Delhi and Mumbai through the same platforms they use for online display.",
  "Executives said measurement would follow the industry's new audience standard.",
  "Programmatic DOOH spend in India grew 38% in 2026 to ₹1,200 crore, according to the company.",
  "The rollout began in 2025.",
  "More than 4,500 screens are now available to buy automatically.",
].join(" ");

describe("storyDetailFrom (user testing: story pages were empty)", () => {
  it("summarises the article's opening and lists its figures without repeating them", () => {
    const detail = storyDetailFrom(body, true);
    expect(detail.basis).toBe("article");
    expect(detail.summary).toContain("VIOOH and JCDecaux");
    expect(detail.keyFacts).toEqual([
      "Programmatic DOOH spend in India grew 38% in 2026 to ₹1,200 crore, according to the company.",
      "More than 4,500 screens are now available to buy automatically.",
    ]);
  });

  it("does not treat a bare year as a key fact", () => {
    expect(storyDetailFrom(body, true).keyFacts.join(" ")).not.toContain("The rollout began in 2025.");
  });

  it("says when the page couldn't be read and there is nothing to show", () => {
    expect(storyDetailFrom("", false)).toEqual({ summary: null, keyFacts: [], basis: "unreadable" });
  });

  it("falls back to the feed excerpt, labelled as such", () => {
    const excerpt = "Programmatic DOOH spend in India grew 38% in 2026 to ₹1,200 crore, according to a new report from the industry body this week.";
    expect(storyDetailFrom(excerpt, false).basis).toBe("excerpt");
  });
});
