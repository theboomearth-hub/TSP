import { describe, expect, it } from "vitest";
import { buildEvidenceBrief, MAX_SOURCE_CHARACTERS, validateEvidenceAttributions, verifySourceExcerpt } from "./editorialEvidence";

const source = { title: "Trial", source: "Research Desk", content: "  A pilot reported a 12% reduction.\n\nThe trial covered 30 stores, with no control group.  " };

describe("deterministic editorial evidence", () => {
  it("retains exact paragraphs and original offsets without making up a summary", () => {
    const brief = buildEvidenceBrief(source);
    expect(brief).toEqual(buildEvidenceBrief(source));
    expect(brief.excerpts).toEqual([
      { id: "p1", text: "A pilot reported a 12% reduction.", start: 2, end: 35 },
      { id: "p2", text: "The trial covered 30 stores, with no control group.", start: 37, end: 88 },
    ]);
    expect(brief.excerpts.every(excerpt => verifySourceExcerpt(source.content, excerpt))).toBe(true);
    expect(brief.sourceBrief).toContain("no control group");
    expect(brief.verification).toBe("source-excerpts-only");
    expect(buildEvidenceBrief({ ...source, content: source.content + "Changed" }).sourceId).not.toBe(brief.sourceId);
  });

  it("rejects forged text, out-of-bounds, and fractional excerpt mappings", () => {
    const excerpt = buildEvidenceBrief(source).excerpts[0];
    expect(verifySourceExcerpt(source.content, { ...excerpt, text: "invented" })).toBe(false);
    expect(verifySourceExcerpt(source.content, { ...excerpt, start: -1 })).toBe(false);
    expect(verifySourceExcerpt(source.content, { ...excerpt, end: 9999 })).toBe(false);
    expect(verifySourceExcerpt(source.content, { ...excerpt, start: 1.5 })).toBe(false);
  });

  it("bounds long sources without silently dropping the warning", () => {
    const content = "A long paragraph with source evidence. ".repeat(1000);
    const brief = buildEvidenceBrief({ ...source, content });
    expect(brief.retainedCharacters).toBeLessThanOrEqual(MAX_SOURCE_CHARACTERS);
    expect(brief.excerpts.every(excerpt => excerpt.end <= MAX_SOURCE_CHARACTERS && verifySourceExcerpt(content, excerpt))).toBe(true);
    expect(brief.warnings.map(warning => warning.code)).toContain("source_truncated");
  });

  it("warns about metadata-only content, known upstream truncation, and unknown provenance", () => {
    const brief = buildEvidenceBrief({ ...source, contentMetadata: {
      extractionMethod: "metadata", originalLength: 1000, retainedLength: source.content.length, truncated: true,
    } });
    expect(brief.warnings.map(warning => warning.code)).toEqual(["source_truncated", "metadata_only", "limited_source_content"]);
    expect(buildEvidenceBrief(source).warnings.map(warning => warning.code)).toContain("extraction_unknown");
  });

  it("bounds large numbers of paragraphs and keeps the omission visible", () => {
    const brief = buildEvidenceBrief({ ...source, content: Array.from({ length: 150 }, (_, index) => `Paragraph ${index}`).join("\n") });
    expect(brief.excerpts).toHaveLength(128);
    expect(brief.warnings.map(warning => warning.code)).toContain("passage_limit");
  });

  it("checks attribution references and exact output spans, not keyword-based truth", () => {
    const brief = buildEvidenceBrief(source);
    expect(validateEvidenceAttributions("A reported pilot.", [{ text: "A reported pilot.", excerptIds: ["p1"] }], brief)).toEqual([]);
    expect(validateEvidenceAttributions("A reported pilot.", [{ text: "not in output", excerptIds: ["p99"] }], brief)).toHaveLength(2);
    expect(validateEvidenceAttributions("A reported pilot.", [], brief)).not.toEqual([]);
    // A semantic contradiction cannot be proved/disproved by this structural validator.
    expect(validateEvidenceAttributions("The trial had a control group.", [{ text: "The trial had a control group.", excerptIds: ["p2"] }], brief)).toEqual([]);
  });

  it("rejects invented quotations and obvious personal-access claims", () => {
    const brief = buildEvidenceBrief(source);
    const validate = (content: string) => validateEvidenceAttributions(content, [{ text: content, excerptIds: ["p1"] }], brief);
    expect(validate('The source said "a guaranteed success".')).toContain("Quoted text must appear verbatim in a cited passage");
    expect(validate('The source says "A pilot reported a 12% reduction.".')).toEqual([]);
    expect(validate("I personally interviewed the team.")).not.toEqual([]);
  });

  it("requires quotes to match the cited passage, not an unrelated passage", () => {
    const brief = buildEvidenceBrief(source);
    const content = 'The report says "no control group".';
    expect(validateEvidenceAttributions(content, [{ text: content, excerptIds: ["p1"] }], brief)).not.toEqual([]);
    expect(validateEvidenceAttributions(content, [{ text: content, excerptIds: ["p2"] }], brief)).toEqual([]);
  });

  it("permits a verbatim attributed source experience without assigning it to the user", () => {
    const brief = buildEvidenceBrief({ ...source, content: 'The researcher said, "I tested this."' });
    const content = 'Research Desk quotes the researcher: "I tested this."';
    expect(validateEvidenceAttributions(content, [{ text: content, excerptIds: ["p1"] }], brief)).toEqual([]);
  });

  it("labels a keyword post as the author's own words, and lets it echo only experience the author stated", () => {
    const meta = (content: string) => ({ extractionMethod: "manual" as const, originalLength: content.length, retainedLength: content.length, truncated: false, keyword: true });
    const bare = "Topic: retail media";
    const bareBrief = buildEvidenceBrief({ title: "retail media", source: "Your thought", content: bare, contentMetadata: meta(bare) });
    expect(bareBrief.warnings.map(warning => warning.code)).toEqual(["keyword_only"]);
    const claim = "In our team, holdout tests changed how we buy retail media.";
    expect(validateEvidenceAttributions(claim, [{ text: claim, excerptIds: ["p1"] }], bareBrief)).toContain("Do not claim personal experience or access; attribute source experiences to the source");
    const stated = "Topic: retail media\nFrom the author's own work: Our team ran 3 holdout tests";
    const statedBrief = buildEvidenceBrief({ title: "retail media", source: "Your thought", content: stated, contentMetadata: meta(stated) });
    expect(validateEvidenceAttributions(claim, [{ text: claim, excerptIds: ["p2"] }], statedBrief)).toEqual([]);
  });

  describe("a keyword post adds no outcomes or figures the author didn't give", () => {
    const given = "Topic: cash-flow forecasting\nThe author's point: CFOs trust a 13-week cash forecast more than any dashboard.\n"
      + "From the author's own work: We moved 40 finance teams to weekly forecasts this year:";
    const meta = { extractionMethod: "manual" as const, originalLength: given.length, retainedLength: given.length, truncated: false, keyword: true };
    const brief = buildEvidenceBrief({ title: "cash-flow forecasting", source: "Your thought", content: given, contentMetadata: meta });
    const check = (text: string) => validateEvidenceAttributions(text, [{ text, excerptIds: ["p1"] }], brief);
    const outcome = "Keyword post: remove results or outcomes the author did not give";
    const figure = "Keyword post: remove numbers the author did not give";

    // The fallback writer's output on 7 Dec 2026: each sentence reports a result nobody gave it.
    it.each([
      "This year, we moved 40 finance teams to weekly forecasts. The results were telling.",
      "Teams became more agile and responsive.",
      "Weekly updates allowed for real-time adjustments.",
      "This practice built confidence among CFOs.",
      "This shift has delivered better visibility and control over cash positions.",
      "We've seen forecast errors shrink.",
      "We learned that weekly beats monthly.",
      // Slipped past the first version of the check on 7 Dec 2026.
      "The results have been promising.",
      "The transition was significant.",
      "This shift has highlighted the value of frequent updates.",
    ])("rejects an invented outcome: %s", text => {
      expect(check(text)).toContain(outcome);
    });

    it("rejects a figure the author didn't give, but allows theirs, list numbering and the link", () => {
      expect(check("3 out of 4 CFOs prefer a weekly forecast.")).toContain(figure);
      expect(check("In 2026, forecasting moved weekly.")).toContain(figure);
      expect(check("We moved 40 finance teams to weekly forecasts. A 13-week view shows what's coming.")).toEqual([]);
      expect(check("1. Start with cash in.\n\n2. Review it weekly.\n\n3️⃣ Share it with the CFO.")).toEqual([]);
      expect(check("Our write-up: https://example.com/2026/forecast-study-99")).toEqual([]);
    });

    it("allows general reasoning and advice, and anything the author said themselves", () => {
      for (const text of [
        "A 13-week forecast can improve decisions because it shows timing, not just totals.",
        "Weekly forecasts help CFOs act before cash gets tight.",
        "Trust is gained slowly and lost quickly.",
        "Teams that cut reporting to one page move faster.",
        "Dashboards show what happened; a forecast shows what's coming.",
        "A shift to weekly forecasts asks more of the team at first.",
      ]) expect(check(text)).toEqual([]);
      const said = "Topic: onboarding\nFrom the author's own work: Churn halved after we cut onboarding to 2 days.";
      const saidBrief = buildEvidenceBrief({ title: "onboarding", source: "Your thought", content: said, contentMetadata: { ...meta, originalLength: said.length, retainedLength: said.length } });
      const echo = "Churn halved after we cut onboarding to 2 days.";
      expect(check("Churn halved after we cut onboarding.")).toContain(outcome);
      expect(validateEvidenceAttributions(echo, [{ text: echo, excerptIds: ["p2"] }], saidBrief)).toEqual([]);
    });

    it("rejects the writer's passage labels copied into the post, but not the word topic in a sentence", () => {
      const label = "Keyword post: remove the passage labels from the text";
      expect(check("From the author's own work: we moved 40 finance teams to weekly forecasts.")).toContain(label);
      expect(check("The author’s point: CFOs trust a 13-week cash forecast.")).toContain(label);
      expect(check("Topic: cash-flow forecasting\n\nCFOs trust a 13-week cash forecast.")).toContain(label);
      expect(check("Today's topic: why a 13-week view beats a dashboard.")).toEqual([]);
    });

    it("leaves posts written from a source alone", () => {
      const story = buildEvidenceBrief(source);
      const text = "The trial covered 30 stores. The results were mixed.";
      expect(validateEvidenceAttributions(text, [{ text, excerptIds: ["p2"] }], story)).toEqual([]);
    });
  });
});
