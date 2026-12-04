import { describe, expect, it } from "vitest";
import { signedInTitle } from "./page-title";

describe("signedInTitle (user testing: every page had the landing page's title)", () => {
  it("names each signed-in page", () => {
    expect(signedInTitle("/dashboard", "")).toBe("Discover – TheSocialPundit");
    expect(signedInTitle("/dashboard", "?folder=outbox")).toBe("Outbox – TheSocialPundit");
    expect(signedInTitle("/dashboard", "?news=programmatic+DOOH")).toBe("News: programmatic DOOH – TheSocialPundit");
    expect(signedInTitle("/dashboard/calendar", "")).toBe("Calendar – TheSocialPundit");
    expect(signedInTitle("/dashboard/settings", "?tab=billing")).toBe("Settings – TheSocialPundit");
    expect(signedInTitle("/admin/users", "")).toBe("Admin – TheSocialPundit");
  });
});
