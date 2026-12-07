/**
 * Writing from a keyword and the person's own words. No article is read, no link is opened and no news
 * is searched: the post is built only from what the person typed. A link in the detail can be carried in
 * the post as the person's own reference; Pundit never fetches it.
 */
import { TOPIC_SHAPES } from "./topic-stories";

export const KEYWORD_LIMITS = { keywordMin: 2, keyword: 100, thoughtMin: 10, thought: 300, detail: 1000 } as const;

export const KEYWORD_SHAPES = ["post", "take", "takeaways", "lesson"] as const;
export type KeywordShape = typeof KEYWORD_SHAPES[number];
export const KEYWORD_SHAPE_LABELS: Record<KeywordShape, string> = {
  post: "Standard", take: "My take", takeaways: "3 points", lesson: "Lesson",
};

/** Every shape a writer request may name: topic posts' shapes plus the keyword-only "lesson". */
export const WRITING_SHAPES = [...TOPIC_SHAPES, "lesson"] as const;
export type WritingShape = typeof WRITING_SHAPES[number];

export const WRITING_LENGTHS = ["short-post", "article"] as const;
export type WritingLength = typeof WRITING_LENGTHS[number];
export const WRITING_LENGTH_LABELS: Record<WritingLength, string> = { "short-post": "Post", article: "Article" };

export interface KeywordPostInput { keyword: string; thought: string; detail: string }

const LINK = /\bhttps?:\/\/[^\s<>"']+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The first web link in a detail, without trailing punctuation. */
export function detailLink(detail: string): string | undefined {
  for (const match of detail.matchAll(LINK)) {
    const candidate = match[0].replace(TRAILING_PUNCTUATION, "");
    try {
      const url = new URL(candidate);
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return candidate;
    } catch { /* Not a usable link; keep looking. */ }
  }
  return undefined;
}

/** The detail as words only: links are carried separately, never as passage text. */
export function detailText(detail: string): string {
  return oneLine(detail.replace(LINK, " "));
}

/** Enough to write from: a keyword, or a thought of a few words. */
export function keywordPostReady(input: Pick<KeywordPostInput, "keyword" | "thought">): boolean {
  return input.keyword.trim().length >= KEYWORD_LIMITS.keywordMin || input.thought.trim().length >= KEYWORD_LIMITS.thoughtMin;
}

/** How each passage is labelled for the writer. Labels are for the writer only and never belong in a post. */
export const KEYWORD_PASSAGE_LABELS = { topic: "Topic:", point: "The author's point:", detail: "From the author's own work:" } as const;

/**
 * The writer's passages, one per line, so each can be cited on its own. Only what the person gave:
 * the topic, their point and their detail, each labelled as theirs.
 */
export function keywordPassages(input: KeywordPostInput): string {
  const keyword = oneLine(input.keyword);
  const thought = oneLine(input.thought);
  const detail = detailText(input.detail);
  return [
    keyword && `${KEYWORD_PASSAGE_LABELS.topic} ${keyword}`,
    thought && `${KEYWORD_PASSAGE_LABELS.point} ${thought}`,
    detail && `${KEYWORD_PASSAGE_LABELS.detail} ${detail}`,
  ].filter(Boolean).join("\n");
}

/** A short title for the request and the draft: the keyword, else the start of the thought. */
export function keywordTitle(input: Pick<KeywordPostInput, "keyword" | "thought">): string {
  const keyword = oneLine(input.keyword);
  if (keyword) return keyword.slice(0, 200);
  const thought = oneLine(input.thought);
  return (thought.length > 80 ? `${thought.slice(0, 77).trimEnd()}…` : thought) || "LinkedIn post";
}
