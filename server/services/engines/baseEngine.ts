import { validateUrlSync } from "../urlValidator.js";
import { resolvePublicationSources } from "../publicationSources.js";
import { CrawlError, crawlErrorMessage, fetchPublicText, mapCrawlSettled } from "../crawlerFetch.js";
import { fetchArticlesForQuery, isGoogleNewsArticleUrl, resolveGoogleNewsArticleUrl } from "../keywordSearch.js";
import { siteSearchQuery } from "../knownFeeds.js";
import { fetchBingArticlesForQuery } from "../bingNewsSearch.js";
import { prefetchPooledBodies, queryArticlePool, registerPublications } from "../articlePool.js";
import { noteDiscoveredSites, noteWatchTerms } from "../indexDiscovery.js";
import { parseFeedContent } from "../universalFeedParser.js";
import { scrapeWebpageArticles } from "../webpageScraper.js";
import { getCachedArticles } from "./articleCache.js";
import { scoreArticleRelevance } from "../articleRelevance.js";
import { isMutedSource, mutedSourceKeys, type FeedPreferences } from "../feedbackWeights";
import { inboxFeedbackRepository } from "../../repositories/inboxFeedback";
import { freshnessMultiplier, type ArticleQuality, type PersonalTrend } from "@shared/article-quality";
import { cleanHeadline, storyKey } from "@shared/story-key";
import { isPaidSyndication, isPersonalBlog, isTabloid, looksLikePressRelease } from "@shared/source-quality";
import { publicationDate } from "../articleDates";
import { summarizeArticle } from "../articleSummary";
import { diversityFeatures, sourceOrigin } from "../inboxDiversity";
import { personalTrends } from "../personalTrends";
import { recordWatchAlertsAfterRefresh } from "../watch-alerts";
import type {
  IIndustryEngine,
  EngineConfig,
  FetchedArticle,
  ScoredArticle,
  EngineRunResult,
  RSSFeedConfig,
} from "./types.js";
import type { UserProfile } from "@shared/schema";
import { getSearchEdition } from "@shared/search-editions";
import { storage, type TenantScope } from "../../storage.js";
import { randomUUID } from "node:crypto";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { canonicalHttpUrl, isVideoPageUrl } from "@shared/canonical-url";
import { INBOX_CAPACITY, INBOX_CANDIDATE_LIMIT, InboxOperationConflictError, inboxRefreshMessage, type InboxRefreshOptions } from "@shared/inbox-refresh";

const KEYWORD_SEARCH_BUDGET_MS = 20000;
// The shared article index: how far back to look, how many candidates to take, and how many
// accepted stories to read right after a commit so "Write a post" needs no live fetch.
const INDEX_WINDOW_DAYS = 30;
const INDEX_CANDIDATE_LIMIT = 150;
const INDEX_PREFETCH_LIMIT = 10;
const INDEX_PREFETCH_BUDGET_MS = 15000;
// With this many index candidates the search engines are not asked at all (0 disables).
const INDEX_ONLY_THRESHOLD = Number(process.env.INDEX_ONLY_THRESHOLD ?? "40");
// An index candidate counts as strong at this score (one exact topic match at the default weight
// scores 0.41) unless its only evidence is a loose word match in the body.
const STRONG_INDEX_SCORE = 0.3;
type SearchReservation = { queries: string[]; searchEdition: string; profile: UserProfile };
/** Press releases stay findable but never outrank reporting (they filled Top picks in user testing). */
const PRESS_RELEASE_FACTOR = 0.3;
const pressReleaseFactor = (article: { title: string; source: string; content?: string; link?: string; userSourceProvenance?: unknown }) =>
  (looksLikePressRelease(article) ? PRESS_RELEASE_FACTOR : 1)
  // A personal blog someone doesn't follow is one person's view, not reporting (user testing: note.com).
  * (isPersonalBlog(article.link) && !article.userSourceProvenance ? PERSONAL_BLOG_FACTOR : 1);
