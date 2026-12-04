import { fetchPooledBody, findPooledArticle, storePooledArticles } from "./articlePool";
import { summarizeArticle } from "./articleSummary";

/**
 * What a story page shows beyond its headline. User testing (1 Dec 2026): opening a story showed
 * only the headline, source and buttons, so it couldn't serve as a brief. Everything here is taken
 * from the article itself (extractive, no AI), so nothing is invented and nothing is charged.
 */
export interface StoryDetail {
  /** Up to three complete opening sentences of the article. */
  summary: string | null;
  /** Up to three sentences carrying figures (amounts, percentages, counts), not repeated from the summary. */
  keyFacts: string[];
  /** "article": read from the page; "excerpt": only the feed's snippet; "unreadable": paywalled or blocked. */
  basis: "article" | "excerpt" | "unreadable";
}

const FACT = /(?:\d[\d,.]*\s*(?:%|per ?cent|percent|million|billion|trillion|crore|lakh|bn|mn|k\b)|[$€£₹¥]\s?\d|\b\d{2,}[\d,.]*\b)/i;
const MAX_FACT = 240;
const READ_BUDGET_MS = 8000;

function sentences(text: string): string[] {
  return [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(text.slice(0, 60_000))]
    .map(part => part.segment.replace(/\s+/g, " ").trim())
    .filter(sentence => sentence.length >= 40 && /[.!?]["'”’)]*$/.test(sentence));
}

export function storyDetailFrom(content: string, readable: boolean): StoryDetail {
  const summary = summarizeArticle(content, readable ? "page_body" : "feed_excerpt").summary;
  const used = new Set(summary ? sentences(summary) : []);
  const keyFacts: string[] = [];
  for (const sentence of sentences(content)) {
    if (keyFacts.length >= 3) break;
    if (used.has(sentence) || sentence.length > MAX_FACT || !FACT.test(sentence)) continue;
    // A year alone ("in 2026") is a date, not a figure.
    if (!FACT.test(sentence.replace(/\b(?:19|20)\d{2}\b/g, ""))) continue;
    keyFacts.push(sentence);
    used.add(sentence);
  }
  return { summary, keyFacts, basis: readable ? "article" : summary || keyFacts.length ? "excerpt" : "unreadable" };
}

/**
 * The story's detail from the shared index, reading the page once if it was never read. A page that
 * can't be read (paywall, block) falls back to the feed excerpt the person already has.
 */
export async function storyDetail(story: { articleUrl: string; headline: string; source: string; summary?: string | null }, signal?: AbortSignal): Promise<StoryDetail> {
  let pooled = await findPooledArticle(story.articleUrl).catch(() => null);
  if (!pooled) {
    await storePooledArticles([{ link: story.articleUrl, title: story.headline, source: story.source, content: story.summary ?? "" }]).catch(() => 0);
    pooled = await findPooledArticle(story.articleUrl).catch(() => null);
  }
  // Read the page once: null means never tried; false means it was tried and wasn't readable.
  if (pooled && pooled.readable === null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), READ_BUDGET_MS);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (await fetchPooledBody(pooled.canonicalUrl, controller.signal) === "readable") pooled = await findPooledArticle(story.articleUrl).catch(() => pooled);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
  if (pooled?.readable && pooled.content) return storyDetailFrom(pooled.content, true);
  return storyDetailFrom(story.summary ?? pooled?.content ?? "", false);
}
