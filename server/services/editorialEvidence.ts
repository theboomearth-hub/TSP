import { createHash } from "node:crypto";

export const MAX_SOURCE_CHARACTERS = 24_000;
const MAX_PASSAGE_CHARACTERS = 1200;
export const MAX_SOURCE_PASSAGES = 128;

export type SourceWarningCode = "source_truncated" | "metadata_only" | "headlines_only" | "opinion_only" | "keyword_only" | "limited_source_content" | "extraction_unknown" | "passage_limit";
export interface SourceWarning { code: SourceWarningCode; message: string }
export interface SourceContentMetadata {
  /** "headlines": the page could not be read, so the content is the story's headline, snippet and other outlets' headlines. */
  extractionMethod: "article" | "main" | "paragraph_cluster" | "metadata" | "manual" | "index" | "headlines";
  /** Several stories picked for a topic, not one article. */
  topic?: boolean;
  /** No sources: the content is the author's own view of a topic. */
  opinion?: boolean;
  /** No sources: the content is the author's keyword, and optionally their point and a detail from their own work. */
  keyword?: boolean;
  originalLength: number;
  retainedLength: number;
  truncated: boolean;
}
export interface SourceExcerpt {
  id: string;
  text: string;
  /** UTF-16 offsets into the supplied content, end-exclusive. Not HTML offsets. */
  start: number;
  end: number;
}
export interface EvidenceBrief {
  sourceId: string;
  title: string;
  source: string;
  url?: string;
  sourceBrief: string;
  excerpts: SourceExcerpt[];
  warnings: SourceWarning[];
  contentMetadata?: SourceContentMetadata;
  suppliedCharacters: number;
  retainedCharacters: number;
  /** Exact source-text matching is not independent factual verification. */
  verification: "source-excerpts-only";
}
export interface EvidenceAttribution {
  /** Exact span of the generated content that the writer attributes to passages. */
  text: string;
  excerptIds: string[];
}

interface EvidenceInput {
  title: string; content: string; source: string; url?: string; contentMetadata?: SourceContentMetadata;
}

function appendParagraph(retained: string, start: number, paragraphEnd: number, excerpts: SourceExcerpt[]) {
  while (start < paragraphEnd && excerpts.length < MAX_SOURCE_PASSAGES) {
    while (start < paragraphEnd && /\s/.test(retained[start])) start++;
    if (start >= paragraphEnd) break;
    let end = Math.min(start + MAX_PASSAGE_CHARACTERS, paragraphEnd);
    if (end < paragraphEnd) {
      const space = retained.lastIndexOf(" ", end);
      if (space > start + MAX_PASSAGE_CHARACTERS / 2) end = space;
    }
    const text = retained.slice(start, end).trimEnd();
    excerpts.push({ id: `p${excerpts.length + 1}`, text, start, end: start + text.length });
    start = end;
  }
}

function sourceWarnings(input: EvidenceInput, retained: string, excerpts: SourceExcerpt[]): SourceWarning[] {
  const warnings: SourceWarning[] = [];
  if (input.content.length > retained.length || input.contentMetadata?.truncated) {
    warnings.push({ code: "source_truncated", message: "Source content was truncated; omitted context may change the interpretation." });
  }
  if (input.contentMetadata?.extractionMethod === "metadata") {
    warnings.push({ code: "metadata_only", message: "Only a page description was extracted, not the article body. Review against the original before publishing." });
  }
  const headlines = input.contentMetadata?.extractionMethod === "headlines";
  if (headlines) {
    warnings.push({ code: "headlines_only", message: "Written from headlines: the full article couldn't be read, so this draft uses the story's headline, snippet and other outlets' headlines. Check the original before publishing." });
  }
  const opinion = input.contentMetadata?.opinion === true;
  if (opinion) {
    warnings.push({ code: "opinion_only", message: "Opinion, no sources: Pundit found no related stories, so this post states your view and makes no factual claims." });
  }
  const keyword = input.contentMetadata?.keyword === true;
  if (keyword) {
    warnings.push({ code: "keyword_only", message: "Your thought: written from your keyword and your own words. Pundit added no outside facts, so check it says what you mean." });
  }
  // A headline brief, an opinion and a keyword post are short by design; the warnings above already say so.
  if (!headlines && !opinion && !keyword && retained.trim().length < 200) {
    warnings.push({ code: "limited_source_content", message: "Very little source text is available. This is a length warning, not an assessment of factual quality." });
  }
  if (!input.contentMetadata) {
    warnings.push({ code: "extraction_unknown", message: "Extraction provenance is unavailable; this may be a summary rather than the full article." });
  }
  if (excerpts.length === MAX_SOURCE_PASSAGES && retained.slice(excerpts.at(-1)!.end).trim()) {
    warnings.push({ code: "passage_limit", message: "The passage limit was reached; later source passages were omitted." });
  }
  return warnings;
}

