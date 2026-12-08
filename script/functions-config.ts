import { mkdir, readFile, writeFile } from "fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { externalJobSchedules, SCHEDULER_JOB_SETTINGS } from "../server/jobs/scheduler-jobs";
import { TASK_QUEUES, tasksFor } from "../server/jobs/cloud-tasks";

/**
 * Configuration for the background-work functions, copied from the live tsp-app service so they never
 * drift from it: the same Secret Manager secrets and the same settings. Input:
 * `gcloud run services describe tsp-app --format=json`. Used by scripts/functions.sh.
 *
 * - tsp-scheduler runs the timed jobs, so it gets only what those read.
 * - tsp-worker runs publishing and Compose generation, which reach most of the app (AI providers,
 *   social accounts, media storage, email), so it gets all of the app's settings except those that
 *   would make it run workers or timers.
 */
type EnvEntry = { name: string; value?: string; valueFrom?: { secretKeyRef?: { name: string; key: string } } };
type Service = { spec?: { template?: { spec?: { serviceAccountName?: string; containers?: { env?: EnvEntry[] }[] } } } };

/** Credentials: copied only as Secret Manager references, never as plain values. */
export const SENSITIVE = ["DATABASE_URL", "REDIS_URL", "RESEND_API_KEY"] as const;
/** What the timed jobs read (publish, email, rollups, invitations), copied in the form the app holds it. */
export const SCHEDULER_SETTINGS = [
  ...SENSITIVE,
  "APP_URL", "RESEND_FROM_EMAIL", "PUBLISHING_MODE", "PLAN_LIMITS_ENABLED", "FREE_DAILY_GENERATIONS", "INVITATIONS_ENABLED",
  "EMAIL_WEEKLY_SUMMARY_ENABLED", "EMAIL_ANNOUNCEMENTS_ENABLED", "EMAIL_PLANNING_ENABLED", "EMAIL_WATCH_ALERTS_ENABLED",
  "ADMIN_ROLLUPS_ENABLED", "CRON_PUBLISH_INTERVAL", "CRON_EMAIL_INTERVAL", "ARTICLE_SOURCING_ENABLED",
] as const;
/** Longest publish sweep interval that is safe while the app does not send each post to Cloud Tasks at its time. */
const MAX_SWEEP_WITHOUT_TASKS = 5;
/** Always set on the scheduler: production queue names and behaviour, and a small database pool (one instance, a few jobs). */
export const SCHEDULER_FIXED = { NODE_ENV: "production", BACKGROUND_JOBS_ENABLED: "true", DB_POOL_MAX: "3" } as const;
/** Always set on the worker, never copied: it runs one task per request, no queue workers and no timers. */
export const WORKER_FIXED = { NODE_ENV: "production", BACKGROUND_JOBS_ENABLED: "false", CRON_SCHEDULER: "false", DB_POOL_MAX: "5" } as const;
/** App settings the worker does not take: its own fixed ones, the app's job routing, and the web server's. */
const NOT_FOR_WORKER = new Set<string>([...Object.keys(WORKER_FIXED), "PORT", "EXTERNAL_SCHEDULER", "CLOUD_TASKS_JOBS",
  "CLOUD_TASKS_PROJECT", "CLOUD_TASKS_LOCATION", "CLOUD_TASKS_WORKER_URL", "CLOUD_TASKS_INVOKER"]);

/** Where the scheduler sends publish jobs: the deployed worker function. */
export interface TasksTarget { project: string; location: string; workerUrl: string; invoker: string }

export interface FunctionConfig {
  env: Record<string, string>;
  /** gcloud --set-secrets entries: KEY=secret:version. */
  secrets: string[];
}

function containerEnv(service: Service): Map<string, EnvEntry> {
  const entries = service.spec?.template?.spec?.containers?.[0]?.env;
  if (!entries) throw new Error("The service description has no container environment");
  return new Map(entries.map(entry => [entry.name, entry]));
}

function copy(entry: EnvEntry, into: FunctionConfig) {
  const ref = entry.valueFrom?.secretKeyRef;
  if (ref) into.secrets.push(`${entry.name}=${ref.name}:${ref.key}`);
  // Cloud Run gives a variable listed without a value the empty string, which code may read
  // differently from an unset one (AI_FALLBACK_PROVIDER), so it is copied as empty, not dropped.
  else into.env[entry.name] = entry.value ?? "";
}

function requireSettings(byName: Map<string, EnvEntry>) {
  for (const name of SENSITIVE) {
    const entry = byName.get(name);
    // A credential held as a plain value would be copied into the function's configuration in the clear.
    if (!entry?.valueFrom?.secretKeyRef) throw new Error(`${name} must come from Secret Manager on the app before a function can use it`);
  }
  if (!byName.get("APP_URL")) throw new Error("APP_URL is not set on the app; email links need it");
}

/** The scheduler function's settings, and the Cloud Scheduler trigger for each enabled external job. */
export function schedulerConfig(service: Service, tasks?: TasksTarget): FunctionConfig & { jobs: { name: string; cron: string }[] } {
  const byName = containerEnv(service);
  requireSettings(byName);
  const config: FunctionConfig = { env: {}, secrets: [] };
  const appEnv: NodeJS.ProcessEnv = {};
  for (const name of SCHEDULER_SETTINGS) {
    const entry = byName.get(name);
    if (!entry) continue;
    copy(entry, config);
    // Which jobs are on is decided by plain flags; a secret's value is never read here.
    if (!entry.valueFrom) appEnv[name] = entry.value ?? "";
  }
  // Read, not copied: whether the app sends each post to Cloud Tasks decides how often the sweep may run.
  const routing = byName.get("CLOUD_TASKS_JOBS");
  if (routing && !routing.valueFrom) appEnv.CLOUD_TASKS_JOBS = routing.value ?? "";
  Object.assign(config.env, SCHEDULER_FIXED, schedulerCadence(appEnv));
  // The publish job hands each due post to the worker function, not to a Bull queue.
  if (tasks) Object.assign(config.env, { CLOUD_TASKS_JOBS: "publish", CLOUD_TASKS_PROJECT: tasks.project,
    CLOUD_TASKS_LOCATION: tasks.location, CLOUD_TASKS_WORKER_URL: tasks.workerUrl, CLOUD_TASKS_INVOKER: tasks.invoker });
  return { ...config, jobs: externalJobSchedules(appEnv) };
}

