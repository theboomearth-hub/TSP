import type { Request, Response } from "express";
import { initializeQueues } from "../jobs/queue";
import { isExternalJob, runExternalJob } from "../jobs/scheduler";

/**
 * Cloud Run function `tsp-scheduler` (entry point `scheduler`, built by script/build-scheduler-function.ts).
 * Cloud Scheduler POSTs {"job":"publish"} (or ?job=publish), one Scheduler job per external job at its
 * interval in UTC; see docs/production-cloud-run.md. The function does not allow unauthenticated calls,
 * so IAM admits only the invoker service account and nothing here checks credentials.
 *
 * 200: the job ran, was skipped (another run holds its lock or already ran this slot) or is turned off.
 * 500: the run failed; the next trigger retries pending work, as in-process runs do.
 */
export async function scheduler(req: Request, res: Response): Promise<void> {
  if (req.method !== "POST") { res.status(405).json({ error: "method_not_allowed" }); return; }
  const job = (req.body as { job?: unknown } | undefined)?.job ?? req.query?.job;
  if (!isExternalJob(job)) { res.status(400).json({ error: "unknown_job" }); return; }
  const started = Date.now();
  try {
    if (!process.env.REDIS_URL) throw new Error("REDIS_URL is not set");
    initializeQueues();
    const outcome = await runExternalJob(job);
    console.log(`[scheduler-fn] ${job} ${outcome} in ${Date.now() - started}ms`);
    res.status(200).json({ job, outcome });
  } catch (error) {
    console.error(`[scheduler-fn] ${job} failed after ${Date.now() - started}ms:`, error);
    res.status(500).json({ job, outcome: "failed" });
  }
}
