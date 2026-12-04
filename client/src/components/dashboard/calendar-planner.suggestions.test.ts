import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CalendarGrid, SuggestionCard, calendarDay, shiftCalendarDay } from "./calendar-planner";
import type { CalendarSuggestion } from "@/lib/calendar-suggestions";

// Vitest's Node config uses classic JSX; the app's Vite React plugin is automatic.
beforeAll(() => vi.stubGlobal("React", React));
afterAll(() => vi.unstubAllGlobals());

const suggestion = (day: string, title: string, time = "09:00"): CalendarSuggestion => ({
  key: `slot:${day}T${time}`, day, at: `${day}T${time}:00.000Z`, title, angle: `Why ${title} matters`, pillar: null,
});
const inRouter = (element: React.ReactElement) => renderToStaticMarkup(React.createElement(Router, { ssrPath: "/dashboard/calendar", children: element }));
const week = Array.from({ length: 7 }, (_, index) => shiftCalendarDay(calendarDay("2026-12-06"), index));

function grid(selected: string, suggestions: CalendarSuggestion[], view: "week" | "month" = "week") {
  const suggestionsByDay = new Map<string, CalendarSuggestion[]>();
  for (const item of suggestions) suggestionsByDay.set(item.day, [...(suggestionsByDay.get(item.day) ?? []), item]);
  return inRouter(React.createElement(CalendarGrid, {
    days: week, selectedDay: calendarDay(selected), todayKey: "2026-12-07", timeZone: "UTC", week: view === "week",
    itemsByDay: new Map(), suggestionsByDay, dragging: false, linkedDraftId: null,
    onSelect: () => {}, onDragStart: () => {}, onDragEnd: () => {}, onDrop: () => {},
  }));
}

describe("calendar suggestion ghosts", () => {
  it("draws suggestions as labelled links to the plan, never as posts", () => {
    const html = grid("2026-12-07", [suggestion("2026-12-08", "Lessons from a launch")]);
    expect(html).toContain('aria-label="Suggested: Lessons from a launch"');
    expect(html).toContain('href="/dashboard?folder=ideas&amp;view=plan&amp;entry=slot%3A');
    expect(html).toContain("border-dashed");
    expect(html).toContain(">Suggested<");
    // The day still says zero posts; the suggestion is announced separately.
    expect(html).toContain('aria-label="Tuesday, December 8, 2026, 0 posts, 1 suggestion"');
    expect(html).toContain('aria-label="Monday, December 7, 2026, 0 posts"');
    expect(html).toContain("Dashed entries are suggestions from your plan, not posts.");
    expect(html).not.toContain('draggable="true"');
  });

  it("lets Tab reach only the selected day's suggestions", () => {
    const html = grid("2026-12-08", [suggestion("2026-12-08", "Selected day idea"), suggestion("2026-12-10", "Other day idea")]);
    expect(html).toMatch(/tabindex="0"[^>]*aria-label="Suggested: Selected day idea"/);
    expect(html).toMatch(/tabindex="-1"[^>]*aria-label="Suggested: Other day idea"/);
  });

  it("caps a busy day and offers the rest behind +N more", () => {
    const html = grid("2026-12-07", ["08:00", "10:00", "12:00"].map((time, index) => suggestion("2026-12-08", `Idea ${index + 1}`, time)), "month");
    expect(html).toContain("Suggested: Idea 1");
    expect(html).toContain("Suggested: Idea 2");
    expect(html).not.toContain("Suggested: Idea 3");
    expect(html).toContain("+1 more");
  });

  it("leaves the footer and day labels unchanged without suggestions", () => {
    const html = grid("2026-12-07", []);
    expect(html).not.toContain("Suggested");
    expect(html).not.toContain("Dashed entries");
  });

  it("shows the idea, its time and where to draft it in the selected-day card", () => {
    const html = inRouter(React.createElement(SuggestionCard, { suggestion: suggestion("2026-12-08", "Hiring well", "14:30"), timeZone: "UTC" }));
    expect(html).toContain('aria-label="Suggested: Hiring well"');
    expect(html).toContain('href="/dashboard?folder=ideas&amp;view=plan&amp;entry=slot%3A');
    expect(html).toContain("Why Hiring well matters");
    expect(html).toContain("Draft it from your plan");
    expect(html).toMatch(/14:30|2:30/);
  });
});
