import { describe, expect, it } from "vitest";
import { cleanHeadline, collapseStories, storyKey } from "./story-key";
import { isPaidSyndication, isPersonalBlog, isTabloid, looksLikePressRelease, sourceCredit } from "./source-quality";
import { topPicks, withoutLessAbout } from "./inbox-view";

// The case from user testing (1 Dec 2026): one paid release on five Big News Network sites.
const release = "Spotlight Promotions: Delhi-Based Digital Marketing Agency Led by Brijesh Dhingra Expands Services";
const copies = [
  { id: "1", headline: release, source: "Herald Globe", articleUrl: "https://www.heraldglobe.com/news/1", rankingScore: "0.9" },
  { id: "2", headline: release, source: "India Gazette", articleUrl: "https://www.indiagazette.com/news/2", rankingScore: "0.8" },
  { id: "3", headline: `${release} - Cambodian Times`, source: "Cambodian Times", articleUrl: "https://www.cambodiantimes.com/news/3", rankingScore: "0.7" },
  { id: "4", headline: `${release} | Calcutta News`, source: "Calcutta News", articleUrl: "https://www.calcuttanews.net/news/4", rankingScore: "0.6" },
];

describe("storyKey", () => {
  it("gives every syndicated copy the same key, whatever site suffix it carries", () => {
    const keys = new Set(copies.map(copy => storyKey(copy.headline, copy.source, copy.articleUrl)));
    expect(keys.size).toBe(1);
    expect([...keys][0]).not.toContain("calcutta");
  });

  it("never merges short or generic headlines", () => {
    expect(storyKey("Market update")).toBeNull();
    expect(storyKey("Weekly ad tech roundup")).toBeNull();
  });

  it("keeps word order, so swapping who did what is a different story", () => {
    expect(storyKey("Omnicom agrees to buy Interpublic for billions")).not.toBe(storyKey("Interpublic agrees to buy Omnicom for billions"));
  });

  it("ignores case, punctuation and accents", () => {
    expect(storyKey("L'Oréal launches new retail media network in India"))
      .toBe(storyKey("L’OREAL launches NEW retail-media network in India"));
  });
});

describe("cleanHeadline", () => {
  it("drops a pipe suffix and a dash suffix that names the source", () => {
    expect(cleanHeadline("Programmatic DOOH spend grows in India | Media4Growth", "Media4Growth")).toBe("Programmatic DOOH spend grows in India");
    expect(cleanHeadline("Programmatic DOOH spend grows in India - exchange4media", "exchange4media")).toBe("Programmatic DOOH spend grows in India");
    expect(cleanHeadline("Programmatic DOOH spend grows in India - Exchange4media", null, "https://www.exchange4media.com/a")).toBe("Programmatic DOOH spend grows in India");
  });

  it("keeps a dash clause that is part of the headline", () => {
    expect(cleanHeadline("Apple raises App Store fees - what it means for developers", "The Verge")).toBe("Apple raises App Store fees - what it means for developers");
  });
});

describe("paid syndication and press releases", () => {
  it("recognises the Big News Network hosts, including subdomains", () => {
    for (const copy of copies) expect(isPaidSyndication(copy.articleUrl)).toBe(true);
    expect(isPaidSyndication("https://www.bruneinews.net/x")).toBe(true);
    expect(isPaidSyndication("https://www.exchange4media.com/x")).toBe(false);
    expect(isPaidSyndication("not a url")).toBe(false);
  });

  it("spots wire services and press-release wording", () => {
    expect(looksLikePressRelease({ title: "Acme launches X", source: "PR Newswire" })).toBe(true);
    expect(looksLikePressRelease({ title: "Acme launches X", source: "Acme", content: "NEW YORK, Dec. 1, 2026 /PRNewswire/ -- Acme today…" })).toBe(true);
    expect(looksLikePressRelease({ title: "VIOOH and JCDecaux expand programmatic DOOH in India", source: "exchange4media" })).toBe(false);
  });
});

describe("collapseStories", () => {
  it("keeps the first (best) copy and skips stories already handled", () => {
    const key = (row: typeof copies[number]) => storyKey(row.headline, row.source, row.articleUrl);
    expect(collapseStories(copies, key).map(row => row.id)).toEqual(["1"]);
    expect(collapseStories(copies, key, new Set([key(copies[0])!]))).toEqual([]);
    const unkeyed = [{ id: "a", headline: "Short", source: "x", articleUrl: null }, { id: "b", headline: "Short", source: "y", articleUrl: null }];
    expect(collapseStories(unkeyed, row => storyKey(row.headline))).toHaveLength(2);
  });
});

describe("topPicks", () => {
  it("shows one copy of a syndicated story and puts reporting ahead of press releases", () => {
    const reporting = { id: "r", headline: "VIOOH and JCDecaux expand programmatic DOOH across India", source: "exchange4media", articleUrl: "https://www.exchange4media.com/r", rankingScore: "0.5" };
    const wire = { id: "w", headline: "Acme Corp announces record quarter for outdoor screens", source: "PR Newswire", articleUrl: "https://www.prnewswire.com/w", rankingScore: "0.95" };
    const picks = topPicks([...copies, reporting, wire]);
    expect(picks.map(row => row.id)).toEqual(["1", "r", "w"]);
  });
});

describe("sourceCredit (user testing: a draft credited \"Source: note\")", () => {
  it("credits a personal blog by author and platform instead of the platform's slug", () => {
    expect(sourceCredit("note", "https://note.com/macha0530/n/abc123")).toBe("macha0530 on note.com");
    expect(sourceCredit("Medium", "https://medium.com/@jane.doe/a-post-123")).toBe("jane.doe on medium.com");
    expect(sourceCredit("Blogger", "https://someone.blogspot.com/2026/12/post.html")).toBe("someone on blogspot.com");
  });

  it("keeps a real publication name, and every non-blog source", () => {
    expect(sourceCredit("Lenny's Newsletter", "https://www.lennysnewsletter.substack.com/p/x")).toBe("Lenny's Newsletter");
    expect(sourceCredit("exchange4media", "https://www.exchange4media.com/x")).toBe("exchange4media");
    expect(isPersonalBlog("https://note.com/x")).toBe(true);
    expect(isPersonalBlog("https://www.adexchanger.com/x")).toBe(false);
  });
});

describe("isTabloid (user testing: a Daily Mail celebrity story in an ad-tech feed)", () => {
  it("recognises tabloid and celebrity outlets only", () => {
    expect(isTabloid("https://www.dailymail.co.uk/tvshowbiz/article-1.html")).toBe(true);
    expect(isTabloid("https://pagesix.com/2026/12/01/x")).toBe(true);
    expect(isTabloid("https://www.theguardian.com/media/x")).toBe(false);
  });
});

describe("withoutLessAbout (user testing: 'Less about Personal Branding' was still offered everywhere)", () => {
  it("drops labels the person turned down, case-insensitively, and keeps the rest", () => {
    expect(withoutLessAbout(["Programmatic DOOH", "Personal Branding", "Retail media"], { "personal branding": -0.2, "retail media": 0.1 }))
      .toEqual(["Programmatic DOOH", "Retail media"]);
    expect(withoutLessAbout(["A topic"], undefined)).toEqual(["A topic"]);
  });
});
