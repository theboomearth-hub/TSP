import { describe, expect, it } from "vitest";
import { allTimeZones, displayTimeZone, isValidTimeZone, zoneLabel } from "./time-zones";

describe("time zones (user testing: every time showed in UTC)", () => {
  it("lists today's names, so searching Kolkata finds India", () => {
    const zones = allTimeZones();
    expect(zones).toContain("Asia/Kolkata");
    expect(zones).not.toContain("Asia/Calcutta");
    expect(zones[0]).toBe("UTC");
    expect(new Set(zones).size).toBe(zones.length);
  });

  it("keeps the current choice listed first", () => {
    expect(allTimeZones("Europe/Kyiv")[0]).toBe("Europe/Kyiv");
    expect(allTimeZones("Not/A_Zone")[0]).toBe("UTC");
  });

  it("shows the browser's zone only while the stored zone is the untouched UTC default", () => {
    expect(displayTimeZone({ timezone: "UTC", timezoneChosen: false }, "Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(displayTimeZone({ timezone: "UTC", timezoneChosen: true }, "Asia/Kolkata")).toBe("UTC");
    expect(displayTimeZone({ timezone: "Europe/London", timezoneChosen: false }, "Asia/Kolkata")).toBe("Europe/London");
    expect(displayTimeZone(undefined, "Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(displayTimeZone({ timezone: "UTC" }, "Not/A_Zone")).toBe("UTC");
  });

  it("labels a zone with its short name and full name", () => {
    expect(zoneLabel("UTC")).toBe("UTC");
    expect(zoneLabel("Asia/Kolkata")).toMatch(/\(Asia\/Kolkata\)$/);
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
  });
});
