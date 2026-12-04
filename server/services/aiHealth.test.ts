import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// User testing (1 Dec 2026): AI writing failed for days with an admin message shown to users and
// no alert. These pin the user-facing wording and the operator signal.
const sentry = vi.hoisted(() => ({ captureMessage: vi.fn() }));
vi.mock("../lib/redis", () => ({ redis: undefined }));
vi.mock("../lib/sentry", () => ({ Sentry: sentry }));
let ai: typeof import("./openRouter");
const http = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const message = () => json({
  id: "m", type: "message", role: "assistant", model: "claude-sonnet-5",
  content: [{ type: "text", text: "Grounded post" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
});
const rejected = (status: number) => json({ type: "error", error: { type: "authentication_error", message: "private-provider-details" } }, status);

beforeEach(async () => {
  vi.resetModules();
  http.mockReset();
  sentry.captureMessage.mockReset();
  vi.stubGlobal("fetch", http);
  for (const key of ["AI_PROVIDER", "AI_FALLBACK_PROVIDER", "ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "OPENROUTER_API_KEY", "AI_INTEGRATIONS_GEMINI_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"]) vi.stubEnv(key, "");
  vi.stubEnv("ANTHROPIC_API_KEY", "anthropic-unit-test-only");
  ai = await import("./openRouter");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("AI failure messages shown to users", () => {
  it("never tells an end user to contact an administrator or names the provider", () => {
    for (const code of ["ai_configuration", "ai_quota", "ai_unavailable", "ai_rate_limit", "ai_invalid_output", "ai_refusal"] as const) {
      const { body } = ai.getAIErrorResponse(new ai.AIGenerationError(code));
      expect(body.code).toBe(code);
      expect(body.message).not.toMatch(/administrator|provider|credentials|configured/i);
    }
  });

  it("says a configuration or quota failure does not count toward the user's limit", () => {
    expect(ai.getAIErrorResponse(new ai.AIGenerationError("ai_configuration")).body.message).toContain("doesn't count toward your limit");
    expect(ai.getAIErrorResponse(new ai.AIGenerationError("ai_quota")).body.message).toContain("doesn't count toward your limit");
  });
});

describe("aiHealth", () => {
  it("reports a missing key as not configured and failing", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(ai.aiHealth()).toMatchObject({ status: "failing", configured: false, lastConfigurationFailureAt: null });
  });

  it("records a rejected key, alerts once per interval, and clears on the next success", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(ai.aiHealth()).toMatchObject({ status: "ok", configured: true });

    http.mockResolvedValue(rejected(401));
    await expect(ai.generateText("article")).rejects.toMatchObject({ code: "ai_configuration" });
    expect(ai.aiHealth()).toMatchObject({ status: "failing", configured: true, lastConfigurationFailureAt: "2026-12-04T10:00:00.000Z" });
    const alerts = () => errors.mock.calls.filter(call => String(call[0]).startsWith("[ai-health] ALERT")).length;
    expect(alerts()).toBe(1);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls.find(call => String(call[0]).startsWith("[ai-health]"))?.[0])).not.toContain("anthropic-unit-test-only");

    // Inside the alert interval (and the provider cooldown) a repeat failure does not alert again.
    await expect(ai.generateText("article")).rejects.toMatchObject({ code: "ai_configuration" });
    expect(alerts()).toBe(1);

    // After the cooldown the provider accepts the key again: health is restored.
    vi.setSystemTime(new Date("2026-12-04T10:05:00Z"));
    http.mockResolvedValue(message());
    expect(await ai.generateText("article")).toBe("Grounded post");
    expect(ai.aiHealth()).toMatchObject({ status: "ok", lastConfigurationFailureAt: null, lastSuccessAt: "2026-12-04T10:05:00.000Z" });
  });

  it("does not treat an ordinary outage as a configuration failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    http.mockResolvedValue(json({ type: "error", error: { type: "api_error", message: "x" } }, 500));
    await expect(ai.generateText("article")).rejects.toMatchObject({ code: "ai_unavailable" });
    expect(ai.aiHealth().status).toBe("ok");
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });
});
