import cron from "node-cron";
import { enqueueInboxRefresh, enqueuePublishDraft } from "./queue";
import { tasksFor } from "./cloud-tasks";
import { storage, type TenantScope } from "../storage";
import { pool } from "../db";
import { redis } from "../lib/redis";
import { observeSchedulerStart, observeSchedulerFinish, functionHandledRecently, noteFunctionHandled } from "./execution-health";
import { SCHEDULER_JOB_SETTINGS, appOnlyJobs, externalScheduler, inProcessJobs, intervalCron, standbyJobs, type SchedulerJobName } from "./scheduler-jobs";

export { appOnlyJobs, externalScheduler, inProcessJobs, intervalCron, isExternalJob, standbyJobs, type SchedulerJobName } from "./scheduler-jobs";

type Work = (slot: number, assertConnected: () => Promise<void>) => Promise<unknown>;
/** "skipped": another process or trigger holds this job's lock or has already run this slot. */
export type CycleOutcome = "ran" | "skipped";

const tasks = new Map<string, ReturnType<typeof cron.schedule>>();
const running = new Map<string, Promise<CycleOutcome>>();
/** Standby jobs the app is currently running because the Cloud Run function has gone quiet. */
const standingIn = new Set<string>();

async function* scopes() {
  let cursor: TenantScope | undefined;
  for (;;) {
    const page = await storage.getSchedulerScopes(cursor);
    if (!page.length) return;
    for (const scope of page) yield scope;
    cursor = page[page.length - 1];
  }
}

/**
 * Transaction advisory lock works with transaction-pooling proxies too. A Redis
 * slot marker suppresses a second instance arriving after the first completes.
 * Redis failure is fail-closed. Pending DB targets are retried next cycle.
 */
export async function runSchedulerCycle(name: string, minutes: number, work: Work): Promise<CycleOutcome> {
  if (running.has(name)) return "skipped";
  const slot = Math.floor(Date.now() / (minutes * 60_000));
  const cycle = (async (): Promise<CycleOutcome> => {
    if (!redis) throw new Error("Scheduler requires Redis");
    const client = await pool.connect();
    let broken = false;
    const onError = () => { broken = true; };
    client.on("error", onError);
    try {
      await client.query("BEGIN");
      const lock = await client.query("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS locked", [`tsp:scheduler:${name}`]);
      if (!lock.rows[0]?.locked) return "skipped";
      const claimed = await redis.set(`scheduler:slot:${name}:${slot}`, "1", "EX", Math.max(120, minutes * 120), "NX");
      if (!claimed) return "skipped";
      const assertConnected = async () => {
        if (broken) throw new Error("Scheduler lock connection lost");
        await client.query("SELECT 1");
      };
      const run = `${slot}:${Date.now()}`;
      try { await observeSchedulerStart(name, minutes, run); }
      catch { console.error("[scheduler:health] Could not record cycle start"); }
      let succeeded = false;
      try { await work(slot, assertConnected); succeeded = true; }
      finally {
        try { await observeSchedulerFinish(name, run, succeeded); }
        catch { console.error("[scheduler:health] Could not record cycle completion"); }
      }
      return "ran";
    } finally {
      try { await client.query("ROLLBACK"); } catch { broken = true; }
      client.removeListener("error", onError);
      client.release(broken);
    }
  })();
  running.set(name, cycle);
  try { return await cycle; } finally { running.delete(name); }
}

/** A standby job runs only when the Cloud Run function has not handled it lately (see execution-health). */
async function functionHasIt(name: string): Promise<boolean> {
  const handled = await functionHandledRecently(name);
  if (handled === standingIn.has(name)) {
    if (handled) { standingIn.delete(name); console.log(`[scheduler] ${name}: the Cloud Run function is running it again`); }
    else { standingIn.add(name); console.warn(`[scheduler] ${name}: the Cloud Run function has not run it lately; running it here`); }
  }
  return handled;
}

function schedule(name: string, minutes: number, work: Work, standby = false): string {
  const expression = intervalCron(minutes);
  if (tasks.has(name)) return expression;
  tasks.set(name, cron.schedule(expression, async () => {
    try {
      // Checked before the cycle claims its slot, so standing by never blocks the function's run.
      if (standby && await functionHasIt(name)) return;
      await runSchedulerCycle(name, minutes, work);
    }
    catch (error) { console.error(`[scheduler] ${name} cycle failed:`, error); }
  }, { timezone: "UTC", noOverlap: true }));
  return expression;
}

async function refreshActiveUsers(slot: number, assertConnected: () => Promise<void>): Promise<void> {
  for await (const scope of scopes()) {
    await assertConnected();
    if (!(await storage.getSchedulerActivity(scope)).active) continue;
    await enqueueInboxRefresh({ ...scope, priority: "low", triggeredBy: "cron", dedupeKey: `cron:active:${slot}:${scope.tenantId}:${scope.userId}` });
  }
}

async function refreshTopUsers(slot: number, assertConnected: () => Promise<void>): Promise<void> {
  // Bounded top-k, not an unbounded cross-tenant in-memory result set.
  const top: Array<TenantScope & { engagement: number }> = [];
  for await (const scope of scopes()) {
    await assertConnected();
    const { engagement } = await storage.getSchedulerActivity(scope);
    if (engagement <= 0) continue;
    top.push({ ...scope, engagement });
    top.sort((a, b) => b.engagement - a.engagement);
    if (top.length > 50) top.pop();
  }
  for (const { tenantId, userId } of top) {
    await assertConnected();
    await enqueueInboxRefresh({ tenantId, userId, priority: "high", triggeredBy: "cron", dedupeKey: `cron:top:${slot}:${tenantId}:${userId}` });
  }
}