/**
 * The intervals the triggers fire at, set on the scheduler function too, always explicitly: it counts each run
 * in a slot of its own interval, so if it thought a job ran less often than its trigger fires, it would skip runs.
 */
export function schedulerCadence(appEnv: NodeJS.ProcessEnv): { CRON_PUBLISH_INTERVAL: string; CRON_EMAIL_INTERVAL: string } {
  const publish = SCHEDULER_JOB_SETTINGS.publish.minutes(appEnv);
  // A slow sweep delays posts unless the app sends each one to Cloud Tasks, held until its time.
  if (publish > MAX_SWEEP_WITHOUT_TASKS && !tasksFor("publish", appEnv)) {
    throw new Error(`CRON_PUBLISH_INTERVAL=${publish} delays posts unless the app sends them through Cloud Tasks (CLOUD_TASKS_JOBS with publish)`);
  }
  return { CRON_PUBLISH_INTERVAL: String(publish), CRON_EMAIL_INTERVAL: String(SCHEDULER_JOB_SETTINGS["email-communications"].minutes(appEnv)) };
}

/** The worker function's settings: everything the app has, less what would make it run workers or timers. */
export function workerConfig(service: Service): FunctionConfig {
  const byName = containerEnv(service);
  requireSettings(byName);
  const config: FunctionConfig = { env: {}, secrets: [] };
  for (const entry of byName.values()) {
    // VITE_ values are baked into the browser bundle at build time; the server never reads them.
    if (NOT_FOR_WORKER.has(entry.name) || entry.name.startsWith("VITE_")) continue;
    copy(entry, config);
  }
  Object.assign(config.env, WORKER_FIXED);
  return config;
}

/** The Secret Manager secrets a set of --set-secrets entries reads, for granting access to them. */
export function secretNames(secrets: string[]): string[] {
  return [...new Set(secrets.map(entry => entry.split("=")[1].split(":")[0]))].sort();
}

/** The account the app runs as; it sends tasks, so it needs permission on the queues. */
export function appServiceAccount(service: Service): string {
  const account = service.spec?.template?.spec?.serviceAccountName;
  if (!account) throw new Error("The service description names no service account");
  return account;
}

/** gcloud --env-vars-file: JSON strings are valid YAML double-quoted scalars, so any value is safe. */
export function envYaml(env: Record<string, string>): string {
  return Object.entries(env).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n") + "\n";
}

/** One line per Cloud Tasks queue: name|maxAttempts|minBackoff|maxBackoff|maxConcurrentDispatches. */
export function queueLines(): string {
  return Object.values(TASK_QUEUES).map(queue =>
    [queue.queue, queue.maxAttempts, queue.minBackoff, queue.maxBackoff, queue.maxConcurrentDispatches].join("|")).join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [serviceJson, outDir, workerUrl, invoker, project, location] = process.argv.slice(2);
  if (!serviceJson || !outDir) { console.error("usage: functions-config.ts <service.json> <out-dir> [<worker-url> <invoker> <project> <location>]"); process.exit(2); }
  (async () => {
    const service = JSON.parse(await readFile(serviceJson, "utf-8")) as Service;
    const tasks = workerUrl && invoker && project && location ? { workerUrl, invoker, project, location } : undefined;
    const scheduler = schedulerConfig(service, tasks);
    const worker = workerConfig(service);
    await mkdir(outDir, { recursive: true });
    await writeFile(`${outDir}/scheduler-env.yaml`, envYaml(scheduler.env));
    await writeFile(`${outDir}/scheduler-secrets.txt`, scheduler.secrets.join(","));
    await writeFile(`${outDir}/scheduler-secret-names.txt`, secretNames(scheduler.secrets).join("\n") + "\n");
    await writeFile(`${outDir}/jobs.txt`, scheduler.jobs.map(job => `${job.name}|${job.cron}`).join("\n") + "\n");
    await writeFile(`${outDir}/scheduler-cadence.txt`, `CRON_PUBLISH_INTERVAL=${scheduler.env.CRON_PUBLISH_INTERVAL},CRON_EMAIL_INTERVAL=${scheduler.env.CRON_EMAIL_INTERVAL}`);
    await writeFile(`${outDir}/worker-env.yaml`, envYaml(worker.env));
    await writeFile(`${outDir}/worker-secrets.txt`, worker.secrets.join(","));
    await writeFile(`${outDir}/worker-secret-names.txt`, secretNames(worker.secrets).join("\n") + "\n");
    await writeFile(`${outDir}/queues.txt`, queueLines());
    await writeFile(`${outDir}/app-account.txt`, `${appServiceAccount(service)}\n`);
    console.log(`scheduler settings: ${Object.keys(scheduler.env).join(", ")}; secrets: ${scheduler.secrets.map(entry => entry.split("=")[0]).join(", ")}`);
    console.log(`scheduler jobs: ${scheduler.jobs.map(job => `${job.name} (${job.cron})`).join(", ")}${tasks ? "" : "; publish jobs go to the Bull queue (no worker URL given)"}`);
    console.log(`worker: ${Object.keys(worker.env).length} settings, ${worker.secrets.length} secrets`);
  })().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}
