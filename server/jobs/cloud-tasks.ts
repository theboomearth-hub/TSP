import { createHash } from "node:crypto";

/**
 * Background work for the `tsp-worker` Cloud Run function (server/functions/worker.ts), sent through
 * Cloud Tasks. With it the app runs no queue workers, so Cloud Run bills it only while it answers
 * requests (docs/production-cloud-run.md, "Background work in Cloud Run functions").
 *
 * CLOUD_TASKS_JOBS lists the kinds sent this way (`publish`, `editorial`); a kind left out stays on its
 * Bull queue and the app's own workers. Each task is one authenticated POST to the worker: Cloud Tasks
 * retries it with backoff, and a task name admits one task per job, so a repeated enqueue is a no-op.
 */
export const TASK_KINDS = ["publish", "editorial"] as const;
export type TaskKind = typeof TASK_KINDS[number];

export interface TaskQueueSettings {
  queue: string;
  /** Attempts in all, the first included. The publish handler reads it to decide when a failure is final. */
  maxAttempts: number;
  minBackoff: string;
  maxBackoff: string;
  maxConcurrentDispatches: number;
  /** How long Cloud Tasks waits for the worker's answer; the worker's timeout must be longer. */
  dispatchDeadline: string;
}

/** One queue per kind. The deploy tooling (script/functions-config.ts) creates them with these settings. */
export const TASK_QUEUES: Record<TaskKind, TaskQueueSettings> = {
  // Bull ran three attempts with backoff. The database claim fences any repeat (storage.claimPublishTarget).
  publish: { queue: "tsp-publish", maxAttempts: 3, minBackoff: "10s", maxBackoff: "120s", maxConcurrentDispatches: 4, dispatchDeadline: "300s" },
  // A paid AI request is never started twice; the job fails at EDITORIAL_DEADLINE_MS (300 s) on its own.
  editorial: { queue: "tsp-editorial", maxAttempts: 1, minBackoff: "10s", maxBackoff: "10s", maxConcurrentDispatches: 10, dispatchDeadline: "330s" },
};

export interface CloudTasksSettings {
  project: string;
  location: string;
  /** The worker function's URL; also the audience of the OIDC token Cloud Tasks sends. */
  workerUrl: string;
  /** Service account whose OIDC token Cloud Tasks sends; the only account allowed to call the worker. */
  invoker: string;
}

const REQUIRED = ["CLOUD_TASKS_PROJECT", "CLOUD_TASKS_LOCATION", "CLOUD_TASKS_WORKER_URL", "CLOUD_TASKS_INVOKER"] as const;

export function isTaskKind(value: unknown): value is TaskKind {
  return typeof value === "string" && (TASK_KINDS as readonly string[]).includes(value);
}

function listedKinds(env: NodeJS.ProcessEnv): string[] {
  return (env.CLOUD_TASKS_JOBS ?? "").split(",").map(kind => kind.trim()).filter(Boolean);
}

/** Whether this kind of work goes to the worker function. */
export function tasksFor(kind: TaskKind, env: NodeJS.ProcessEnv = process.env): boolean {
  return listedKinds(env).includes(kind);
}

/** The Cloud Tasks settings, or undefined when nothing is sent this way. Throws on an incomplete setup. */
export function cloudTasksSettings(env: NodeJS.ProcessEnv = process.env): CloudTasksSettings | undefined {
  const kinds = listedKinds(env);
  if (!kinds.length) return undefined;
  const unknown = kinds.filter(kind => !isTaskKind(kind));
  if (unknown.length) throw new Error(`CLOUD_TASKS_JOBS has unknown kinds: ${unknown.join(", ")} (known: ${TASK_KINDS.join(", ")})`);
  const missing = REQUIRED.filter(name => !env[name]?.trim());
  if (missing.length) throw new Error(`CLOUD_TASKS_JOBS is set, so ${missing.join(", ")} must be set too`);
  const workerUrl = env.CLOUD_TASKS_WORKER_URL!.trim();
  if (!/^https:\/\/[^/\s]+/.test(workerUrl)) throw new Error("CLOUD_TASKS_WORKER_URL must be the worker function's https URL");
  return { project: env.CLOUD_TASKS_PROJECT!.trim(), location: env.CLOUD_TASKS_LOCATION!.trim(), workerUrl, invoker: env.CLOUD_TASKS_INVOKER!.trim() };
}

/**
 * The task's name within its queue. Cloud Tasks refuses a second task under a name it has seen recently
 * (about an hour after the first one finishes), which turns a repeated enqueue into a no-op, as a Bull
 * job ID did. Hashed, because names that share a prefix crowd one part of the queue.
 */
export function taskId(kind: TaskKind, key: string): string {
  return `${kind}-${createHash("sha256").update(key).digest("hex").slice(0, 40)}`;
}

type Fetch = typeof fetch;
const METADATA_TOKEN = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
let cachedToken: { value: string; expiresAt: number } | undefined;

/** The running service account's access token, from the Cloud Run metadata server. */
async function accessToken(fetchImpl: Fetch): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - 60_000 > Date.now()) return cachedToken.value;
  const response = await fetchImpl(METADATA_TOKEN, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Metadata server token: HTTP ${response.status}`);
  const body = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string" || !body.access_token) throw new Error("Metadata server returned no access token");
  const seconds = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 300;
  cachedToken = { value: body.access_token, expiresAt: Date.now() + seconds * 1000 };
  return cachedToken.value;
}

/** Test hook only. */
export function resetCloudTasksTokenForTests() { cachedToken = undefined; }

export type DispatchOutcome = "created" | "exists";

/** Cloud Tasks holds a task at most 30 days; work due later is sent once it comes within this reach. */
export const MAX_TASK_DELAY_MS = 29 * 86_400_000;

/**
 * Creates the task that runs this job in the worker, at once or at `runAt`. "exists": a task under this name was already
 * admitted (a repeated or retried enqueue), which callers treat as success. Throws if Cloud Tasks
 * refuses or does not answer in time; the work stays saved, as with a Bull outage.
 */
export async function dispatchTask(kind: TaskKind, key: string, payload: Record<string, unknown>,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: Fetch; timeoutMs?: number; runAt?: Date } = {}): Promise<DispatchOutcome> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const settings = cloudTasksSettings(env);
  if (!settings || !tasksFor(kind, env)) throw new Error(`${kind} work is not sent through Cloud Tasks`);
  const queue = TASK_QUEUES[kind];
  const parent = `projects/${settings.project}/locations/${settings.location}/queues/${queue.queue}`;
  const task = {
    name: `${parent}/tasks/${taskId(kind, key)}`,
    dispatchDeadline: queue.dispatchDeadline,
    // Held by Cloud Tasks until then; a time in the past runs at once.
    ...(options.runAt ? { scheduleTime: options.runAt.toISOString() } : {}),
    httpRequest: {
      url: settings.workerUrl,
      httpMethod: "POST",
      headers: { "Content-Type": "application/json" },
      body: Buffer.from(JSON.stringify({ ...payload, kind })).toString("base64"),
      oidcToken: { serviceAccountEmail: settings.invoker, audience: settings.workerUrl },
    },
  };
  const response = await fetchImpl(`https://cloudtasks.googleapis.com/v2/${parent}/tasks`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken(fetchImpl)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ task }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 8_000),
  });
  if (response.ok) return "created";
  if (response.status === 409) return "exists";
  if (response.status === 401) cachedToken = undefined;
  throw new Error(`Cloud Tasks refused the ${kind} task: HTTP ${response.status}`);
}
