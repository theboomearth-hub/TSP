import { dateKeyInTimeZone } from "@/lib/calendar";
import type { PlanEntry } from "@shared/topic-ideas";

/** Where a suggestion is drafted: the Plan view, whose "Draft this" opens the composer for that idea. */
export const PLAN_DRAFT_HREF = "/dashboard?folder=ideas&view=plan";
/** The Plan view opened at one suggestion (its slot key), so "Draft this" is right there and focused. */
export const planDraftHref = (key: string) => `${PLAN_DRAFT_HREF}&entry=${encodeURIComponent(key)}`;

/** A 30-day plan suggestion shown on the Calendar. It is not a post: showing it never schedules or creates anything. */
export interface CalendarSuggestion {
  key: string;
  /** Calendar day (YYYY-MM-DD) in the Calendar's display time zone. */
  day: string;
  /** The suggested slot as an ISO instant. */
  at: string;
  title: string;
  angle: string;
  pillar: string | null;
}

export const suggestionLabel = (suggestion: Pick<CalendarSuggestion, "title">) => `Suggested: ${suggestion.title}`;
export const suggestionCountLabel = (count: number) => `${count} ${count === 1 ? "suggestion" : "suggestions"}`;

/**
 * Plan suggestions grouped by Calendar day, soonest first. Only idea suggestions are kept: scheduled posts are
 * already on the Calendar, open slots have no idea, and moments are whole-day lead-ups, not slots. A slot whose
 * time has passed is dropped, so only today and later days get suggestions.
 */
export function calendarSuggestionsByDay(entries: readonly PlanEntry[] | null | undefined, timeZone: string, now = new Date()): Map<string, CalendarSuggestion[]> {
  const seen = new Set<string>();
  const suggestions: CalendarSuggestion[] = [];
  for (const entry of entries ?? []) {
    if (entry.kind !== "suggestion" || entry.idea.state === "used" || seen.has(entry.key)) continue;
    const ms = Date.parse(entry.at);
    if (!Number.isFinite(ms) || ms <= now.getTime()) continue;
    seen.add(entry.key);
    const at = new Date(ms);
    suggestions.push({ key: entry.key, day: dateKeyInTimeZone(at, timeZone), at: at.toISOString(), title: entry.idea.title, angle: entry.idea.angle, pillar: entry.idea.pillar });
  }
  // ISO instants in UTC sort as text.
  suggestions.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : 1));
  const byDay = new Map<string, CalendarSuggestion[]>();
  for (const suggestion of suggestions) byDay.set(suggestion.day, [...(byDay.get(suggestion.day) ?? []), suggestion]);
  return byDay;
}

/** Suggestions on the days `inPeriod` accepts (a month or a week). Counted apart from posts. */
export function countSuggestions(byDay: ReadonlyMap<string, readonly CalendarSuggestion[]>, inPeriod: (day: string) => boolean): number {
  let count = 0;
  for (const [day, list] of byDay) if (inPeriod(day)) count += list.length;
  return count;
}
