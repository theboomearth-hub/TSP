/**
 * Feeds for publishers whose homepage blocks automated readers. User testing (1 Dec 2026): 9 of 20
 * key ad-industry sources showed "Failed" because discovery always started at the homepage, and
 * most of those homepages answer 403 to any crawler. Each URL below was checked on 4 Dec 2026 to
 * return a parseable RSS feed to this app's reader; discovery still validates it before use.
 */
export const KNOWN_FEEDS: Readonly<Record<string, readonly string[]>> = {
  "forbes.com": ["https://www.forbes.com/business/feed/", "https://www.forbes.com/innovation/feed/"],
  "socialmediaexaminer.com": ["https://www.socialmediaexaminer.com/feed/"],
  "netinfluencer.com": ["https://www.netinfluencer.com/feed/"],
};

/**
 * Publishers that, on 4 Dec 2026, blocked this app's reader on every page (feeds included) or had
 * no feed at all, but whose stories a site search returns (7 to 100 in the last week). Going
 * straight to the site search keeps discovery inside a refresh's few-second budget.
 */
export const SITE_SEARCH_PUBLISHERS: readonly string[] = [
  "adage.com", "marketingweek.com", "warc.com", "exchange4media.com", "campaignlive.co.uk",
];

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

export function knownFeedsFor(host: string | null): readonly string[] {
  if (!host) return [];
  const bare = bareHost(host);
  return [...(KNOWN_FEEDS[bare] ?? []), ...(SITE_SEARCH_PUBLISHERS.includes(bare) ? [siteSearchFeedUrl(bare)] : [])];
}

const SITE_SEARCH = "https://news.google.com/rss/search";

/**
 * Some publishers (Ad Age, Marketing Week, LBB, exchange4media in testing) block automated readers
 * on every page, feeds included. Their stories can still be followed through a news search
 * restricted to their site, which returns their own headlines and links.
 */
export function siteSearchFeedUrl(host: string): string {
  const url = new URL(SITE_SEARCH);
  url.searchParams.set("q", `site:${host.toLowerCase().replace(/^www\./, "")}`);
  return url.href;
}

/** The `site:host` query of a site-search source, or null for any other feed. */
export function siteSearchQuery(feedUrl: string | null | undefined): string | null {
  if (!feedUrl) return null;
  try {
    const url = new URL(feedUrl);
    if (url.origin + url.pathname !== SITE_SEARCH) return null;
    const query = url.searchParams.get("q")?.trim() ?? "";
    return /^site:[a-z0-9.-]+\.[a-z]{2,}$/i.test(query) ? query : null;
  } catch { return null; }
}
