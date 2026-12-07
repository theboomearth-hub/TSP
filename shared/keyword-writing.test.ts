import { describe, expect, it } from "vitest";
import { detailLink, detailText, keywordPassages, keywordPostReady, keywordTitle, WRITING_SHAPES } from "./keyword-writing";

describe("keyword writing helpers", () => {
  it("finds the first usable link in a detail, without trailing punctuation", () => {
    expect(detailLink("Our case study: https://example.com/case-study.")).toBe("https://example.com/case-study");
    expect(detailLink("See (https://example.com/a) and https://example.com/b")).toBe("https://example.com/a");
    expect(detailLink("No link, just 40% fewer handoffs")).toBeUndefined();
    expect(detailLink("https://user:secret@example.com/private")).toBeUndefined();
    expect(detailLink("ftp://example.com/file")).toBeUndefined();
  });

  it("keeps the detail's words but never its links as passage text", () => {
    expect(detailText("We cut onboarding to 2 days.\nWrite-up: https://example.com/x")).toBe("We cut onboarding to 2 days. Write-up:");
  });

  it("writes one labelled passage per thing the person gave, and nothing else", () => {
    expect(keywordPassages({ keyword: " retail media ", thought: "", detail: "" })).toBe("Topic: retail media");
    expect(keywordPassages({ keyword: "retail media", thought: "Measure  incrementality,\nnot clicks", detail: "Our team ran 3 tests https://example.com/t" }))
      .toBe("Topic: retail media\nThe author's point: Measure incrementality, not clicks\nFrom the author's own work: Our team ran 3 tests");
    // A link-only detail adds no passage: the link is carried separately.
    expect(keywordPassages({ keyword: "retail media", thought: "", detail: "https://example.com/t" })).toBe("Topic: retail media");
  });

  it("needs a keyword or a thought of a few words", () => {
    expect(keywordPostReady({ keyword: "AI", thought: "" })).toBe(true);
    expect(keywordPostReady({ keyword: "", thought: "Hiring is a sales job" })).toBe(true);
    expect(keywordPostReady({ keyword: "x", thought: "too short" })).toBe(false);
    expect(keywordPostReady({ keyword: " ", thought: " " })).toBe(false);
  });

  it("titles the post by its keyword, else by the start of the thought", () => {
    expect(keywordTitle({ keyword: "retail media", thought: "anything" })).toBe("retail media");
    expect(keywordTitle({ keyword: "", thought: "Hiring is a sales job" })).toBe("Hiring is a sales job");
    expect(keywordTitle({ keyword: "", thought: "word ".repeat(40) })).toMatch(/…$/);
  });

  it("offers every topic shape plus the keyword-only lesson", () => {
    expect(WRITING_SHAPES).toEqual(["post", "roundup", "takeaways", "take", "lesson"]);
  });
});
