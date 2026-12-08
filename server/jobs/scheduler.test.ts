import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { query, release, connect, set, storage, enqueuePublishDraft, enqueueInboxRefresh, cronSchedule, observeStart, observeFinish, functionHandled, noteHandled } = vi.hoisted(() => ({
  query: vi.fn(), release: vi.fn(), connect: vi.fn(), set: vi.fn(),
  storage: { getSchedulerScopes: vi.fn(), getScheduledDraftsForPublishing: vi.fn(), getDraftScheduleTargetsForPublishing: vi.fn(), getSchedulerActivity: vi.fn() },
  enqueuePublishDraft: vi.fn(), enqueueInboxRefresh: vi.fn(), cronSchedule: vi.fn(),
  observeStart: vi.fn(), observeFinish: vi.fn(), functionHandled: vi.fn(), noteHandled: vi.fn(),
}));
vi.mock("../db", () => ({ pool: { connect } }));
vi.mock("../storage", () => ({ storage }));
vi.mock("../lib/redis", () => ({ redis: { set } }));
vi.mock("./queue", () => ({ enqueuePublishDraft, enqueueInboxRefresh }));
vi.mock("node-cron", () => ({ default: { schedule: cronSchedule } }));
vi.mock("./execution-health", () => ({ observeSchedulerStart: observeStart, observeSchedulerFinish: observeFinish,
  functionHandledRecently: functionHandled, noteFunctionHandled: noteHandled }));
import { intervalCron, runSchedulerCycle, publishDueDrafts, publishHorizon, initializeScheduler, stopScheduler, inProcessJobs, isExternalJob, runExternalJob, standbyJobs, appOnlyJobs } from "./scheduler";
import { externalJobSchedules } from "./scheduler-jobs";