const PERSONAL_BLOG_FACTOR = 0.5;
/**
 * A story whose only link to the person is one topic's words scattered in the body (not the exact
 * phrase, not the headline) is noise: that is how a celebrity story matched "Social Media
 * Presence" in user testing. Stories from followed sources are kept regardless.
 */
export function onlyLooseMatch(article: { evidence?: Array<{ matchKind: string; field: string }> }): boolean {
  const evidence = article.evidence ?? [];
  return evidence.length === 1 && evidence[0].matchKind === "words" && evidence[0].field === "content";
}

export abstract class BaseIndustryEngine implements IIndustryEngine {
  abstract readonly config: EngineConfig;

  /** Fetches and parses RSS, Atom, or JSON Feed alike (whichever the source actually is) via one shared parser, so content is consistently HTML-free. */
  protected async fetchFeed(feed: RSSFeedConfig, signal?: AbortSignal): Promise<FetchedArticle[]> {
      const res = await fetchPublicText(feed.url, { signal });
      const parsedItems = await parseFeedContent(res.text);
      if (!parsedItems) throw new CrawlError("feed", "The source did not return a readable RSS, Atom, or JSON feed.");

      const items = parsedItems.slice(0, 15).map((item) => ({
        ...item,
        title: item.title,
        link: item.link,
        pubDate: item.pubDate,
        source: feed.name,
        sourceOrigin: sourceOrigin(item.link),
        content: item.content,
        categories: item.categories.length ? item.categories : [feed.category],
      }));

      const validItems = items.filter((item) => {
        if (!item.link) return false;
        return validateUrlSync(item.link);
      });

      return validItems.slice(0, 10);
  }

  /** Same contract as fetchFeed, but for a source with no RSS/Atom/JSON feed — scrapes the page directly instead. */
  protected async fetchWebpage(source: RSSFeedConfig, signal?: AbortSignal): Promise<FetchedArticle[]> {
      const items = await scrapeWebpageArticles(source.url, signal);
      const withCategories = items.slice(0, 15).map((item) => ({
        ...item,
        title: item.title,
        link: item.link,
        pubDate: item.pubDate,
        source: source.name,
        content: item.content,
        categories: item.categories.length ? item.categories : [source.category],
      }));
      return withCategories.filter((item) => item.link && validateUrlSync(item.link)).slice(0, 10);
  }

