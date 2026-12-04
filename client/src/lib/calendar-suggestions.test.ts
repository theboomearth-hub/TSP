import { describe, expect, it } from "vitest";
import { calendarSuggestionsByDay, countSuggestions, suggestionCountLabel, suggestionLabel } from "./calendar-suggestions";
import type { PlanEntry, RankedIdea } from "@shared/topic-ideas";

const NOW = new Date("2026-12-04T10:00:00Z");
const idea = (id: string, title: string, state: RankedIdea["state"] = null): RankedIdea => ({
  id: id.padEnd(16, "0"), title, angle: `Why ${title} matters`, pillar: "Leadership", kind: "pillar", why: "", score: 1, state,
});
const suggestion = (at: string, title: string, state: RankedIdea["state"] = null): Extract<PlanEntry, { kind: "suggestion" }> => ({
  kind: "suggestion", key: `slot:${at}`, date: at.slice(0, 10), time: at.slice(11, 16), at, idea: idea(title.length.toString(16), title, state),
});

describe("calendarSuggestionsByDay", () => {
  it("keeps only idea suggestions: never scheduled posts, open slots or moments", () => {
    const entries: PlanEntry[] = [
      { kind: "scheduled", key: "post:d", date: "2026-12-08", time: "09:00", at: "2026-12-08T09:00:00.000Z", post: { draftId: "d", excerpt: "Already scheduled", status: "scheduled" } },
      { kind: "open", key: "slot:2026-12-09T09:00:00.000Z", date: "2026-12-09", time: "09:00", at: "2026-12-09T09:00:00.000Z" },
      { kind: "moment", key: "moment:m", date: "2026-12-10", time: null, at: null, moment: { id: "m", title: "Year end", date: "2026-12-31", leadDays: 21 } as never, idea: idea("m", "Year end") },
      suggestion("2026-12-11T09:00:00.000Z", "Lessons from a launch"),
    ];
    const byDay = calendarSuggestionsByDay(entries, "UTC", NOW);
    expect([...byDay.keys()]).toEqual(["2026-12-11"]);
    expect(byDay.get("2026-12-11")).toEqual([{
      key: "slot:2026-12-11T09:00:00.000Z", day: "2026-12-11", at: "2026-12-11T09:00:00.000Z",
      title: "Lessons from a launch", angle: "Why Lessons from a launch matters", pillar: "Leadership",
    }]);
  });

  it("shows today and later only: past days and slots that already passed today are dropped", () => {
    const byDay = calendarSuggestionsByDay([
      suggestion("2026-12-01T09:00:00.000Z", "Last week"),
      suggestion("2026-12-04T08:00:00.000Z", "Earlier today"),
      suggestion("2026-12-04T15:00:00.000Z", "Later today"),
      suggestion("2027-01-02T09:00:00.000Z", "Next month"),
    ], "UTC", NOW);
    expect([...byDay.entries()].map(([day, list]) => [day, list.map(item => item.title)])).toEqual([
      ["2026-12-04", ["Later today"]],
      ["2027-01-02", ["Next month"]],
    ]);
  });

  it("skips drafted ideas, duplicates and unreadable times", () => {
    const repeated = suggestion("2026-12-07T09:00:00.000Z", "Hiring well");
    const byDay = calendarSuggestionsByDay([
      repeated, repeated,
      suggestion("2026-12-08T09:00:00.000Z", "Already drafted", "used"),
      suggestion("2026-12-08T10:00:00.000Z", "Saved for later", "saved"),
      { ...suggestion("2026-12-09T09:00:00.000Z", "Broken"), at: "not a time" },
    ], "UTC", NOW);
    expect([...byDay.values()].flat().map(item => item.title)).toEqual(["Hiring well", "Saved for later"]);
  });

  it("places each suggestion on its day in the Calendar's display time zone", () => {
    const entries = [suggestion("2026-12-10T02:30:00.000Z", "Late-night slot")];
    expect([...calendarSuggestionsByDay(entries, "America/Los_Angeles", NOW).keys()]).toEqual(["2026-12-09"]);
    expect([...calendarSuggestionsByDay(entries, "Asia/Kolkata", NOW).keys()]).toEqual(["2026-12-10"]);
  });

  it("orders a day's suggestions soonest first", () => {
    const byDay = calendarSuggestionsByDay([
      suggestion("2026-12-07T17:00:00.000Z", "Evening"),
      suggestion("2026-12-07T08:00:00.000Z", "Morning"),
    ], "UTC", NOW);
    expect(byDay.get("2026-12-07")?.map(item => item.title)).toEqual(["Morning", "Evening"]);
  });

  it("returns nothing while the plan is missing", () => {
    expect(calendarSuggestionsByDay(undefined, "UTC", NOW).size).toBe(0);
    expect(calendarSuggestionsByDay([], "UTC", NOW).size).toBe(0);
  });
});

describe("suggestion counts and labels", () => {
  const byDay = calendarSuggestionsByDay([
    suggestion("2026-12-07T09:00:00.000Z", "One"),
    suggestion("2026-12-09T09:00:00.000Z", "Two"),
    suggestion("2026-12-09T12:00:00.000Z", "Three"),
    suggestion("2027-01-02T09:00:00.000Z", "Four"),
  ], "UTC", NOW);

  it("counts a month or a week, apart from posts", () => {
    expect(countSuggestions(byDay, day => day.startsWith("2026-12"))).toBe(3);
    expect(countSuggestions(byDay, day => day.startsWith("2027-01"))).toBe(1);
    expect(countSuggestions(byDay, day => ["2026-12-06", "2026-12-07", "2026-12-08"].includes(day))).toBe(1);
    expect(countSuggestions(new Map(), () => true)).toBe(0);
  });

  it("names a suggestion plainly for assistive technology", () => {
    expect(suggestionLabel({ title: "Hiring well" })).toBe("Suggested: Hiring well");
    expect(suggestionCountLabel(1)).toBe("1 suggestion");
    expect(suggestionCountLabel(4)).toBe("4 suggestions");
  });
});