beforeEach(() => {
  vi.resetAllMocks();
  connect.mockResolvedValue({ query, release, on: vi.fn(), removeListener: vi.fn() });
  query.mockResolvedValue({ rows: [{ locked: true }] });
  set.mockResolvedValue("OK");
  cronSchedule.mockReturnValue({ stop: vi.fn() });
});
afterEach(async () => { await stopScheduler(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("scheduler", () => {
  const productionScheduler = () => { vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("BACKGROUND_JOBS_ENABLED", "true"); vi.stubEnv("CRON_SCHEDULER", "true"); };
  const registered = () => cronSchedule.mock.calls.map(([expression]) => expression);
  it("registers essential communication recovery independently of optional digest and announcement flags", async () => {
    productionScheduler(); vi.stubEnv("ARTICLE_SOURCING_ENABLED", "true");
    vi.stubEnv("EMAIL_DIGEST_ENABLED", "false"); vi.stubEnv("EMAIL_ANNOUNCEMENTS_ENABLED", "false"); vi.stubEnv("EMAIL_WEEKLY_SUMMARY_ENABLED", "false"); vi.stubEnv("POOL_CRAWL_ENABLED", "false");
    expect(await initializeScheduler()).toBe(true);
    expect(cronSchedule).toHaveBeenCalledTimes(5);
  });
  it("times no story jobs without article sourcing: no refreshes, crawl or story digest", async () => {
    productionScheduler(); vi.stubEnv("EMAIL_DIGEST_ENABLED", "true");
    expect(inProcessJobs()).toEqual(["publish", "email-communications", "invitations"]);
    expect(await initializeScheduler()).toBe(true);
    expect(cronSchedule).toHaveBeenCalledTimes(3);
  });
  it("leaves the external jobs to the Cloud Run function, on standby here, and keeps the rest, including admin operations", async () => {
    productionScheduler(); vi.stubEnv("EXTERNAL_SCHEDULER", "true"); vi.stubEnv("ARTICLE_SOURCING_ENABLED", "true");
    vi.stubEnv("ADMIN_OPERATIONS_ENABLED", "true"); vi.stubEnv("ADMIN_ROLLUPS_ENABLED", "true"); vi.stubEnv("POOL_CRAWL_ENABLED", "false");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(inProcessJobs()).toEqual(["active", "top", "admin-operations"]);
    expect(standbyJobs()).toEqual(["publish", "email-communications", "admin-rollups", "invitations"]);
    expect(await initializeScheduler()).toBe(true);
    expect(registered()).toEqual(["0 */6 * * *", "*/30 * * * *", "*/1 * * * *", "*/1 * * * *", "*/1 * * * *", "*/15 * * * *", "0 */1 * * *"]);
  });
  it("stands in for the function only while it is quiet, without claiming the slot otherwise", async () => {
    productionScheduler(); vi.stubEnv("EXTERNAL_SCHEDULER", "true");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    storage.getSchedulerScopes.mockResolvedValue([]);
    await initializeScheduler();
    const tick = cronSchedule.mock.calls[0][1] as () => Promise<void>;
    functionHandled.mockResolvedValue(true);
    await tick();
    expect(connect).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled();
    functionHandled.mockResolvedValue(false);
    await tick(); await tick();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(warned.mock.calls[0][0]).toContain("publish: the Cloud Run function has not run it lately");
    functionHandled.mockResolvedValue(true);
    await tick();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveBeenCalledWith("[scheduler] publish: the Cloud Run function is running it again");
  });
  it("validates every interval before registering any task", async () => {
    productionScheduler(); vi.stubEnv("CRON_PUBLISH_INTERVAL", "7");
    await expect(initializeScheduler()).rejects.toThrow("Unsupported cron interval");
    expect(cronSchedule).not.toHaveBeenCalled();
  });
  it("only names functions-side jobs as external, never prototype keys or app-only jobs", () => {
    for (const name of ["publish", "email-communications", "email-planning", "admin-rollups", "invitations"]) expect(isExternalJob(name)).toBe(true);
    for (const name of ["active", "top", "pool-crawl", "email-digest", "admin-operations", "toString", "__proto__", "", 1, undefined]) expect(isExternalJob(name)).toBe(false);
  });
  it("runs an external job under the same lock and slot marker, and reports a turned-off job", async () => {
    storage.getSchedulerScopes.mockResolvedValue([]);
    expect(await runExternalJob("publish")).toBe("ran");
    expect(set).toHaveBeenCalledWith(expect.stringMatching(/^scheduler:slot:publish:\d+$/), "1", "EX", 120, "NX");
    set.mockResolvedValue(null);
    expect(await runExternalJob("publish")).toBe("skipped");
    expect(await runExternalJob("admin-rollups", {})).toBe("disabled");
    await expect(runExternalJob("admin-operations" as never)).rejects.toThrow("runs only inside the app");
  });
  it("tells the app to stand down only after a run that did not fail", async () => {
    storage.getSchedulerScopes.mockResolvedValue([]);
    await runExternalJob("publish");
    expect(noteHandled).toHaveBeenCalledWith("publish", 1);
    noteHandled.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    storage.getSchedulerScopes.mockRejectedValue(new Error("database down"));
    await expect(runExternalJob("publish")).rejects.toThrow("database down");
    expect(noteHandled).not.toHaveBeenCalled();
  });
  it("does not register communication senders outside production scheduler gates", async () => {
    vi.stubEnv("BACKGROUND_JOBS_ENABLED", "false");
    expect(await initializeScheduler()).toBe(false);
    expect(cronSchedule).not.toHaveBeenCalled();
  });
  it("with the app's scheduler off (billed per request), warns about turned-on jobs no function runs", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("BACKGROUND_JOBS_ENABLED", "false"); vi.stubEnv("CRON_SCHEDULER", "false");
    vi.stubEnv("EMAIL_PLANNING_ENABLED", "true"); vi.stubEnv("ADMIN_ROLLUPS_ENABLED", "true");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(appOnlyJobs()).toEqual([]);
    expect(await initializeScheduler()).toBe(false);
    expect(warned).not.toHaveBeenCalled();
    vi.stubEnv("ADMIN_OPERATIONS_ENABLED", "true");
    expect(appOnlyJobs()).toEqual(["admin-operations"]);
    expect(await initializeScheduler()).toBe(false);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("admin-operations turned on, but only an always-on app runs them"));
    expect(cronSchedule).not.toHaveBeenCalled();
  });
  it.each([[1, "*/1 * * * *"], [30, "*/30 * * * *"], [60, "0 */1 * * *"], [360, "0 */6 * * *"], [1440, "0 */24 * * *"]])("maps %i minutes to valid cadence", (minutes, expression) => {
    expect(intervalCron(Number(minutes))).toBe(expression);
  });
  it.each([0, -1, NaN, 1.5, 90, 7, 1500])("rejects inexact/invalid cadence %s", (minutes) => expect(() => intervalCron(minutes)).toThrow());
  it("registers each task only once with UTC and local no-overlap", async () => {
    productionScheduler(); vi.stubEnv("ARTICLE_SOURCING_ENABLED", "true"); vi.stubEnv("POOL_CRAWL_ENABLED", "false");
    await initializeScheduler(); await initializeScheduler();
    expect(cronSchedule).toHaveBeenCalledTimes(5);
    expect(cronSchedule).toHaveBeenCalledWith("0 */6 * * *", expect.any(Function), { timezone: "UTC", noOverlap: true });
  });
  it("does not run while another instance holds the transaction lock", async () => {
    query.mockResolvedValue({ rows: [{ locked: false }] });
    const work = vi.fn();
    await runSchedulerCycle("publish", 1, work);
    expect(work).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled();
    expect(query).toHaveBeenLastCalledWith("ROLLBACK"); expect(release).toHaveBeenCalled();
    expect(observeStart).not.toHaveBeenCalled(); expect(observeFinish).not.toHaveBeenCalled();
  });
  it("suppresses another completed execution of the same slot", async () => {
    set.mockResolvedValue(null);
    const work = vi.fn(); await runSchedulerCycle("publish", 1, work);
    expect(work).not.toHaveBeenCalled();
    expect(observeStart).not.toHaveBeenCalled(); expect(observeFinish).not.toHaveBeenCalled();
  });
  it("does not overlap inside one process", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const work = vi.fn(async () => gate);
    const first = runSchedulerCycle("publish", 1, work);
    await runSchedulerCycle("publish", 1, work);
    finish(); await first;
    expect(work).toHaveBeenCalledTimes(1); expect(connect).toHaveBeenCalledTimes(1);
  });
  it("fails closed and releases the lock on Redis errors", async () => {
    set.mockRejectedValue(new Error("redis down"));
    const work = vi.fn(); await expect(runSchedulerCycle("publish", 1, work)).rejects.toThrow("redis down");
    expect(work).not.toHaveBeenCalled(); expect(release).toHaveBeenCalled();
  });
  it("records matching start and success observations for an admitted cycle", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    await runSchedulerCycle("publish", 1, work);
    expect(observeStart).toHaveBeenCalledWith("publish", 1, expect.any(String));
    expect(observeFinish).toHaveBeenCalledWith("publish", observeStart.mock.calls[0][2], true);
    expect(work).toHaveBeenCalledTimes(1);
  });
  it("preserves a failed work result even when completion observation also fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    observeFinish.mockRejectedValue(new Error("health write unavailable"));
    const work = vi.fn().mockRejectedValue(new Error("queue unavailable"));
    await expect(runSchedulerCycle("publish", 1, work)).rejects.toThrow("queue unavailable");
    expect(observeFinish).toHaveBeenCalledWith("publish", observeStart.mock.calls[0][2], false);
    expect(logged).toHaveBeenCalledWith("[scheduler:health] Could not record cycle completion");
    expect(work).toHaveBeenCalledTimes(1);
  });
  it("logs observation failures without skipping or repeating successful work", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    observeStart.mockRejectedValue(new Error("health write unavailable"));
    observeFinish.mockRejectedValue(new Error("health write unavailable"));
    const work = vi.fn().mockResolvedValue(undefined);
    await runSchedulerCycle("publish", 1, work);
    expect(work).toHaveBeenCalledTimes(1); expect(logged).toHaveBeenCalledTimes(2);
  });
  it("revisits still-pending targets after partial enqueue failure with stable IDs", async () => {
    const scope = { tenantId: "tenant", userId: "owner" };
    storage.getSchedulerScopes.mockImplementation(async (cursor) => cursor ? [] : [scope]);
    storage.getScheduledDraftsForPublishing.mockResolvedValue([{ id: "s", draftId: "d", scheduledPublishAt: new Date(0) }]);
    storage.getDraftScheduleTargetsForPublishing.mockResolvedValue([{ id: "a", platform: "linkedin" }, { id: "b", platform: "twitter" }]);
    enqueuePublishDraft.mockResolvedValue("job").mockRejectedValueOnce(new Error("down"));
    await expect(publishDueDrafts()).rejects.toThrow("down");
    await publishDueDrafts();
    expect(storage.getScheduledDraftsForPublishing).toHaveBeenCalledWith(scope, 50, undefined);
    expect(storage.getDraftScheduleTargetsForPublishing).toHaveBeenCalledWith(scope, "s");
    expect(enqueuePublishDraft.mock.calls.map(([data]) => data.draftScheduleTargetId)).toEqual(["a", "a", "b"]);
  });
  it("looks two sweeps ahead only when posts go through Cloud Tasks, which hold each until its time", () => {
    const now = Date.UTC(2026, 11, 8, 10);
    expect(publishHorizon({}, now)).toBeUndefined();
    expect(publishHorizon({ CLOUD_TASKS_JOBS: "editorial" }, now)).toBeUndefined();
    expect(publishHorizon({ CLOUD_TASKS_JOBS: "publish" }, now)).toEqual(new Date(now + 2 * 60_000));
    expect(publishHorizon({ CLOUD_TASKS_JOBS: "editorial,publish", CRON_PUBLISH_INTERVAL: "60" }, now)).toEqual(new Date(now + 2 * 3_600_000));
  });
  it("runs the email backstop and planning on CRON_EMAIL_INTERVAL, on the hour with the other hourly jobs", () => {
    const hourly = externalJobSchedules({ CRON_EMAIL_INTERVAL: "60", CRON_PUBLISH_INTERVAL: "60", EMAIL_PLANNING_ENABLED: "true" });
    expect(hourly.filter(job => ["publish", "email-communications", "email-planning", "invitations"].includes(job.name)).map(job => job.cron))
      .toEqual(["0 */1 * * *", "0 */1 * * *", "0 */1 * * *", "0 */1 * * *"]);
    expect(externalJobSchedules({}).find(job => job.name === "email-communications")?.cron).toBe("*/1 * * * *");
  });
});