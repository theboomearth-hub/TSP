import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Cloud Run function's HTTP contract: only a Cloud Tasks delivery from the kind's own queue runs anything.
const { runPublishTask, processEditorialJob } = vi.hoisted(() => ({ runPublishTask: vi.fn(), processEditorialJob: vi.fn() }));
vi.mock("../jobs/publish-task", async original => ({ ...await original<typeof import("../jobs/publish-task")>(), runPublishTask }));
vi.mock("../jobs/handlers/publish-draft", () => ({ handlePublishDraft: vi.fn() }));
vi.mock("../jobs/editorial", () => ({ processEditorialJob }));
import { worker } from "./worker";

const publish = { tenantId: "t", userId: "u", draftId: "d", draftScheduleId: "s", draftScheduleTargetId: "target", platform: "linkedin",
  publishAt: "2026-12-08T09:00:00.000Z", attemptNumber: 1 };
const jobId = "6f1c2f9e-7d2b-4a55-9a1e-0c9c8f6b1a2d";

async function call(method: string, body: unknown, headers: Record<string, string> = {}) {
  const res = { statusCode: 200, payload: undefined as unknown,
    status(code: number) { this.statusCode = code; return this; }, json(payload: unknown) { this.payload = payload; return this; } };
  await worker({ method, body, headers } as never, res as never);
  return { status: res.statusCode, payload: res.payload };
}
const from = (queue: string, retries = "0") => ({ "x-cloudtasks-queuename": queue, "x-cloudtasks-taskretrycount": retries });

beforeEach(() => {
  runPublishTask.mockReset().mockResolvedValue({ retry: false, progress: { platform: "linkedin", status: "published", postId: "p" } });
  processEditorialJob.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("worker function", () => {
  it("publishes one target with Cloud Tasks' retry count, and acknowledges a finished attempt", async () => {
    expect(await call("POST", { kind: "publish", data: publish }, from("tsp-publish", "2"))).toEqual({ status: 200, payload: { kind: "publish", status: "published" } });
    expect(runPublishTask).toHaveBeenCalledWith(publish, 2);
  });

  it("answers 500 when the handler wants another attempt, so Cloud Tasks retries with backoff", async () => {
    runPublishTask.mockResolvedValue({ retry: true, error: "not sent" });
    expect(await call("POST", { kind: "publish", data: publish }, from("tsp-publish"))).toEqual({ status: 500, payload: { kind: "publish", status: "retrying" } });
  });

  it("runs a generation job by ID and never asks for it to run again", async () => {
    expect(await call("POST", { kind: "editorial", id: jobId }, from("tsp-editorial"))).toEqual({ status: 200, payload: { kind: "editorial", status: "finished" } });
    expect(processEditorialJob).toHaveBeenCalledWith(jobId);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    processEditorialJob.mockRejectedValue(new Error("redis down"));
    expect(await call("POST", { kind: "editorial", id: jobId }, from("tsp-editorial"))).toEqual({ status: 200, payload: { kind: "editorial", status: "failed" } });
  });

  it("refuses anything that is not a task from the kind's own queue, before running anything", async () => {
    expect((await call("GET", { kind: "publish", data: publish }, from("tsp-publish"))).status).toBe(405);
    expect(await call("POST", { kind: "inbox" }, from("tsp-publish"))).toEqual({ status: 400, payload: { error: "unknown_task" } });
    expect(await call("POST", { kind: "publish", data: publish })).toEqual({ status: 400, payload: { error: "not_from_task_queue" } });
    expect(await call("POST", { kind: "publish", data: publish }, from("tsp-editorial"))).toEqual({ status: 400, payload: { error: "not_from_task_queue" } });
    expect(await call("POST", { kind: "publish", data: { ...publish, tenantId: "" } }, from("tsp-publish"))).toEqual({ status: 400, payload: { error: "invalid_publish_task" } });
    expect(await call("POST", { kind: "editorial", id: "../x" }, from("tsp-editorial"))).toEqual({ status: 400, payload: { error: "invalid_editorial_task" } });
    expect(runPublishTask).not.toHaveBeenCalled();
    expect(processEditorialJob).not.toHaveBeenCalled();
  });
});
