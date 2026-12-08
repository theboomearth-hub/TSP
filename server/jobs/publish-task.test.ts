import { describe, expect, it, vi } from "vitest";
vi.mock("./handlers/publish-draft", () => ({ handlePublishDraft: vi.fn() }));
import { publishTaskData, runPublishTask } from "./publish-task";

const data = { tenantId: "t", userId: "u", draftId: "d", draftScheduleId: "s", draftScheduleTargetId: "target", platform: "linkedin",
  publishAt: "2026-12-08T09:00:00.000Z", attemptNumber: 1 };

describe("publish task body", () => {
  it("accepts the job the app sent and nothing else", () => {
    expect(publishTaskData(data)).toEqual(data);
    expect(publishTaskData({ ...data, attemptNumber: undefined })).toEqual({ ...data, attemptNumber: 1 });
    for (const bad of [null, "x", { ...data, tenantId: "" }, { ...data, platform: 3 }, { ...data, publishAt: "not a date" }, { ...data, draftScheduleTargetId: 5 }]) {
      expect(publishTaskData(bad)).toBeNull();
    }
  });
});

describe("runPublishTask", () => {
  it("passes Cloud Tasks' attempt count to the handler as Bull's, with the queue's attempt limit", async () => {
    const handle = vi.fn().mockResolvedValue({ platform: "linkedin", status: "published", postId: "p" });
    expect(await runPublishTask(data, 1, handle)).toEqual({ retry: false, progress: { platform: "linkedin", status: "published", postId: "p" } });
    expect(handle.mock.calls[0][0]).toMatchObject({ data, attemptsMade: 1, opts: { attempts: 3 } });
  });

  it("asks Cloud Tasks to retry a failure the handler left for another attempt", async () => {
    const handle = vi.fn().mockRejectedValue(new Error("This post couldn't be sent"));
    expect(await runPublishTask(data, 0, handle)).toEqual({ retry: true, error: "This post couldn't be sent" });
    expect(await runPublishTask(data, 2, handle)).toMatchObject({ retry: false });
  });

  it("never retries a job the handler discarded: a final failure, or a send the provider did not confirm", async () => {
    const handle = vi.fn(async (job: { discard: () => void }) => { job.discard(); throw new Error("didn't confirm whether this post went out"); });
    expect(await runPublishTask(data, 0, handle as never)).toMatchObject({ retry: false });
  });

  it("keeps a stray retry count inside the queue's limit", async () => {
    const handle = vi.fn().mockResolvedValue({ platform: "linkedin", status: "skipped" });
    await runPublishTask(data, 99, handle);
    await runPublishTask(data, Number.NaN, handle);
    expect(handle.mock.calls.map(([job]) => job.attemptsMade)).toEqual([2, 0]);
  });
});
