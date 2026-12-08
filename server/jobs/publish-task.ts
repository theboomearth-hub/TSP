import type Bull from "bull";
import { handlePublishDraft, type PublishDraftJobData, type PublishDraftJobProgress } from "./handlers/publish-draft";
import { TASK_QUEUES } from "./cloud-tasks";

export interface PublishTaskOutcome {
  /** True: answer with an error so Cloud Tasks tries again after its backoff. */
  retry: boolean;
  progress?: PublishDraftJobProgress;
  error?: string;
}

const text = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 200;

/** The publish job a task carries, or null when the body is not one (nothing is published then). */
export function publishTaskData(value: unknown): PublishDraftJobData | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (![data.tenantId, data.userId, data.draftId, data.draftScheduleId, data.platform].every(text)) return null;
  if (data.draftScheduleTargetId !== undefined && !text(data.draftScheduleTargetId)) return null;
  if (!text(data.publishAt) || Number.isNaN(new Date(data.publishAt as string).getTime())) return null;
  return {
    tenantId: data.tenantId as string, userId: data.userId as string, draftId: data.draftId as string,
    draftScheduleId: data.draftScheduleId as string, platform: data.platform as string, publishAt: data.publishAt as string,
    ...(data.draftScheduleTargetId ? { draftScheduleTargetId: data.draftScheduleTargetId as string } : {}),
    attemptNumber: Number.isInteger(data.attemptNumber) ? data.attemptNumber as number : 1,
  };
}

/**
 * One Cloud Tasks delivery of a publish job, run by the same handler as the Bull worker. Cloud Tasks
 * says how many earlier attempts there were; the handler records a retryable failure as "scheduled"
 * and a final one as "failed", exactly as under Bull. A handler that discards the job (final failure,
 * or a send the provider did not confirm, which is never resent) is acknowledged so Cloud Tasks stops.
 */
export async function runPublishTask(data: PublishDraftJobData, retryCount: number,
  handle: typeof handlePublishDraft = handlePublishDraft): Promise<PublishTaskOutcome> {
  const maxAttempts = TASK_QUEUES.publish.maxAttempts;
  const attemptsMade = Math.max(0, Math.min(Number.isInteger(retryCount) ? retryCount : 0, maxAttempts - 1));
  let discarded = false;
  const job = {
    id: `task:${data.draftScheduleTargetId ?? data.draftScheduleId}`, data, attemptsMade, opts: { attempts: maxAttempts },
    progress: async () => undefined, discard: () => { discarded = true; },
  } as unknown as Bull.Job<PublishDraftJobData>;
  try {
    return { retry: false, progress: await handle(job) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Publish attempt failed";
    return { retry: !discarded && attemptsMade + 1 < maxAttempts, error: message };
  }
}