  protected async fetchUserSources(scope: TenantScope, searchEdition = "en-US"): Promise<FetchedArticle[]> {
    // Oldest-first rotation keeps a large source list from starving later rows.
    const sources = (await storage.getUserSources(scope)).filter((s) => s.isActive)
      .sort((a, b) => new Date(a.lastFetchedAt ?? 0).getTime() - new Date(b.lastFetchedAt ?? 0).getTime())
      .slice(0, 30);
    if (!sources.length) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const articles: FetchedArticle[] = [];
    let succeeded = 0;
    try {
      const outcomes = await mapCrawlSettled(sources, 3, async (source) => {
        // Leave unattempted sources untouched so the next refresh picks them first.
        if (controller.signal.aborted) return;
        let errorMessage: string | null = null;
        try {
          const config = { name: source.name, url: source.feedUrl, category: "user-source" };
          // A publisher that blocks automated readers is followed through a search of its site;
          // that search resolves each result to the publisher's own article link.
          const siteQuery = siteSearchQuery(source.feedUrl);
          const items = siteQuery
            ? (await fetchArticlesForQuery(`${siteQuery} when:7d`, 8, searchEdition, controller.signal)).map(item => ({ ...item, source: source.name }))
            : source.sourceType === "webpage"
              ? await this.fetchWebpage(config, controller.signal)
              : await this.fetchFeed(config, controller.signal);
          articles.push(...items.map((item): FetchedArticle => ({
            ...item,
            userSourceProvenance: { kind: "active-user-source", sourceId: source.id },
          })));
          succeeded++;
        } catch (error) {
          errorMessage = crawlErrorMessage(error);
        }
        await storage.updateUserSource(scope, source.id, {
          lastFetchedAt: new Date(), lastFetchStatus: errorMessage ? "error" : "ok", lastFetchError: errorMessage,
        }).catch(() => { /* Best-effort status tracking, but never detached work. */ });
      });
      if (controller.signal.aborted) throw new CrawlError("sources", "Article sources could not complete. Please try again.");
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    if (!succeeded) throw new CrawlError("sources", "None of your sources could be read. Check their fetch errors in Manage Sources.");
    return articles;
  }

  /**
   * Reserve from the current persisted profile under its storage lock, never a
   * caller's stale snapshot. All allocated queries count as consumed, including
   * cache hits, failures and cancellation before starting. Advancing first keeps
   * failing/slow queries from starving later selections across refreshes.
   */
  protected async reserveSearch(scope: TenantScope): Promise<SearchReservation> {
    const reservation = await storage.reserveSearchQueryPlan(scope).catch(() => {
      // Storage/driver errors can contain profile values; never surface them.
      throw new CrawlError("search-plan", "The search query plan could not be reserved. Please try again.");
    });
    if (!reservation?.profile) {
      throw new CrawlError("search-plan", "Your saved profile could not be loaded. Please try again.");
    }
    return reservation;
  }

  protected async fetchKeywordSearchArticles({ queries, searchEdition }: SearchReservation): Promise<FetchedArticle[]> {
    if (!queries.length) return [];

    const edition = getSearchEdition(searchEdition);
    // Preserve query order/case and boundaries; delimiters in labels cannot collide.
    const cacheKey = `keywords:${JSON.stringify([edition.id, queries])}`;
    let partialFailure = false;
    return getCachedArticles(cacheKey, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), KEYWORD_SEARCH_BUDGET_MS);
      try {
        const searchWith = (provider: typeof fetchArticlesForQuery) => mapCrawlSettled(queries, 2, async (query) => {
          // Unstarted allocations are failures too, not successful empty results.
          if (controller.signal.aborted) throw new CrawlError("search-timeout", "The search time budget expired.");
          return provider(query, 8, edition.id, controller.signal);
        });
        // Separate pools under one budget: Google's slow link decoding can't hold back Bing,
        // whose results carry publisher links already (see bingNewsSearch.ts).
        const results = (await Promise.all([searchWith(fetchBingArticlesForQuery), searchWith(fetchArticlesForQuery)])).flat();
        const failed = results.filter((result) => result.status === "rejected").length;
        // A deadline keeps what finished (uncached), so slow queries cannot discard fast ones;
        // the next refresh reaches the rest. Only a batch with nothing finished fails.
        partialFailure = failed > 0 || controller.signal.aborted;
        if (failed === results.length && results.length > 0) {
          // Never include provider/query details.
          throw new CrawlError("search-batch", "Article search could not complete. Please try again.");
        }
        const articles: FetchedArticle[] = [];
        results.forEach((result) => {
          if (result.status === "fulfilled") articles.push(...result.value);
        });
        return articles;
      } finally {
        // All started fetches settle before returning; no detached race losers.
        clearTimeout(timer);
        controller.abort();
      }
    }, () => !partialFailure);
  }

  /** Reads the accepted stories' pages into the shared index now, bounded and best effort. */
  protected async prefetchAcceptedBodies(result: EngineRunResult): Promise<void> {
    // A Google News link has no article body to read and is not a publisher's story.
    const stories = (result.items ?? []).filter(item => typeof item.articleUrl === "string" && item.articleUrl && !isGoogleNewsArticleUrl(item.articleUrl))
      .slice(0, INDEX_PREFETCH_LIMIT)
      .map(item => ({ link: item.articleUrl, title: item.headline, source: item.source, content: item.summary ?? "", publishedAt: item.publishedAt }));
    if (!result.success || !stories.length) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), INDEX_PREFETCH_BUDGET_MS);
    try {
      await prefetchPooledBodies(stories, { limit: INDEX_PREFETCH_LIMIT, signal: controller.signal });
    } catch {
      // The crawl cycle picks up whatever wasn't read here.
    } finally {
      clearTimeout(timer);
    }
  }

  /** What "Not relevant" feedback taught (muted sources, keyword deltas). Never a reason to fail a refresh. */
  protected async loadFeedPreferences(scope: TenantScope): Promise<FeedPreferences> {
    try {
      return await inboxFeedbackRepository.load(scope);
    } catch {
      console.warn("[feed-preferences] unavailable for this refresh; ranking without them");
      return { mutedSources: [], keywordAdjustments: {} };
    }
  }

  async scoreArticles(
    articles: FetchedArticle[],
    userProfile: UserProfile,
    now = Date.now(),
    keywordAdjustments?: FeedPreferences["keywordAdjustments"],
  ): Promise<ScoredArticle[]> {
    const scored: Array<ScoredArticle & { rankingScore: number }> = [];
    const learned = keywordAdjustments && Object.keys(keywordAdjustments).length ? { keywordAdjustments } : undefined;
    for (const article of articles) {
      const relevance = learned ? scoreArticleRelevance(article, userProfile, learned) : scoreArticleRelevance(article, userProfile);
      scored.push({ ...article, ...relevance, rankingScore: relevance.relevanceScore * freshnessMultiplier(article.publicationDate?.publishedAt, now) * pressReleaseFactor(article) });
      await yieldToEventLoop();
    }

    return scored
      .filter((item) => item.relevanceScore > 0)
      .sort((a, b) => b.rankingScore - a.rankingScore || (a.link < b.link ? -1 : a.link > b.link ? 1 : 0));
  }

  async processForUser(
    scope: TenantScope,
    _userProfile: UserProfile,
    options: InboxRefreshOptions = {},
  ): Promise<EngineRunResult> {
    const startTime = Date.now();
    const operationId = options.operationId ?? randomUUID();
    const autoRefresh = options.autoRefresh ?? false;
    let activeCount = 0;
    let discoveryWarnings: string[] = [];

    try {
      const begin = await storage.beginInboxRefresh(scope, operationId, autoRefresh);
      if (begin.receipt) return begin.receipt;
      activeCount = begin.activeCount;
      if (autoRefresh && activeCount > INBOX_CAPACITY) {
        return await storage.commitInboxRefresh(scope, operationId, autoRefresh, begin.snapshot, [], {
          articlesProcessed: 0, articlesMatched: 0, durationMs: Date.now() - startTime,
        });
      }
      // Reserve ONCE before any discovery/crawl starts. Every stage uses the
      // same locked persisted snapshot, not a potentially stale caller profile.
      const reservation = await this.reserveSearch(scope);
      const userProfile = reservation.profile;
      const learned = await this.loadFeedPreferences(scope);
      const muted = mutedSourceKeys(learned);
      const existingSources = await storage.getUserSources(scope);
      // The shared index learns every feed anyone picks. Never a reason to fail a refresh.
      // Site-search sources are searches, not feeds the shared crawler can poll.
      await registerPublications(existingSources.filter(source => source.isActive && !siteSearchQuery(source.feedUrl))
        .map(source => ({ name: source.name, feedUrl: source.feedUrl, sourceType: source.sourceType })))
        .catch(error => console.warn(`[shared-index] could not register sources: ${error instanceof Error ? error.message : "unknown error"}`));
      discoveryWarnings = await resolvePublicationSources(scope, userProfile);
      if (activeCount > 0) await this.repairStoredGoogleNewsUrls(scope);

      // The shared index first: it is a database read, and with enough candidates the search
      // engines are not asked at all. Its failure never decides a refresh.
      const indexArticles = await queryArticlePool(userProfile, { days: INDEX_WINDOW_DAYS, limit: INDEX_CANDIDATE_LIMIT })
        .catch(() => { console.warn("[shared-index] candidates unavailable for this refresh"); return [] as FetchedArticle[]; });
      // Only strong index matches may stand in for live search: in user testing, plenty of weak
      // index matches for generic topics kept live search (the one that found the person's real
      // niche news) from ever running.
      const strongIndex = INDEX_ONLY_THRESHOLD > 0 && indexArticles.length >= INDEX_ONLY_THRESHOLD
        ? (await this.scoreArticles(indexArticles, userProfile, Date.now(), learned.keywordAdjustments))
          .filter(article => article.relevanceScore >= STRONG_INDEX_SCORE && !onlyLooseMatch(article)).length
        : 0;
      const searchSkipped = INDEX_ONLY_THRESHOLD > 0 && strongIndex >= INDEX_ONLY_THRESHOLD;
      console.log(`[shared-index] ${indexArticles.length} candidates (${strongIndex} strong) for ${scope.userId}${searchSkipped ? " (search engines skipped)" : ""}`);
      const [sourceOutcome, searchOutcome] = await Promise.allSettled([
        this.fetchUserSources(scope, reservation.searchEdition),
        searchSkipped ? Promise.resolve([] as FetchedArticle[]) : this.fetchKeywordSearchArticles(reservation),
      ]);
      const stageWarnings: string[] = [];
      if (sourceOutcome.status === "rejected") stageWarnings.push("Some saved sources could not be fetched. Check Manage Sources for details.");
      if (searchOutcome.status === "rejected") stageWarnings.push("Keyword search could not complete. Your saved-source results are still available.");
      const sourceArticles = sourceOutcome.status === "fulfilled" ? sourceOutcome.value : [];
      const searchArticles = searchOutcome.status === "fulfilled" ? searchOutcome.value : [];
      if (!searchSkipped && ((sourceOutcome.status === "rejected" && searchOutcome.status === "rejected")
        || (sourceOutcome.status === "rejected" && searchArticles.length === 0)
        || (searchOutcome.status === "rejected" && sourceArticles.length === 0))) {
        throw new CrawlError("refresh-incomplete", inboxRefreshMessage("failure"));
      }
      // Discovery: the publishers behind search results, and this person's terms, without the person.
      if (searchArticles.length) await noteDiscoveredSites(searchArticles.map(article => article.sourceOrigin ?? article.link), "search").catch(() => undefined);
      await noteWatchTerms(userProfile).catch(() => undefined);
      const userSourceArticles = sourceArticles;
      const keywordArticles = searchArticles;

      const hasAnyInterestSignal =
        existingSources.some(source => source.isActive) ||
        (userProfile.keywords?.length ?? 0) > 0 ||
        (userProfile.companies?.length ?? 0) > 0 ||
        (userProfile.influencers?.length ?? 0) > 0 ||
        (userProfile.publications?.length ?? 0) > 0;

      const seen = new Set<string>();
      const articles: FetchedArticle[] = [];
      // Completion timing must not choose the representative. Prefer source body,
      // then longer text, with a stable full-record tie break. Story grouping is
      // deferred until AFTER history exclusion inside commit.
      // A page that can't be read (paywall, block) is still offered: Pundit writes about it from its
      // headline and snippet. Video pages have no text at all, however they label themselves.
      const fetched = [...userSourceArticles, ...keywordArticles, ...indexArticles]
        .filter(article => !isVideoPageUrl(article.link)).sort((a, b) =>
        Number(b.inputKind === "page_body") - Number(a.inputKind === "page_body") || b.content.length - a.content.length ||
        (JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0));
      // One copy per story: the same press release syndicated to many sites is one story. Paid-PR
      // syndication and tabloid outlets are left out unless the person follows that source.
      const seenStories = new Set<string>();
      const followed = new Set(userSourceArticles.map(article => article.link));
      for (const article of fetched) {
        const canonical = canonicalHttpUrl(article.link);
        if (!canonical || seen.has(canonical) || isMutedSource(article.source, muted)) continue;
        if (!followed.has(article.link) && (isPaidSyndication(article.link) || isTabloid(article.link))) continue;
        const story = storyKey(article.title, article.source, article.link);
        if (story && seenStories.has(story)) continue;
        seen.add(canonical);
        if (story) seenStories.add(story);
        articles.push(article);
        if (articles.length >= INBOX_CANDIDATE_LIMIT) break;
      }

      const evaluatedAt = Date.now();
      const scoredArticles = (await this.scoreArticles(articles, userProfile, evaluatedAt, learned.keywordAdjustments))
        .filter(article => followed.has(article.link) || !onlyLooseMatch(article));
      // Pass the bounded RANKED pool, not its top ten: historical matches must
      // not consume quota or hide fresh candidates further down the ranking.
      const result = await storage.commitInboxRefresh(scope, operationId, autoRefresh, begin.snapshot,
        scoredArticles.map(article => {
          const date = article.publicationDate ?? publicationDate(null, "unknown");
          const extracted = summarizeArticle(article.content, article.inputKind);
          const qualityMetadata: ArticleQuality = { version: "quality-v1", date,
            freshness: { policy: "balanced-v1", multiplier: freshnessMultiplier(date.publishedAt, evaluatedAt), evaluatedAt: new Date(evaluatedAt).toISOString() },
            relevance: { version: "concept-v1", evidence: article.evidence ?? [] },
            diversity: diversityFeatures(article.title, article.sourceOrigin === undefined ? sourceOrigin(article.link) : article.sourceOrigin, article.matchedKeywords, article.content),
            summary: extracted.provenance };
          return ({
            headline: cleanHeadline(article.title, article.source, article.link),
            source: article.source,
            articleUrl: article.link,
            summary: extracted.summary,
            publishedAt: date.publishedAt ? new Date(date.publishedAt) : null,
            rankingScore: String(article.relevanceScore * qualityMetadata.freshness.multiplier * pressReleaseFactor(article)),
            qualityMetadata,
            matchedKeywords: article.matchedKeywords,
            relevanceScore: String(article.relevanceScore),
            relevanceReason: article.relevanceReason,
            status: "active",
        }); }), {
        articlesProcessed: articles.length,
        articlesMatched: scoredArticles.length,
        durationMs: Date.now() - startTime,
        needsSetup: !hasAnyInterestSignal,
        discoveryWarnings: [...discoveryWarnings, ...stageWarnings],
      });
      await this.prefetchAcceptedBodies(result);
      await recordWatchAlertsAfterRefresh(scope, result);
      return result;
    } catch (error) {
      if (error instanceof InboxOperationConflictError) throw error;
      return {
        success: false,
        outcome: "failure",
        count: 0, articlesCreated: 0, items: [], activeCount, replacedCount: 0,
        articlesProcessed: 0,
        articlesMatched: 0,
        newInboxItems: 0,
        durationMs: Date.now() - startTime,
        errors: [inboxRefreshMessage("failure")],
        discoveryWarnings,
        message: inboxRefreshMessage("failure"),
      };
    }
  }

  private async repairStoredGoogleNewsUrls(scope: TenantScope): Promise<void> {
    const existing = await storage.getInboxItems(scope, { status: "active", limit: 100 });
    if (!Array.isArray(existing)) return;
    const wrappers = existing.filter(item => isGoogleNewsArticleUrl(item.articleUrl));
    if (!wrappers.length) return;
    await mapCrawlSettled(wrappers, 2, async item => {
      const direct = await resolveGoogleNewsArticleUrl(item.articleUrl);
      if (direct !== item.articleUrl && !isGoogleNewsArticleUrl(direct)) await storage.updateInboxArticleUrl(scope, item.id, direct);
    });
  }

  /**
   * "Trending for you" — computed entirely from this user's own recent
   * inbox history (matchedKeywords already recorded per item), never a
   * shared static per-industry keyword list.
   */
  async getHotTrends(scope: TenantScope, maxTrends: number = 5): Promise<PersonalTrend[]> {
    const now = new Date();
    return personalTrends(await storage.getInboxDiscoveryWindow(scope, now), now, maxTrends);
  }
}
