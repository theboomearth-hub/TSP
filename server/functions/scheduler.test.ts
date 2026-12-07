import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Cloud Run function's HTTP contract: only Cloud Scheduler's POST for an external job runs anything.
const { runExternalJob, initializeQueues } = vi.hoisted(() => ({ runExternalJob: vi.fn(), initializeQueues: vi.fn() }));
vi.mock("../jobs/queue", () => ({ initializeQueues }));
vi.mock("../jobs/scheduler", async original => ({ ...await original<typeof import("../jobs/scheduler")>(), runExternalJob }));
vi.mock("../db", () => ({ pool: {} }));
vi.mock("../lib/redis", () => ({ redis: undefined }));
import { scheduler } from "./scheduler";

async function call(method: string, body?: unknown, query: Record<string, string> = {}) {
  const res = { statusCode: 200, payload: undefined as unknown,
    status(code: number) { this.statusCode = code; return this; }, json(payload: unknown) { this.payload = payload; return this; } };
  await scheduler({ method, body, query } as never, res as never);
  return { status: res.statusCode, payload: res.payload };
}

beforeEach(() => {
  vi.stubEnv("REDIS_URL", "redis://test");
  runExternalJob.mockReset().mockResolvedValue("ran");
  initializeQueues.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("scheduler function", () => {
  it("runs the named external job and reports what happened", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await call("POST", { job: "publish" })).toEqual({ status: 200, payload: { job: "publish", outcome: "ran" } });
    expect(initializeQueues).toHaveBeenCalled();
    expect(runExternalJob).toHaveBeenCalledWith("publish");
    runExternalJob.mockResolvedValue("skipped");
    expect(await call("POST", undefined, { job: "admin-rollups" })).toEqual({ status: 200, payload: { job: "admin-rollups", outcome: "skipped" } });
  });

  it("refuses anything but a POST for an external job, before touching the queue", async () => {
    expect((await call("GET", { job: "publish" })).status).toBe(405);
    for (const job of [undefined, "active", "pool-crawl", "admin-operations", "toString", ["publish"]]) {
      expect(await call("POST", { job })).toEqual({ status: 400, payload: { error: "unknown_job" } });
    }
    expect(runExternalJob).not.toHaveBeenCalled();
    expect(initializeQueues).not.toHaveBeenCalled();
  });

  it("returns 500 when a run fails or Redis is not configured, so the failure shows in Cloud Scheduler", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    runExternalJob.mockRejectedValue(new Error("queue unavailable"));
    expect(await call("POST", { job: "publish" })).toEqual({ status: 500, payload: { job: "publish", outcome: "failed" } });
    vi.stubEnv("REDIS_URL", "");
    runExternalJob.mockClear();
    expect((await call("POST", { job: "email-communications" })).status).toBe(500);
    expect(runExternalJob).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
