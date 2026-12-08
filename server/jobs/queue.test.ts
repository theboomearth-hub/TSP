import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { add, getJob, processJob, clients, redisState, redisConstructor, bull } = vi.hoisted(() => ({
  add: vi.fn(), getJob: vi.fn(), processJob: vi.fn(), clients: [] as any[], redisState: { enabled: true }, redisConstructor: vi.fn(), bull: vi.fn(),
}));
vi.mock("ioredis", () => ({ default: class { constructor(...args: unknown[]) { redisConstructor(...args); clients.push(this); } on = vi.fn(); disconnect = vi.fn(); } }));
vi.mock("../lib/redis", async (original) => ({ ...await original<typeof import("../lib/redis")>(), get redis() { return redisState.enabled ? { ping: vi.fn() } : undefined; } }));
vi.mock("bull", () => ({ default: class { constructor(...args: unknown[]) { bull(...args); } add = add; getJob = getJob; process = processJob; on = vi.fn(); close = vi.fn(); } }));
vi.mock("./handlers/inbox-refresh", () => ({ handleInboxRefresh: vi.fn() }));
vi.mock("./handlers/publish-draft", () => ({ handlePublishDraft: vi.fn() }));
vi.mock("./cloud-tasks", async original => ({ ...await original<typeof import("./cloud-tasks")>(), dispatchTask: vi.fn() }));
import { initializeQueues, closeQueues, enqueuePublishDraft, enqueueInboxRefresh, queueOptions, getQueueHealth, publishDispatchAvailable, PUBLISH_TASK_GRACE_MS, QueueUnavailableError } from "./queue";
import { dispatchTask } from "./cloud-tasks";
import { registerJobHandlers } from "./index";
import { redisOptions } from "../lib/redis";

beforeEach(() => { vi.clearAllMocks(); redisState.enabled = true; vi.stubEnv("NODE_ENV", "test"); add.mockResolvedValue({ id: "job" }); });
afterEach(async () => { await closeQueues(); vi.unstubAllEnvs(); vi.useRealTimers(); });
const data = { tenantId: "t", userId: "u", draftId: "d", draftScheduleId: "s", draftScheduleTargetId: "target", platform: "twitter", publishAt: new Date(0), attemptNumber: 1 };

describe("publishing through Cloud Tasks", () => {
  const tasks = () => {
    vi.stubEnv("CLOUD_TASKS_JOBS", "publish"); vi.stubEnv("CLOUD_TASKS_PROJECT", "tsp"); vi.stubEnv("CLOUD_TASKS_LOCATION", "asia-south1");
    vi.stubEnv("CLOUD_TASKS_WORKER_URL", "https://tsp-worker.example.test"); vi.stubEnv("CLOUD_TASKS_INVOKER", "invoker@tsp.iam.gserviceaccount.com");
  };
  it("creates no publish queue, and sends each due target to the worker at once, named by its job and time", async () => {
    tasks();
    vi.mocked(dispatchTask).mockResolvedValue("created");
    initializeQueues(); initializeQueues();
    expect(bull.mock.calls.map(([name]) => name)).toEqual(["inbox_refresh"]);
    expect(publishDispatchAvailable()).toBe(true);
    expect((await getQueueHealth()).queuesReady).toBe(true);
    await expect(enqueuePublishDraft(data)).resolves.toBe("t:d:target:1");
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith("publish", "t:d:target:1:0", { data }, {});
    expect(add).not.toHaveBeenCalled();
  });
  it("holds a post that is still ahead until just after its time, and gives a rescheduled post a task of its own", async () => {
    tasks();
    vi.mocked(dispatchTask).mockResolvedValue("created");
    const at = Date.now() + 3_600_000;
    await enqueuePublishDraft({ ...data, publishAt: new Date(at) });
    await enqueuePublishDraft({ ...data, publishAt: new Date(at + 60_000).toISOString() });
    expect(vi.mocked(dispatchTask).mock.calls.map(([, key, , options]) => [key, options?.runAt?.getTime()])).toEqual([
      [`t:d:target:1:${at}`, at + PUBLISH_TASK_GRACE_MS], [`t:d:target:1:${at + 60_000}`, at + 60_000 + PUBLISH_TASK_GRACE_MS]]);
  });
  it("treats a refused task as a queue outage: the post stays saved for the next run", async () => {
    tasks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(dispatchTask).mockRejectedValue(new Error("HTTP 503"));
    await expect(enqueuePublishDraft(data)).rejects.toBeInstanceOf(QueueUnavailableError);
  });
  it("refuses to start with Cloud Tasks only half set up", () => {
    vi.stubEnv("CLOUD_TASKS_JOBS", "publish");
    expect(() => initializeQueues()).toThrow("must be set too");
    expect(bull).not.toHaveBeenCalled();
  });
});

