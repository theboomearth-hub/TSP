import { ApiError, apiRequest } from "@/lib/queryClient";
import { capturePublishingConsent } from "@shared/publishing-consent";
import type { Draft } from "@shared/schema";
import type { TopicShape } from "@shared/topic-stories";
import { KEYWORD_LIMITS, keywordPostReady, keywordTitle, type KeywordPostInput, type WritingLength, type WritingShape } from "@shared/keyword-writing";
import type { ToneValue } from "@shared/editorial";

/** LinkedIn-only composer contract. Server publishing policy remains authoritative for every action. */
export const LINKEDIN_CHARACTER_LIMIT = 3000;
export const UNDO_WINDOW_OPTIONS = [5, 10, 20, 30] as const;
export const DEFAULT_UNDO_SECONDS = 10;
const UNDO_KEY = "tsp:post-undo-seconds";

export type SavedDraft = Pick<Draft, "id" | "content"> & { updatedAt: string | null };
type DraftTone = ToneValue;
export interface PublishResult { jobIds?: string[]; results?: Array<{ platform: string; status: string }>; status?: string; message?: string }

export function readUndoSeconds(): number {
  try {
    const value = Number(window.localStorage.getItem(UNDO_KEY));
    return (UNDO_WINDOW_OPTIONS as readonly number[]).includes(value) ? value : DEFAULT_UNDO_SECONDS;
  } catch { return DEFAULT_UNDO_SECONDS; }
}
export function storeUndoSeconds(seconds: number) {
  try { window.localStorage.setItem(UNDO_KEY, String(seconds)); } catch { /* Preference only. */ }
}

const revision = (value: unknown): string | null => value instanceof Date ? value.toISOString() : typeof value === "string" ? value : null;
export const toSavedDraft = (draft: Pick<Draft, "id" | "content" | "updatedAt">): SavedDraft => ({ id: draft.id, content: draft.content, updatedAt: revision(draft.updatedAt) });
const toSaved = toSavedDraft;

/** Create once, then revision-checked PATCHes; never overwrites a draft edited elsewhere. */
export async function saveLinkedInDraft(previous: SavedDraft | undefined, content: string, tone: DraftTone, inboxItemId?: string): Promise<SavedDraft> {
  if (!content.trim()) throw new Error("Write something before saving.");
  if (!previous) {
    return toSaved(await (await apiRequest("POST", "/api/drafts", { platform: "linkedin", tone, content, ...(inboxItemId ? { inboxItemId } : {}) })).json());
  }
  if (previous.content === content) return previous;
  return toSaved(await (await apiRequest("PATCH", `/api/drafts/${encodeURIComponent(previous.id)}`, {
    content, expectedContent: previous.content, expectedUpdatedAt: previous.updatedAt,
  })).json());
}

/** The Post click is the explicit approval of exactly this revision. */
export async function approveLinkedInDraft(draft: SavedDraft, requireReview: boolean): Promise<SavedDraft> {
  if (!requireReview) return draft;
  if (!draft.updatedAt) throw new Error("This draft has no saved revision yet. Save it and try again.");
  return toSaved(await (await apiRequest("POST", `/api/drafts/${encodeURIComponent(draft.id)}/approve-publishing`, { content: draft.content, updatedAt: draft.updatedAt })).json());
}

function consentFor(draft: SavedDraft) {
  const consent = capturePublishingConsent({ content: draft.content, updatedAt: draft.updatedAt }, null);
  if (!consent) throw new Error("The draft revision could not be confirmed. Reopen it and try again.");
  return consent;
}

/** Call only with the row returned by approveLinkedInDraft. */
export async function publishApprovedDraft(approved: SavedDraft): Promise<PublishResult> {
  return (await apiRequest("POST", `/api/drafts/${encodeURIComponent(approved.id)}/publish-now`, { consent: consentFor(approved) })).json();
}

/**
 * Only a 4xx (other than a timeout) proves publish-now was refused before admission. Network
 * failures and 5xx can follow a committed admission that the scheduler will still deliver.
 */
export function definitelyNotAdmitted(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
}

export async function scheduleLinkedInDraft(draft: SavedDraft, publishAt: Date, requireReview: boolean): Promise<void> {
  const approved = await approveLinkedInDraft(draft, requireReview);
  await apiRequest("POST", `/api/drafts/${encodeURIComponent(approved.id)}/schedule`, { publishAt: publishAt.toISOString(), platforms: ["linkedin"], consent: consentFor(approved) });
}

export async function cancelLinkedInSchedule(draftId: string): Promise<void> {
  await apiRequest("DELETE", `/api/drafts/${encodeURIComponent(draftId)}/schedule`);
}

export type PostingResultKind = "queued" | "published" | "simulated" | "failed" | "unknown";