/** Deterministic, ordered passages, not an LLM summary or a keyword truth score. */
export function buildEvidenceBrief(input: EvidenceInput): EvidenceBrief {
  const retained = input.content.slice(0, MAX_SOURCE_CHARACTERS);
  const excerpts: SourceExcerpt[] = [];
  // Retain paragraph boundaries; split huge paragraphs at whitespace when possible.
  for (const paragraph of retained.matchAll(/[^\r\n]+/g)) {
    appendParagraph(retained, paragraph.index!, paragraph.index! + paragraph[0].length, excerpts);
    if (excerpts.length >= MAX_SOURCE_PASSAGES) break;
  }
  return {
    sourceId: createHash("sha256").update(JSON.stringify([input.title, input.source, input.url ?? "", input.content])).digest("hex"),
    title: input.title, source: input.source, url: input.url,
    sourceBrief: excerpts.map(excerpt => `[${excerpt.id}] ${excerpt.text}`).join("\n\n"),
    excerpts, warnings: sourceWarnings(input, retained, excerpts), contentMetadata: input.contentMetadata,
    suppliedCharacters: input.content.length,
    retainedCharacters: excerpts.reduce((sum, excerpt) => sum + excerpt.text.length, 0),
    verification: "source-excerpts-only",
  };
}

/** Verifies the mapping literally. Does NOT establish that an attributed claim is true. */
export function verifySourceExcerpt(content: string, excerpt: SourceExcerpt): boolean {
  return Number.isInteger(excerpt.start) && Number.isInteger(excerpt.end) && excerpt.start >= 0 &&
    excerpt.end > excerpt.start && excerpt.end <= content.length &&
    content.slice(excerpt.start, excerpt.end) === excerpt.text;
}

export function validateEvidenceAttributions(content: string, attributions: EvidenceAttribution[], brief: EvidenceBrief): string[] {
  const errors: string[] = [];
  const ids = new Set(brief.excerpts.map(excerpt => excerpt.id));
  if (!attributions.length) errors.push("Provide at least one source attribution for a reported point");
  for (const attribution of attributions) {
    if (!content.includes(attribution.text)) errors.push("Attribution text must be an exact span of the generated content");
    if (!attribution.excerptIds.length || attribution.excerptIds.some(id => !ids.has(id))) {
      errors.push("Attributions must refer only to supplied excerpt IDs");
    }
  }
  return [...new Set([...errors, ...validateQuotations(content, attributions, brief), ...validateKeywordFidelity(content, brief)])];
}

export const KEYWORD_OUTCOME_ERROR = "Keyword post: remove results or outcomes the author did not give";
export const KEYWORD_NUMBER_ERROR = "Keyword post: remove numbers the author did not give";
export const KEYWORD_LABEL_ERROR = "Keyword post: remove the passage labels from the text";
// The writer's passage labels (KEYWORD_PASSAGE_LABELS) copied into the post. "Topic:" counts only at the start of
// a line, so a sentence like "Today's topic: cash flow" is still fine.
const PASSAGE_LABELS = /(?:^|\n)\s*topic:|the author['’]s point:|from the author['’]s own work:/i;

