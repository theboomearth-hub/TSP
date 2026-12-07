import { beforeEach, describe, expect, it, vi } from "vitest";

// Writing from a keyword: the server builds the writer's input from the person's own words and never
// reads a page, searches the news or opens the link in their detail.
const { generate, fetchPage, pooled, inbox } = vi.hoisted(() => ({ generate: vi.fn(), fetchPage: vi.fn(), pooled: vi.fn(), inbox: vi.fn() }));
vi.mock("../storage", () => ({ storage: { getInboxItemByUrl: inbox } }));
vi.mock("../middlewares/requireDbUser", () => ({ authedOf: vi.fn() }));
vi.mock("../routes/editorial-context", async importOriginal => ({ ...await importOriginal<typeof import("../routes/editorial-context")>(), editorialContext: vi.fn() }));
vi.mock("./punditBrain", () => ({ generatePlatformReviewsDetailed: generate, generateMainDraftDetailed: vi.fn() }));
vi.mock("./urlFetcher", () => ({ fetchArticleFromUrl: fetchPage }));
vi.mock("./articlePool", () => ({ findPooledArticle: pooled }));
vi.mock("./keywordSearch", () => ({ isGoogleNewsArticleUrl: () => false, resolveGoogleNewsArticleUrl: async (url: string) => url }));
vi.mock("./storyBrief", () => ({ storyBriefFor: vi.fn() }));
vi.mock("./topicStories", () => ({ topicStoryArticles: vi.fn() }));
vi.mock("../repositories/topicBriefs", () => ({ getTopicBrief: vi.fn(), markTopicBriefUsed: vi.fn(), findTopicStory: vi.fn() }));
import { executeEditorialRequest, manualReviewSchema } from "./editorial-request";

const scope = { tenantId: "tenant-1", userId: "user-1" };
const signal = new AbortController().signal;
const base = { title: "retail media", content: "", selectedPlatforms: ["linkedin"] };
const request = (keywordPost: Record<string, string>, fields: object = {}) => {
  const parsed = manualReviewSchema.parse({ ...base, keywordPost, ...fields });
  return { input: parsed, options: { voiceScope: scope } } as unknown as Parameters<typeof executeEditorialRequest>[0];
};

beforeEach(() => {
  vi.resetAllMocks();
  generate.mockResolvedValue({ posts: { linkedin: { thoughtLeader: "Post" } }, details: {} });
});

describe("writing from a keyword", () => {
  it("writes from the keyword alone, as the person's thought with no source and no link", async () => {
    await executeEditorialRequest(request({ keyword: "retail media" }), signal);
    expect(generate.mock.calls[0][0]).toEqual({ title: "retail media", content: "Topic: retail media", source: "Your thought", url: "",
      contentMetadata: { extractionMethod: "manual", originalLength: 19, retainedLength: 19, truncated: false, keyword: true } });
  });

  it("adds the thought and detail as the person's own passages, and carries the detail's link without opening it", async () => {
    await executeEditorialRequest(request({ keyword: "retail media", thought: "Measure incrementality, not clicks", detail: "Our team ran 3 holdout tests: https://example.com/holdouts." }), signal);
    const input = generate.mock.calls[0][0];
    expect(input.content).toBe("Topic: retail media\nThe author's point: Measure incrementality, not clicks\nFrom the author's own work: Our team ran 3 holdout tests:");
    expect(input.url).toBe("https://example.com/holdouts");
    expect(fetchPage).not.toHaveBeenCalled();
    expect(pooled).not.toHaveBeenCalled();
    expect(inbox).not.toHaveBeenCalled();
  });

  it("writes an article length when asked", async () => {
    const result = await executeEditorialRequest(request({ keyword: "retail media" }, { format: "article" }), signal);
    expect(result.format).toBe("article");
  });
});

describe("keyword request validation", () => {
  const parse = (keywordPost: unknown, fields: object = {}) => manualReviewSchema.safeParse({ ...base, keywordPost, ...fields }).success;
  it("needs a keyword or a thought of a few words, within the limits", () => {
    expect(parse({ keyword: "AI" })).toBe(true);
    expect(parse({ thought: "Hiring is a sales job" })).toBe(true);
    expect(parse({ keyword: "", thought: "short" })).toBe(false);
    expect(parse({ keyword: "retail media", thought: "x".repeat(301) })).toBe(false);
    expect(parse({ keyword: "retail media", detail: "x".repeat(1001) })).toBe(false);
    expect(parse({ keyword: "retail media", extra: "field" })).toBe(false);
  });

  it("offers post, take, takeaways and lesson; a roundup needs stories and a lesson needs a keyword post", () => {
    for (const shape of ["post", "take", "takeaways", "lesson"]) expect(parse({ keyword: "retail media" }, { shape })).toBe(true);
    expect(parse({ keyword: "retail media" }, { shape: "roundup" })).toBe(false);
    expect(manualReviewSchema.safeParse({ ...base, content: "A substantial idea about retail media", shape: "lesson" }).success).toBe(false);
  });

  it("never mixes a keyword post with stories, links to read or an opinion post", () => {
    expect(parse({ keyword: "retail media" }, { topicBrief: { id: "5d2c4b7e-1f0a-4c6b-9a8e-2b3c4d5e6f70", storyIds: ["s1"] } })).toBe(false);
    expect(parse({ keyword: "retail media" }, { stage: "main", selectedPlatforms: [], sourceUrls: ["https://a.test"] })).toBe(false);
    expect(parse({ keyword: "retail media" }, { opinionOnly: true })).toBe(false);
    expect(parse({ keyword: "retail media" }, { sourceUrl: "https://a.test" })).toBe(false);
  });
});