describe("queue reliability", () => {
  it.each([undefined, "true", "false"])("only disables consumers for an explicit false flag (%s), preserving producers", async flag => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BACKGROUND_JOBS_ENABLED", flag);
    getJob.mockResolvedValue({ id: "job", data: { tenantId: "t", userId: "u" }, getState: async () => "waiting" });
    initializeQueues();
    await registerJobHandlers();
    expect(processJob).toHaveBeenCalledTimes(flag === "false" ? 0 : 2);
    if (flag !== "false") {
      expect(processJob).toHaveBeenNthCalledWith(1, 1, expect.any(Function));
      expect(processJob).toHaveBeenNthCalledWith(2, 2, expect.any(Function));
    }
    await expect(enqueueInboxRefresh({ tenantId: "t", userId: "u" })).resolves.toBe("job");
    await expect(enqueuePublishDraft(data)).resolves.toBe("job");
    expect(add).toHaveBeenCalledTimes(2);
  });
  it("uses complete TLS URLs and distinct blocking/request settings", () => {
    const url = "rediss://test-user:test-password@redis.invalid:6380/2";
    const options = queueOptions(url);
    options.createClient!("client", {}); options.createClient!("bclient", {}); options.createClient!("subscriber", {});
    expect(redisConstructor).toHaveBeenNthCalledWith(1, url, expect.objectContaining({ maxRetriesPerRequest: 2, commandTimeout: 5000, keepAlive: 5000, connectTimeout: 5000 }));
    expect(redisConstructor).toHaveBeenNthCalledWith(2, url, expect.objectContaining({ maxRetriesPerRequest: null, enableReadyCheck: false }));
    expect(redisConstructor.mock.calls[0][1]).toMatchObject({ socketTimeout: 10000, autoResendUnfulfilledCommands: false });
    for (const index of [1, 2]) {
      expect(redisConstructor.mock.calls[index][1]).toMatchObject({ maxRetriesPerRequest: null, enableReadyCheck: false,
        commandTimeout: undefined, socketTimeout: undefined, blockingTimeout: undefined, autoResendUnfulfilledCommands: true });
    }
    expect(redisOptions().retryStrategy!(100)).toBe(3000);
    expect(options.defaultJobOptions?.removeOnFail).toEqual({ age: 604800, count: 1000 });
    expect(options.defaultJobOptions?.removeOnComplete).toEqual({ age: 3600, count: 1000 });
  });
  it("keeps production on Bull's default key prefix and isolates every other environment", () => {
    // A dev server sharing production's Redis must never claim production jobs
    // (their tenants exist only in production's database), nor vice versa.
    vi.stubEnv("NODE_ENV", "production");
    expect(queueOptions("redis://redis.invalid:6379").prefix).toBe("bull");
    vi.stubEnv("NODE_ENV", "development");
    expect(queueOptions("redis://redis.invalid:6379").prefix).toBe("bull-development");
  });
  it("removes lifecycle query overrides for all three Bull connection types", () => {
    const options = queueOptions("rediss://test-user:test-password@redis.invalid:6380/2?retryStrategy=0&commandTimeout=1&socketTimeout=1&blockingTimeout=1&maxRetriesPerRequest=0&enableReadyCheck=true");
    for (const type of ["client", "bclient", "subscriber"] as const) options.createClient!(type, {});
    for (const [url, policy] of redisConstructor.mock.calls) {
      expect(url).toBe("rediss://test-user:test-password@redis.invalid:6380/2");
      expect(policy.retryStrategy(100)).toBe(3000);
    }
  });
  it("initializes once and gives target generations stable job IDs", async () => {
    initializeQueues(); initializeQueues();
    expect(bull).toHaveBeenCalledTimes(2);
    await enqueuePublishDraft(data); await enqueuePublishDraft(data);
    expect(add.mock.calls[0][1].jobId).toBe(add.mock.calls[1][1].jobId);
    await enqueuePublishDraft({ ...data, draftScheduleTargetId: "replacement" });
    expect(add.mock.calls[2][1].jobId).not.toBe(add.mock.calls[0][1].jobId);
  });
  it.each(["test", "production"])("never falls back on enqueue errors in %s", async (env) => {
    vi.stubEnv("NODE_ENV", env); initializeQueues(); add.mockRejectedValue(new Error("offline"));
    await expect(enqueuePublishDraft(data)).rejects.toThrow("Background queue unavailable");
    await expect(enqueueInboxRefresh({ tenantId: "t", userId: "u" })).rejects.toThrow("Background queue unavailable");
  });
  it("allows null only for disabled local queues, not production", async () => {
    redisState.enabled = false;
    expect(await enqueuePublishDraft(data)).toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    await expect(enqueuePublishDraft(data)).rejects.toThrow("Background queue unavailable");
    await expect(enqueueInboxRefresh({ tenantId: "t" })).rejects.toThrow("Background queue unavailable");
  });
  it("bounds enqueue latency even when Bull never becomes ready", async () => {
    vi.useFakeTimers(); initializeQueues();
    add.mockReturnValue(new Promise(() => undefined));
    const assertion = expect(enqueuePublishDraft(data)).rejects.toThrow("Background queue unavailable");
    await vi.advanceTimersByTimeAsync(8_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});