// What happened after the author's action: a finished result or reaction, not general advice. "Can improve"
// and "helps" are reasoning and pass; "became", "has delivered" and "the results were" report an outcome.
const OUTCOME_CLAIM = new RegExp([
  String.raw`\b(?:the\s+)?results?\s+(?:were|was|showed|spoke|have\s+been|has\s+been)\b`,
  String.raw`\b(?:the|this|that|our)\s+(?:transition|shift|change|switch|move|rollout)\s+(?:was|has\s+been|proved|turned\s+out)\b`,
  String.raw`(?:\b(?:has|have|had)|['’]ve)\s+(?:already\s+|really\s+)?(?:delivered|improved|increased|reduced|boosted|transformed|paid\s+off|helped|enabled|saved|doubled|halved|seen|led\s+to|built|shown|proven|proved|highlighted)\b`,
  // Passive general statements ("trust is gained slowly") are reasoning, not a reported result.
  String.raw`(?<![-\w])(?<!\b(?:is|are|be|been|being|gets?)\s)(?:became|grew|boosted|doubled|tripled|halved|delivered|resulted\s+in|paid\s+off|gained|achieved|transformed|allowed|enabled|helped|led\s+to|drove|sped\s+up)\b`,
  String.raw`\bbuilt\s+(?:\w+\s+)?(?:trust|confidence|momentum|credibility)\b`,
  String.raw`\b(?:we|they|it|this|that|teams?|clients?|customers?|everyone)\s+(?:\w+\s+)?(?:improved|increased|reduced|decreased|saved|lowered|shortened)\b`,
  String.raw`\b(?:we|I|they)\s+(?:saw|found|learned|noticed|discovered|realized)\b`,
].join("|"), "gi");
const LINKS = /\bhttps?:\/\/\S+/gi;
// "1." / "2)" / "1️⃣" at the start of a line are list numbering (the "3 points" format), not figures.
const LIST_MARKERS = /(^|\n)\s*\d{1,2}(?:[.):]|️?⃣)/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;

/**
 * A keyword post has only the author's own words as evidence, so it may repeat what they did but never add
 * what came of it, and may use no figure they didn't give. A narrow guard for the writer's most common
 * invention, not a full claim verifier: what the author typed is always allowed back.
 */
function validateKeywordFidelity(content: string, brief: EvidenceBrief): string[] {
  if (brief.contentMetadata?.keyword !== true) return [];
  const given = brief.excerpts.map(excerpt => excerpt.text).join("\n").toLowerCase();
  const errors: string[] = [];
  const prose = content.replace(LINKS, " ");
  const outcomes = [...prose.matchAll(OUTCOME_CLAIM)].map(match => match[0].toLowerCase().replace(/\s+/g, " "));
  if (outcomes.some(outcome => !given.includes(outcome))) errors.push(KEYWORD_OUTCOME_ERROR);
  const givenNumbers = new Set(given.replace(LINKS, " ").match(NUMBER) ?? []);
  const numbers = prose.replace(LIST_MARKERS, "$1").match(NUMBER) ?? [];
  if (numbers.some(number => !givenNumbers.has(number))) errors.push(KEYWORD_NUMBER_ERROR);
  if (PASSAGE_LABELS.test(prose)) errors.push(KEYWORD_LABEL_ERROR);
  return errors;
}

const PERSONAL_ACCESS = /\b(?:I|we)\s+(?:personally\s+)?(?:spoke|met|interviewed|built|tested|saw|witnessed|worked|led)\b/i;
const PERSONAL_EXPERIENCE = /\b(?:my|our)\s+(?:clients?|customers?|team|experience)\b/i;

function validateQuotations(content: string, attributions: EvidenceAttribution[], brief: EvidenceBrief): string[] {
  const errors: string[] = [];
  // Conservative quotation check. Speaker identity/meaning still requires human review.
  const quotes = /"([^"\n]{1,1200})"|“([^”\n]{1,1200})”|‘([^’\n]{1,1200})’|(?:^|\s)'([^'\n]{1,1200})'/g;
  for (const quote of content.matchAll(quotes)) {
    const text = quote[1] ?? quote[2] ?? quote[3] ?? quote[4];
    const cited = new Set(attributions.filter(attribution => attribution.text.includes(text)).flatMap(attribution => attribution.excerptIds));
    if (!brief.excerpts.some(excerpt => cited.has(excerpt.id) && excerpt.text.includes(text))) {
      errors.push("Quoted text must appear verbatim in a cited passage");
    }
  }
  // A narrow safety guard, not an exhaustive personal-claim or factual verifier.
  const unquoted = content.replace(quotes, " ");
  const claimsExperience = (text: string) => PERSONAL_ACCESS.test(text) || PERSONAL_EXPERIENCE.test(text);
  // A keyword post may echo experience the author stated in their own words; it may never add it.
  const authorStated = brief.contentMetadata?.keyword === true && brief.excerpts.some(excerpt => claimsExperience(excerpt.text));
  if (!authorStated && claimsExperience(unquoted)) {
    errors.push("Do not claim personal experience or access; attribute source experiences to the source");
  }
  return errors;
}