/**
 * Through Cloud Tasks, a post is also sent ahead of its time and held there until then, so the sweep need not
 * run every minute: each post due before the next two sweeps goes now, and one missed sweep makes nothing late.
 * The schedule routes send each post as it is scheduled, which covers those set closer than a sweep away.
 */
export function publishHorizon(env: NodeJS.ProcessEnv = process.env, now = Date.now()): Date | undefined {
  if (!tasksFor("publish", env)) return undefined;
  return new Date(now + 2 * SCHEDULER_JOB_SETTINGS.publish.minutes(env) * 60_000);
}

export async function publishDueDrafts(assertConnected: () => Promise<void> = async () => undefined): Promise<void> {
  const until = publishHorizon();
  for await (const scope of scopes()) {
    await assertConnected();
    const schedules = await storage.getScheduledDraftsForPublishing(scope, 50, until);
    for (const scheduled of schedules) {
      const targets = await storage.getDraftScheduleTargetsForPublishing(scope, scheduled.id);
      for (const target of targets) {
        await assertConnected();
        // Do not mark the parent queued before enqueue: partial failures and
        // crashes must leave remaining targets discoverable for reconciliation.
        const id = await enqueuePublishDraft({ ...scope, draftId: scheduled.draftId, draftScheduleId: scheduled.id,
          draftScheduleTargetId: target.id, platform: target.platform, publishAt: scheduled.scheduledPublishAt, attemptNumber: 1 });
        if (!id) throw new Error("Publish scheduler queue unavailable");
      }
    }
  }
}

/** What each job does; when and where it runs is in jobs/scheduler-jobs.ts. */
const SCHEDULER_WORK: Record<SchedulerJobName, Work> = {
  active: refreshActiveUsers,
  top: refreshTopUsers,
  publish: async (_slot, assertConnected) => publishDueDrafts(assertConnected),
  "email-digest": async (_slot, assertConnected) => (await import("./email-digest")).runEmailDigestCycle(assertConnected),
  "email-planning": async (_slot, assertConnected) => (await import("./email-planning")).runPlanningEmailCycle(assertConnected),
  "email-communications": async (_slot, assertConnected) => (await import("./email-communications")).runEmailCommunicationsCycle(assertConnected),
  "admin-operations": async () => (await import("../services/admin-incidents")).synchronizeIncidents(),
  "admin-rollups": async (_slot, assertConnected) => (await import("../services/admin-rollups")).collectAdminRollups(assertConnected),
  invitations: async () => (await import("../services/invitations-store")).pruneInvitationsIfInstalled(),
  "pool-crawl": async (_slot, assertConnected) => (await import("./pool-crawl")).runPoolCrawlCycle(assertConnected),
};

/**
 * One run of an external job, for the Cloud Run function. It takes the same lock and slot marker as
 * an in-process run, so a retried, duplicate or overlapping trigger (or the app still timing the same
 * job during a cutover) never runs a slot twice.
 */
export async function runExternalJob(name: SchedulerJobName, env: NodeJS.ProcessEnv = process.env): Promise<CycleOutcome | "disabled"> {
  const job = SCHEDULER_JOB_SETTINGS[name];
  if (!job.external) throw new Error(`Scheduler job ${name} runs only inside the app`);
  if (!job.enabled(env)) return "disabled";
  const minutes = job.minutes(env);
  intervalCron(minutes);
  const outcome = await runSchedulerCycle(name, minutes, SCHEDULER_WORK[name]);
  // Only a run that did not fail tells the app to stand down; a failing function leaves the app to run it.
  try { await noteFunctionHandled(name, minutes); }
  catch { console.error(`[scheduler] Could not record that the function handled ${name}`); }
  return outcome;
}

export async function initializeScheduler(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (env.BACKGROUND_JOBS_ENABLED !== "true" || env.NODE_ENV !== "production" || env.CRON_SCHEDULER !== "true") {
    const stranded = env.NODE_ENV === "production" ? appOnlyJobs(env) : [];
    // The external jobs run in the tsp-scheduler function; these would run nowhere.
    if (stranded.length) console.warn(`[scheduler] ${stranded.join(", ")} turned on, but only an always-on app runs them (BACKGROUND_JOBS_ENABLED=true, CRON_SCHEDULER=true); not running`);
    return false;
  }
  const standby = new Set(standbyJobs(env));
  const jobs = [...inProcessJobs(env), ...standby].map(name => ({ name, minutes: SCHEDULER_JOB_SETTINGS[name].minutes(env), work: SCHEDULER_WORK[name] }));
  // Validate everything before registering any task (no half-started scheduler).
  jobs.forEach(job => intervalCron(job.minutes));
  if (!redis) throw new Error("Scheduler requires Redis");
  for (const job of jobs) schedule(job.name, job.minutes, job.work, standby.has(job.name));
  if (externalScheduler(env)) console.log(`[scheduler] ${[...standby].join(", ") || "No jobs"} run in the Cloud Run function; this app stands in if it stops`);
  return true;
}

export async function stopScheduler(): Promise<void> {
  for (const task of tasks.values()) await task.stop();
  tasks.clear();
  standingIn.clear();
  await Promise.allSettled(running.values());
}
