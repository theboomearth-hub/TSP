import { articleSourcingEnabled } from "../lib/article-sourcing";

/**
 * When and where each timed job runs. No database or Redis imports, so the deploy tooling
 * (script/functions-config.ts) reads the same settings the app and the function use.
 * The work itself is in jobs/scheduler.ts.
 */
export interface SchedulerJobSettings {
  /** Minutes between runs; must be exact as a five-field UTC cron (intervalCron). */
  minutes(env: NodeJS.ProcessEnv): number;
  enabled(env: NodeJS.ProcessEnv): boolean;
  /**
   * Run by the Cloud Run function (server/functions/scheduler.ts) on a Cloud Scheduler trigger once
   * EXTERNAL_SCHEDULER=true takes them out of the app. A job that reads the app's own process state
   * must stay in the app: admin-operations reports the AI health that only the app's process sees.
   */
  external: boolean;
}

/** Only accept intervals expressible exactly by a five-field UTC cron. */
export function intervalCron(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 1) throw new Error("Cron interval must be a positive integer");
  if (minutes < 60 && 60 % minutes === 0) return `*/${minutes} * * * *`;
  if (minutes % 60 === 0 && minutes <= 1440 && 24 % (minutes / 60) === 0) return `0 */${minutes / 60} * * *`;
  throw new Error(`Unsupported cron interval: ${minutes} minutes`);
}

const setting = (name: string, fallback: number) => (env: NodeJS.ProcessEnv) => Number(env[name] || String(fallback));
const everyMinute = () => 1;
const always = () => true;

/** Every timed job, in registration order. */
export const SCHEDULER_JOB_SETTINGS = {
  // Story finding runs only with article sourcing on; writing is keyword-only otherwise.
  active: { minutes: setting("CRON_REFRESH_INTERVAL", 360), enabled: env => articleSourcingEnabled(env), external: false },
  top: { minutes: setting("CRON_REFRESH_TOPUSERS_INTERVAL", 30), enabled: env => articleSourcingEnabled(env), external: false },
  publish: { minutes: setting("CRON_PUBLISH_INTERVAL", 1), enabled: always, external: true },
  // The daily digest lists recent stories.
  "email-digest": { minutes: everyMinute, enabled: env => env.EMAIL_DIGEST_ENABLED === "true" && articleSourcingEnabled(env), external: false },
  /** Monday plan, weekly top picks (EMAIL_PLANNING_ENABLED) and watchlist alerts (EMAIL_WATCH_ALERTS_ENABLED); see jobs/email-planning.ts. */
  "email-planning": { minutes: setting("CRON_EMAIL_INTERVAL", 1), enabled: env => env.EMAIL_PLANNING_ENABLED === "true" || env.EMAIL_WATCH_ALERTS_ENABLED === "true", external: true },
  // Billing outbox recovery is essential, independent of digest/marketing gates. Payment-failure emails go out
  // when the webhook arrives, so this is their backstop: hourly (CRON_EMAIL_INTERVAL=60) lets the database sleep.
  "email-communications": { minutes: setting("CRON_EMAIL_INTERVAL", 1), enabled: always, external: true },
  "admin-operations": { minutes: everyMinute, enabled: env => env.ADMIN_OPERATIONS_ENABLED === "true", external: false },
  "admin-rollups": { minutes: () => 15, enabled: env => env.ADMIN_ROLLUPS_ENABLED === "true", external: true },
  /** Retention cleanup for friend invitations (services/invitations-store.ts), once an hour. */
  invitations: { minutes: () => 60, enabled: always, external: true },
  /** The shared article index: poll due publications, fetch bodies, prune (see jobs/pool-crawl.ts). */
  "pool-crawl": { minutes: setting("POOL_CRAWL_INTERVAL", 15), enabled: env => env.POOL_CRAWL_ENABLED !== "false" && articleSourcingEnabled(env), external: false },
} satisfies Record<string, SchedulerJobSettings>;
export type SchedulerJobName = keyof typeof SCHEDULER_JOB_SETTINGS;

const jobNames = Object.keys(SCHEDULER_JOB_SETTINGS) as SchedulerJobName[];

export function externalScheduler(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.EXTERNAL_SCHEDULER === "true";
}

/** The jobs the app times itself: every enabled job, less those the Cloud Run function runs. */
export function inProcessJobs(env: NodeJS.ProcessEnv = process.env): SchedulerJobName[] {
  return jobNames.filter(name => SCHEDULER_JOB_SETTINGS[name].enabled(env) && !(externalScheduler(env) && SCHEDULER_JOB_SETTINGS[name].external));
}

/** With EXTERNAL_SCHEDULER, the enabled external jobs: the app runs one only if the function stops running it. */
export function standbyJobs(env: NodeJS.ProcessEnv = process.env): SchedulerJobName[] {
  if (!externalScheduler(env)) return [];
  return jobNames.filter(name => SCHEDULER_JOB_SETTINGS[name].enabled(env) && SCHEDULER_JOB_SETTINGS[name].external);
}

/**
 * Enabled jobs that only an always-on app runs (they are not external): with the app's scheduler off,
 * as when tsp-app bills per request, nothing runs them.
 */
export function appOnlyJobs(env: NodeJS.ProcessEnv = process.env): SchedulerJobName[] {
  return jobNames.filter(name => SCHEDULER_JOB_SETTINGS[name].enabled(env) && !SCHEDULER_JOB_SETTINGS[name].external);
}

export function isExternalJob(name: unknown): name is SchedulerJobName {
  return typeof name === "string" && Object.prototype.hasOwnProperty.call(SCHEDULER_JOB_SETTINGS, name)
    && SCHEDULER_JOB_SETTINGS[name as SchedulerJobName].external;
}

/** The enabled external jobs and their UTC cron, for creating one Cloud Scheduler job each. */
export function externalJobSchedules(env: NodeJS.ProcessEnv): { name: SchedulerJobName; cron: string }[] {
  return jobNames.filter(name => SCHEDULER_JOB_SETTINGS[name].external && SCHEDULER_JOB_SETTINGS[name].enabled(env))
    .map(name => ({ name, cron: intervalCron(SCHEDULER_JOB_SETTINGS[name].minutes(env)) }));
}
