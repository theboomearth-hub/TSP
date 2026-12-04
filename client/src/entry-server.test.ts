import { describe, expect, it } from "vitest";
import { render } from "./entry-server";
import type { PublicBillingPlan } from "@shared/public-billing";

const plan: PublicBillingPlan = {
  id: "live-plan", key: "live-plan", name: "Live catalogue plan", description: "Current plan",
  amount: 7311, currency: "USD", interval: "monthly", features: ["Current allowance"],
  recurringAvailable: false, available: true,
};

describe("request-time pricing renderer", () => {
  it("renders the actual catalogue and renewal terms without a loading shell", async () => {
    const html = await render("/pricing", { plans: [plan] });
    expect(html).toContain("$73.11");
    expect(html).toContain("Current allowance");
    expect(html).toContain("Pay once. No automatic renewal.");
    expect(html).not.toContain("Loading current plans");
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  it("does not reuse another request's plan data", async () => {
    const [first, second] = await Promise.all([
      render("/pricing", { plans: [plan] }),
      render("/pricing", { plans: [{ ...plan, amount: 9917, name: "Changed plan" }] }),
    ]);
    expect(first).toContain("$73.11");
    expect(first).not.toContain("$99.17");
    expect(second).toContain("$99.17");
    expect(second).not.toContain("$73.11");
  });

  it("escapes catalogue copy and does not offer unavailable checkout", async () => {
    const html = await render("/pricing", { plans: [{ ...plan, name: "<script>unsafe</script>", available: false }] });
    expect(html).toContain("&lt;script&gt;unsafe&lt;/script&gt;");
    expect(html).not.toContain("<script>unsafe</script>");
    expect(html).toContain("Global checkout opens soon");
    expect(html).not.toContain("Choose &lt;script");
  });
});

describe("prerendered home page demo", () => {
  it("ships the finished frame, so crawlers and visitors without JavaScript see the whole flow", async () => {
    const html = await render("/");
    const demo = html.slice(html.indexOf('data-testid="hero-visual"'));
    expect(html).toContain('data-demo-step="9"');
    expect(demo).toContain("Scheduled · 9:00 tomorrow");
    expect(demo).toContain("Approved");
    // The finished parts are rendered visible; the opening placeholders are hidden.
    const later = [...demo.matchAll(/data-demo-later="" class="([^"]*)"/g)].map(match => match[1]);
    expect(later.length).toBeGreaterThanOrEqual(6);
    for (const classes of later) expect(classes).not.toMatch(/(^|\s)opacity-0(\s|$)/);
    const placeholders = demo.match(/data-demo-early="" class="([^"]*)"/)?.[1] ?? "";
    expect(placeholders).toMatch(/(^|\s)opacity-0(\s|$)/);
  });
});
