/**
 * Article sourcing: feeds, crawling, news search and the story inbox they fill. Off unless
 * ARTICLE_SOURCING_ENABLED=true, because Pundit now writes from the person's keyword and their own words.
 * Turning it back on restores the old behaviour without a deploy of new code; nothing is deleted while it's off.
 */
export function articleSourcingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ARTICLE_SOURCING_ENABLED === "true";
}

export const ARTICLE_SOURCING_OFF_MESSAGE = "Finding stories is turned off. Write from a keyword instead.";

/** Route guard: a sourcing endpoint answers 404 while sourcing is off, so nothing can start a crawl or story search. */
export function requireArticleSourcing(_req: unknown, res: { status(code: number): { json(body: unknown): unknown } }, next: () => void): void {
  if (articleSourcingEnabled()) { next(); return; }
  res.status(404).json({ code: "article_sourcing_off", message: ARTICLE_SOURCING_OFF_MESSAGE });
}
