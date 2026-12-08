import type { Request, Response } from "express";
import { isTaskKind, TASK_QUEUES } from "../jobs/cloud-tasks";
import { publishTaskData, runPublishTask } from "../jobs/publish-task";

/**
 * Cloud Run function `tsp-worker` (entry point `worker`, built by script/build-functions.ts). Cloud Tasks
 * POSTs one job per request, `{"kind":"publish","data":{...}}` or `{"kind":"editorial","id":"..."}`, from
 * the queue for that kind (server/jobs/cloud-tasks.ts). It runs the same handlers the app's Bull workers
 * ran, so the app needs no always-running worker. The function does not allow unauthenticated calls:
 * IAM admits only the invoker service account whose token Cloud Tasks sends.
 *
 * 2xx: done, or nothing to do; Cloud Tasks deletes the task. 5xx: Cloud Tasks retries it with backoff
 * (publishing only: generation is never retried, so a paid request never runs twice).
 */
export async function worker(req: Request, res: Response): Promise<void> {
  if (req.method !== "POST") { res.status(405).json({ error: "method_not_allowed" }); return; }
  const body = (req.body ?? {}) as { kind?: unknown; data?: unknown; id?: unknown };
  const kind = body.kind;
  if (!isTaskKind(kind)) { res.status(400).json({ error: "unknown_task" }); return; }
  // Cloud Tasks names the queue; the retry count below means something only for a delivery from it.
  if (header(req, "x-cloudtasks-queuename") !== TASK_QUEUES[kind].queue) { res.status(400).json({ error: "not_from_task_queue" }); return; }
  const retries = Number(header(req, "x-cloudtasks-taskretrycount") ?? 0);
  const started = Date.now();
  try {
    if (kind === "publish") {
      const data = publishTaskData(body.data);
      if (!data) { res.status(400).json({ error: "invalid_publish_task" }); return; }
      const outcome = await runPublishTask(data, retries);
      const status = outcome.progress?.status ?? (outcome.retry ? "retrying" : "failed");
      console.log(`[worker] publish ${data.platform} ${status} in ${Date.now() - started}ms (attempt ${retries + 1})`);
      res.status(outcome.retry ? 500 : 200).json({ kind, status });
      return;
    }
    if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/.test(body.id)) { res.status(400).json({ error: "invalid_editorial_task" }); return; }
    const { processEditorialJob } = await import("../jobs/editorial");
    await processEditorialJob(body.id);
    console.log(`[worker] editorial job finished in ${Date.now() - started}ms`);
    res.status(200).json({ kind, status: "finished" });
  } catch (error) {
    console.error(`[worker] ${kind} failed after ${Date.now() - started}ms:`, error);
    // Generation records its own failure; answering 200 keeps Cloud Tasks from starting it again.
    res.status(kind === "editorial" ? 200 : 500).json({ kind, status: "failed" });
  }
}

function header(req: Request, name: string): string | undefined {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}
