import { describe, expect, it } from "vitest";
import { HELP_SECTIONS, matchesHelpQuery } from "./help-content";

describe("help covers the states people see (user testing: no result for \"reconciliation\")", () => {
  it.each([["reconciliation", "delivery-check"], ["outbox", "delivery-check"], ["failed source", "source-failed"],
    ["can't write", "ai-unavailable"], ["time zone", "time-zones"], ["wrong topics", "wrong-topics"]])("finds %s", (query, id) => {
    expect(HELP_SECTIONS.filter(section => matchesHelpQuery(section, query)).map(section => section.id)).toContain(id);
  });

  it("keeps section ids unique", () => {
    expect(new Set(HELP_SECTIONS.map(section => section.id)).size).toBe(HELP_SECTIONS.length);
  });
});
