import { beforeEach, describe, expect, it, vi } from "vitest";
import { cloudTasksSettings, dispatchTask, resetCloudTasksTokenForTests, taskId, tasksFor } from "./cloud-tasks";

const env = {
  CLOUD_TASKS_JOBS: "publish, editorial", CLOUD_TASKS_PROJECT: "tsp", CLOUD_TASKS_LOCATION: "asia-south1",
  CLOUD_TASKS_WORKER_URL: "https://tsp-worker-abc.a.run.app", CLOUD_TASKS_INVOKER: "invoker@tsp.iam.gserviceaccount.com",
};
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

function fakeFetch(createStatus = 200) {
  return vi.fn(async (url: string | URL | Request) => String(url).startsWith("http://metadata.google.internal")
    ? json(200, { access_token: "token-1", expires_in: 3600 })
    : json(createStatus));
}

beforeEach(() => resetCloudTasksTokenForTests());

describe("Cloud Tasks settings", () => {
  it("sends only the listed kinds, and nothing when the list is empty", () => {
    expect(tasksFor("publish", env)).toBe(true);
    expect(tasksFor("editorial", { ...env, CLOUD_TASKS_JOBS: "publish" })).toBe(false);
    expect(cloudTasksSettings({})).toBeUndefined();
    expect(cloudTasksSettings(env)).toEqual({ project: "tsp", location: "asia-south1", workerUrl: env.CLOUD_TASKS_WORKER_URL, invoker: env.CLOUD_TASKS_INVOKER });
  });

  it("refuses an incomplete or mistyped setup, so the app fails at startup rather than on the first publish", () => {
    expect(() => cloudTasksSettings({ ...env, CLOUD_TASKS_INVOKER: "" })).toThrow("CLOUD_TASKS_INVOKER must be set");
    expect(() => cloudTasksSettings({ ...env, CLOUD_TASKS_JOBS: "publish,inbox" })).toThrow("unknown kinds: inbox");
    expect(() => cloudTasksSettings({ ...env, CLOUD_TASKS_WORKER_URL: "http://worker" })).toThrow("https URL");
  });

  it("names a task from its job key alone, the same each time", () => {
    expect(taskId("publish", "t:d:target:1")).toBe(taskId("publish", "t:d:target:1"));
    expect(taskId("publish", "t:d:target:1")).not.toBe(taskId("publish", "t:d:other:1"));
    expect(taskId("editorial", "x")).toMatch(/^editorial-[0-9a-f]{40}$/);
  });
});

describe("dispatchTask", () => {
  it("creates an authenticated POST to the worker in the kind's queue, under the job's task name", async () => {
    const fetchImpl = fakeFetch();
    expect(await dispatchTask("publish", "t:d:target:1", { data: { draftId: "d" } }, { env, fetchImpl })).toBe("created");
    const [url, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    const parent = "projects/tsp/locations/asia-south1/queues/tsp-publish";
    expect(url).toBe(`https://cloudtasks.googleapis.com/v2/${parent}/tasks`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-1");
    const { task } = JSON.parse(String(init.body));
    expect(task.name).toBe(`${parent}/tasks/${taskId("publish", "t:d:target:1")}`);
    expect(task.dispatchDeadline).toBe("300s");
    expect(task.httpRequest).toMatchObject({ url: env.CLOUD_TASKS_WORKER_URL, httpMethod: "POST",
      oidcToken: { serviceAccountEmail: env.CLOUD_TASKS_INVOKER, audience: env.CLOUD_TASKS_WORKER_URL } });
    expect(JSON.parse(Buffer.from(task.httpRequest.body, "base64").toString())).toEqual({ data: { draftId: "d" }, kind: "publish" });
  });

  it("holds a task until the time given, and leaves an immediate one without a time", async () => {
    const fetchImpl = fakeFetch();
    await dispatchTask("publish", "later", { data: {} }, { env, fetchImpl, runAt: new Date("2026-12-09T09:00:02.000Z") });
    await dispatchTask("publish", "now", { data: {} }, { env, fetchImpl });
    const tasks = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).filter(([url]) => url.startsWith("https://cloudtasks"))
      .map(([, init]) => JSON.parse(String(init.body)).task);
    expect(tasks[0].scheduleTime).toBe("2026-12-09T09:00:02.000Z");
    expect(tasks[1]).not.toHaveProperty("scheduleTime");
  });

  it("counts a task already admitted under that name as done, and reuses the token", async () => {
    const fetchImpl = fakeFetch(409);
    expect(await dispatchTask("editorial", "id", { id: "id" }, { env, fetchImpl })).toBe("exists");
    expect(await dispatchTask("editorial", "id", { id: "id" }, { env, fetchImpl })).toBe("exists");
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).startsWith("http://metadata")).length).toBe(1);
  });

  it("throws when Cloud Tasks refuses, or when the kind is not sent this way", async () => {
    await expect(dispatchTask("publish", "k", {}, { env, fetchImpl: fakeFetch(403) })).rejects.toThrow("HTTP 403");
    await expect(dispatchTask("editorial", "k", {}, { env: { ...env, CLOUD_TASKS_JOBS: "publish" }, fetchImpl: fakeFetch() }))
      .rejects.toThrow("not sent through Cloud Tasks");
  });

  it("asks for a fresh token after Cloud Tasks rejects the cached one", async () => {
    const fetchImpl = fakeFetch(401);
    await expect(dispatchTask("publish", "k", {}, { env, fetchImpl })).rejects.toThrow("HTTP 401");
    await expect(dispatchTask("publish", "k", {}, { env, fetchImpl })).rejects.toThrow("HTTP 401");
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).startsWith("http://metadata")).length).toBe(2);
  });
});
