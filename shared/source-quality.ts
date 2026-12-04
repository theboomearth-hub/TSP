/**
 * Sources that are never worth a place in Discover unless the person follows them on purpose.
 * User testing (1 Dec 2026): Top picks were five copies of one paid press release from Big News
 * Network sites, and a Daily Mail celebrity story reached an ad-tech professional's feed.
 */

/** Paid-PR syndication networks: copies of releases, not reporting. Extend as seen. */
export const PAID_SYNDICATION_HOSTS: readonly string[] = [
  "bignewsnetwork.com", "heraldglobe.com", "indiagazette.com", "cambodiantimes.com", "calcuttanews.net", "bruneinews.net",
];

/** Tabloid and celebrity outlets: off-topic for professional feeds by default. */
export const TABLOID_HOSTS: readonly string[] = [
  "dailymail.co.uk", "dailymail.com", "thesun.co.uk", "the-sun.com", "mirror.co.uk", "dailystar.co.uk", "tmz.com", "pagesix.com",
  "eonline.com", "hollywoodlife.com", "usmagazine.com", "radaronline.com", "perezhilton.com", "okmagazine.com", "ok.co.uk",
  "hellomagazine.com", "people.com",
];

const PRESS_RELEASE = /\b(?:press release|pr newswire|prnewswire|business ?wire|globe ?newswire|ein presswire|accesswire|newsfile corp|openpr|prweb|send2press|issuewire)\b/i;

/** Lower-case host without "www.", or null for anything that isn't an HTTP(S) URL. */
export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch { return null; }
}

const onHost = (url: string | null | undefined, hosts: readonly string[]) => {
  const host = hostOf(url);
  return Boolean(host && hosts.some(listed => host === listed || host.endsWith(`.${listed}`)));
};

export const isPaidSyndication = (url: string | null | undefined) => onHost(url, PAID_SYNDICATION_HOSTS);
export const isTabloid = (url: string | null | undefined) => onHost(url, TABLOID_HOSTS);

/** A press release (wire service or "press release" wording): fine to show, never a top pick or post idea. */
export function looksLikePressRelease(story: { title?: string | null; source?: string | null; content?: string | null }): boolean {
  return PRESS_RELEASE.test(story.source ?? "") || PRESS_RELEASE.test(story.title ?? "") || PRESS_RELEASE.test((story.content ?? "").slice(0, 2000));
}

/**
 * Personal blogging platforms: one person's posts, not a publication. User testing: a draft for a
 * 25-year ad-tech leader was based on a note.com blog and credited "Source: note" (the platform).
 */
export const PERSONAL_BLOG_HOSTS: readonly string[] = [
  "note.com", "medium.com", "substack.com", "wordpress.com", "blogspot.com", "tumblr.com", "ghost.io", "hashnode.dev",
  "livejournal.com", "wixsite.com", "weebly.com", "blogger.com", "over-blog.com", "hatenablog.com", "ameblo.jp",
];
export const isPersonalBlog = (url: string | null | undefined) => onHost(url, PERSONAL_BLOG_HOSTS);

/**
 * How to credit a story: its publication's name, or for a personal blog the author and the
 * platform ("macha0530 on note.com") instead of a bare platform slug ("note").
 */
export function sourceCredit(source: string, url: string | null | undefined): string {
  if (!isPersonalBlog(url)) return source;
  const host = hostOf(url)!;
  const registrable = PERSONAL_BLOG_HOSTS.find(blog => host === blog || host.endsWith(`.${blog}`))!;
  // A real publication name ("Lenny's Newsletter") stays; only the platform's own name is replaced.
  const platform = registrable.split(".")[0];
  const named = source.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (named && named !== platform && named !== registrable.replace(/[^a-z0-9]/g, "") && !(platform === "blogspot" && named === "blogger")) return source;
  const subdomain = host === registrable ? "" : host.slice(0, -registrable.length - 1).replace(/^www\./, "");
  let author = subdomain;
  if (!author) {
    try { author = decodeURIComponent(new URL(url!).pathname.split("/").filter(Boolean)[0] ?? "").replace(/^@/, ""); } catch { author = ""; }
  }
  return /^[\p{L}\p{N}._-]{2,40}$/u.test(author) ? `${author} on ${registrable}` : registrable;
}