/** Never claims publication without a provider outcome: queued and simulated are reported as such. */
export function postingOutcome(result: PublishResult): { kind: PostingResultKind; tone: "success" | "info" | "error"; title: string; description: string } {
  const status = result.results?.find(item => item.platform === "linkedin")?.status ?? result.results?.[0]?.status;
  if (result.jobIds?.length) return { kind: "queued", tone: "info", title: "Sending to LinkedIn", description: "Your post is queued. Check Posted for the delivery result." };
  if (status === "published") return { kind: "published", tone: "success", title: "Posted to LinkedIn", description: "LinkedIn returned a post receipt. Find it in Posted." };
  if (status === "simulated") return { kind: "simulated", tone: "info", title: "Simulated — nothing was posted", description: "Publishing is in sandbox mode, so LinkedIn was not contacted." };
  if (status === "failed" || status === "skipped") return { kind: "failed", tone: "error", title: "Not posted", description: "LinkedIn did not accept the post. Your draft is kept in Drafts." };
  return { kind: "unknown", tone: "error", title: "Delivery not confirmed", description: "Check Posted before trying again so the post is not duplicated." };
}

/** 9:00 local time on the next day, or the next weekday when weekdays only. */
export function nextMorning(now: Date, weekdaysOnly = false, hour = 9): Date {
  const date = new Date(now);
  date.setHours(hour, 0, 0, 0);
  do date.setDate(date.getDate() + 1);
  while (weekdaysOnly && (date.getDay() === 0 || date.getDay() === 6));
  return date;
}

export function scheduleLabel(date: Date, locale?: string): string {
  return date.toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export interface ComposeSource { id: string; headline: string; source: string; articleUrl: string }
/** A topic search the compose writes from: the server's brief id and the stories the person ticked. */
export interface ComposeTopic { topic: string; briefId: string; storyIds: string[]; storiesFound: number }

/**
 * One LinkedIn post or article from a keyword and the person's own words: no story, link or search. The
 * server builds the writer's input from these fields; a link in the detail is carried, never opened.
 */
function keywordRequest(input: KeywordPostInput, toneKey: string, shape: WritingShape | undefined, format: WritingLength):
  { endpoint: string; body: Record<string, unknown> } | { error: string } {
  const keywordPost = { keyword: input.keyword.trim(), thought: input.thought.trim(), detail: input.detail.trim() };
  if (!keywordPostReady(keywordPost)) return { error: "Add a keyword, or your thought in a few words." };
  if (keywordPost.keyword.length > KEYWORD_LIMITS.keyword) return { error: `Keep the keyword under ${KEYWORD_LIMITS.keyword} characters.` };
  if (keywordPost.thought.length > KEYWORD_LIMITS.thought) return { error: `Keep your thought to one line (${KEYWORD_LIMITS.thought} characters).` };
  if (keywordPost.detail.length > KEYWORD_LIMITS.detail) return { error: `Keep the detail under ${KEYWORD_LIMITS.detail.toLocaleString()} characters.` };
  return { endpoint: "/api/instant-review/manual", body: { selectedPlatforms: ["linkedin"], tones: [toneKey], format, title: keywordTitle(keywordPost), content: "",
    keywordPost, ...(shape && shape !== "post" && shape !== "roundup" ? { shape } : {}) } };
}

/**
 * One LinkedIn post, no platform adaptation stage. A keyword with the person's own words; or, from a story
 * or an older topic search, the story-based paths. A bare idea still needs enough substance to write from.
 */
export function generationRequest(input: { source?: ComposeSource; topic?: ComposeTopic; keyword?: KeywordPostInput; angle: string; take: string; toneKey: string;
  shape?: TopicShape | WritingShape; format?: WritingLength }):
  { endpoint: string; body: Record<string, unknown> } | { error: string } {
  if (input.keyword && !input.source) return keywordRequest(input.keyword, input.toneKey, input.shape, input.format ?? "short-post");
  const context = [input.angle.trim() && `Angle: ${input.angle.trim()}`, input.take.trim() && `My take: ${input.take.trim()}`].filter(Boolean).join("\n");
  const common = { selectedPlatforms: ["linkedin"], tones: [input.toneKey], format: "short-post", ...(context ? { userContext: context.slice(0, 4000) } : {}) };
  if (input.source) return { endpoint: "/api/instant-review/selected", body: { ...common, url: input.source.articleUrl } };
  if (input.topic) {
    const title = input.topic.topic.trim().slice(0, 200);
    if (input.topic.storyIds.length) {
      return { endpoint: "/api/instant-review/manual", body: { ...common, title, content: "",
        topicBrief: { id: input.topic.briefId, storyIds: input.topic.storyIds }, ...(input.shape && input.shape !== "post" ? { shape: input.shape } : {}) } };
    }
    const view = input.take.trim();
    const content = `${title}\n\n${view}`;
    if (!view || content.length < 20) {
      return { error: input.topic.storiesFound ? "Tick at least one story, or add your view to write an opinion post." : "Pundit found no stories on this topic. Add your view in a sentence or two to write an opinion post." };
    }
    return { endpoint: "/api/instant-review/manual", body: { ...common, title, content: content.slice(0, 20_000), opinionOnly: true, sourceLabel: "Your view" } };
  }
  const idea = [input.angle.trim(), input.take.trim()].filter(Boolean).join("\n\n");
  if (idea.length < 20) return { error: "Describe your idea in at least 20 characters, or start from a story." };
  return { endpoint: "/api/instant-review/manual", body: { ...common, title: (input.angle.trim() || "LinkedIn post").slice(0, 200), content: idea.slice(0, 20_000) } };
}
