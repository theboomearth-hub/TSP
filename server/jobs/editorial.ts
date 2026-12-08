import Bull from "bull";
import type Redis from "ioredis";
import { createHash, randomUUID } from "node:crypto";
import { redis } from "../lib/redis";
import { queueOptions } from "./queue";
import type { TenantScope } from "../storage";
import { executeEditorialRequest, type PreparedEditorialRequest } from "../services/editorial-request";
import { TopicBriefUnavailableError, topicBriefFailure } from "../services/topicBriefError";
import { AIGenerationError, getAIErrorResponse, getEditorialModelIdentity } from "../services/openRouter";
import { CrawlError, sourceFailureBody } from "../services/crawlerFetch";
import { resolveTenantContext } from "../services/tenancy";
import { can } from "../services/permissions";
import { assertGenerationAdmission, generationAccessFailure, generationOperationId, runGeneration } from "../services/generation-quota";
import { cloudTasksSettings, dispatchTask, tasksFor } from "./cloud-tasks";

// Bump whenever prompts, evidence selection, or response semantics change.
export const EDITORIAL_VERSION = "grounded-editorial-v6-gemini-pro";
export const EDITORIAL_INPUT_TTL = 600;
export const EDITORIAL_RESULT_TTL = 300;
export const EDITORIAL_DEADLINE_MS = 300_000;
const prefix = "editorial:v1:";
const recordKey = (id: string) => `${prefix}job:${id}`;
const cancelKey = (id: string) => `${prefix}cancel:${id}`;
const validId = (id: string) => /^[0-9a-f-]{36}$/.test(id);

export interface EditorialProgress { platformsCompleted: number; platformsTotal: number }
export interface EditorialJobStatus {
  jobId: string;
  status: "queued" | "active" | "completed" | "failed" | "cancelled";
  progress: EditorialProgress;
  error?: ReturnType<typeof getAIErrorResponse>;
}
export class EditorialQueueUnavailableError extends Error {
  constructor() { super("Editorial queue unavailable. Please try again later."); }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

export function editorialQueueName(environment: string | undefined, model: unknown): string {
  if (environment !== "development" && environment !== "production") return "editorial_generation";
  // Local servers and overlapping production revisions must not consume jobs
  // for another model/pipeline. Keep shared status/result keys for polling.
  const digest = createHash("sha256").update(stable({ model, version: EDITORIAL_VERSION })).digest("hex").slice(0, 12);
  return `editorial_generation-${environment}-${digest}`;
}

export function editorialInputHash(scope: TenantScope, prepared: PreparedEditorialRequest, identity: unknown = getEditorialModelIdentity()) {
  // input.requestIntent separates deliberate regeneration from retries of one intent.
  return createHash("sha256").update(stable({ scope: { tenantId: scope.tenantId, userId: scope.userId },
    prepared: { ...prepared, input: { ...prepared.input, selectedPlatforms: [...prepared.input.selectedPlatforms].sort((a, b) => a.localeCompare(b)) } },
    identity, version: EDITORIAL_VERSION })).digest("hex");
}

// All state transitions are atomic. Results cannot overwrite a concurrent cancel,
// and a replayed/stalled worker cannot claim a job that already started spending.
export const editorialScripts = {
  create: `-- editorial:create
local existing = redis.call('GET', KEYS[2])
if existing then return existing end
redis.call('HSET', KEYS[1], 'tenantId', ARGV[2], 'userId', ARGV[3], 'input', ARGV[4], 'progress', ARGV[5], 'createdAt', ARGV[6], 'status', 'queued', 'dedupe', KEYS[2], 'identity', ARGV[8])
redis.call('EXPIRE', KEYS[1], ARGV[7])
redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[7])
return ARGV[1]`,
  claim: `-- editorial:claim
if redis.call('HGET', KEYS[1], 'status') ~= 'queued' or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'status', 'active')
redis.call('HDEL', KEYS[1], 'input')
return 1`,
  progress: `-- editorial:progress
if redis.call('HGET', KEYS[1], 'status') ~= 'active' then return 0 end
local previous = cjson.decode(redis.call('HGET', KEYS[1], 'progress'))
local progress = cjson.decode(ARGV[1])
if progress.platformsCompleted > previous.platformsCompleted then redis.call('HSET', KEYS[1], 'progress', ARGV[1]) end
return 1`,
  finish: `-- editorial:finish
local state = redis.call('HGET', KEYS[1], 'status')
if not state or (state ~= 'queued' and state ~= 'active') then return 0 end
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'status', ARGV[2], ARGV[3], ARGV[4])
redis.call('HDEL', KEYS[1], 'input')
redis.call('EXPIRE', KEYS[1], ARGV[5])
local dedupe = redis.call('HGET', KEYS[1], 'dedupe')
if redis.call('GET', dedupe) == ARGV[1] then
  redis.call('EXPIRE', dedupe, math.max(tonumber(ARGV[5]), redis.call('TTL', dedupe)))
end
return 1`,
  cancel: `-- editorial:cancel
if redis.call('HGET', KEYS[1], 'tenantId') ~= ARGV[2] or redis.call('HGET', KEYS[1], 'userId') ~= ARGV[3] then return 0 end
local state = redis.call('HGET', KEYS[1], 'status')
if state ~= 'queued' and state ~= 'active' then return 1 end
redis.call('SET', KEYS[2], '1', 'EX', ARGV[4])
redis.call('HSET', KEYS[1], 'status', 'cancelled')
redis.call('HDEL', KEYS[1], 'input', 'result')
redis.call('EXPIRE', KEYS[1], ARGV[4])
local dedupe = redis.call('HGET', KEYS[1], 'dedupe')
if redis.call('GET', dedupe) == ARGV[1] then redis.call('EXPIRE', dedupe, math.max(tonumber(ARGV[4]), redis.call('TTL', dedupe))) end
return 1`,
};

type Store = Pick<Redis, "eval" | "hgetall" | "get">;
/** Where an admitted job is sent to run: a Bull queue, or Cloud Tasks to the worker function. */
type WorkQueue = { add(data: { id: string }, options?: Bull.JobOptions): Promise<unknown> };
const authorize = async (scope: TenantScope) => {
  const actor = await resolveTenantContext(scope.userId, scope.tenantId);
  return Boolean(actor && can(actor, "generation:create:own"));
};

export class EditorialJobs {
  private readonly controllers = new Set<AbortController>();
  constructor(private readonly store: Store, private readonly queue: WorkQueue,
    private readonly execute = executeEditorialRequest, private readonly allowed = authorize) {}

  async enqueue(scope: TenantScope, prepared: PreparedEditorialRequest): Promise<string> {
    const input = JSON.stringify(prepared);
    if (Buffer.byteLength(input) > 100_000) throw new AIGenerationError("ai_invalid_input");
    await assertGenerationAdmission(scope.tenantId);
    const id = randomUUID();
    const identity = stable({ model: getEditorialModelIdentity(), version: EDITORIAL_VERSION });
    const dedupe = `${prefix}dedupe:${editorialInputHash(scope, prepared)}`;
    try {
      const jobId = await this.store.eval(editorialScripts.create, 2, recordKey(id), dedupe, id,
        scope.tenantId, scope.userId, input, JSON.stringify({ platformsCompleted: 0, platformsTotal: prepared.input.selectedPlatforms.length }),
        Date.now(), EDITORIAL_INPUT_TTL, identity);
      if (typeof jobId !== "string" || !validId(jobId)) throw new EditorialQueueUnavailableError();
      const record = await this.owned(scope, jobId);
      if (!record) throw new EditorialQueueUnavailableError();
      if (record.status === "queued") {
        // Re-adding the same ID safely recovers an uncertain enqueue response.
        // Keep the reservation on errors: never start an alternative paid request.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([this.queue.add({ id: jobId }, { jobId, attempts: 1, removeOnComplete: true, removeOnFail: true }),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new EditorialQueueUnavailableError()), 8_000); })]);
        } finally { clearTimeout(timer); }
      }
      return jobId;
    } catch { throw new EditorialQueueUnavailableError(); }
  }

  private async owned(scope: TenantScope, id: string) {
    if (!validId(id)) return null;
    const record = await this.store.hgetall(recordKey(id));
    return record.tenantId === scope.tenantId && record.userId === scope.userId ? record : null;
  }

  async status(scope: TenantScope, id: string): Promise<EditorialJobStatus | null> {
    let record = await this.owned(scope, id);
    if (!record) return null;
    if (["queued", "active"].includes(record.status) && Date.now() - Number(record.createdAt) >= EDITORIAL_DEADLINE_MS) {
      await this.fail(id, new AIGenerationError("ai_timeout"));
      record = await this.owned(scope, id);
      if (!record) return null;
    }
    return { jobId: id, status: record.status as EditorialJobStatus["status"], progress: JSON.parse(record.progress),
      ...(record.error ? { error: JSON.parse(record.error) } : {}) };
  }

  async result(scope: TenantScope, id: string) {
    const record = await this.owned(scope, id);
    return record?.status === "completed" && record.result ? JSON.parse(record.result) : null;
  }

  async cancel(scope: TenantScope, id: string) {
    if (!validId(id)) return false;
    return Boolean(await this.store.eval(editorialScripts.cancel, 2, recordKey(id), cancelKey(id),
      id, scope.tenantId, scope.userId, EDITORIAL_RESULT_TTL));
  }

  private async fail(id: string, error: unknown) {
    const failure = error instanceof CrawlError ? { status: 422, body: sourceFailureBody(error) }
      : error instanceof TopicBriefUnavailableError ? topicBriefFailure(error)
      : generationAccessFailure(error) ?? getAIErrorResponse(error);
    await this.store.eval(editorialScripts.finish, 2, recordKey(id), cancelKey(id), id, "failed", "error", JSON.stringify(failure), EDITORIAL_RESULT_TTL);
  }

  async process(id: string): Promise<void> {
    if (!validId(id)) return;
    const record = await this.store.hgetall(recordKey(id));
    if (!record.input) return;
    if (!await this.store.eval(editorialScripts.claim, 2, recordKey(id), cancelKey(id))) return;
    const controller = new AbortController();
    this.controllers.add(controller);
    const deadlineAt = Number(record.createdAt) + EDITORIAL_DEADLINE_MS;
    const remainingBudget = () => {
      controller.signal.throwIfAborted();
      const remaining = deadlineAt - Date.now();
      if (!Number.isSafeInteger(deadlineAt) || remaining <= 0) throw new AIGenerationError("ai_timeout");
      return remaining;
    };
    const timer = setTimeout(() => controller.abort(new AIGenerationError("ai_timeout")), Math.max(0, deadlineAt - Date.now()));
    let checking = false;
    const check = async () => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        if (await this.store.get(cancelKey(id))) controller.abort(new AIGenerationError("ai_cancelled"));
        const current = await this.store.hgetall(recordKey(id));
        if (current.status !== "active") controller.abort(new AIGenerationError("ai_cancelled"));
      } catch { controller.abort(new AIGenerationError("ai_unavailable")); }
      finally { checking = false; }
    };
    const poller = setInterval(() => { void check(); }, 250);
    try {
      remainingBudget();
      if (record.identity !== stable({ model: getEditorialModelIdentity(), version: EDITORIAL_VERSION })) throw new AIGenerationError("ai_configuration");
      if (!await this.allowed({ tenantId: record.tenantId, userId: record.userId })) throw new AIGenerationError("ai_cancelled");
      await check();
      remainingBudget();
      const prepared = JSON.parse(record.input) as PreparedEditorialRequest;
      const scope = { tenantId: record.tenantId, userId: record.userId };
      // Trusted persisted owner, never a payload-supplied scope.
      prepared.options = { voice: prepared.options.voice, format: prepared.options.format, userContext: prepared.options.userContext,
        ...(prepared.options.shape ? { shape: prepared.options.shape } : {}), scope: { tenantId: scope.tenantId }, voiceScope: scope };
      const completed = new Set<string>();
      const serialized = await runGeneration(scope, generationOperationId(prepared.input.requestIntent ?? id),
        "url" in prepared.input ? "selected" : "manual", prepared.input, controller.signal, async () => {
          // Authorization and quota admission can wait; never reuse the pre-wait remainder.
          const remaining = remainingBudget();
          const result = await this.execute(prepared, controller.signal, async platform => {
            controller.signal.throwIfAborted();
            completed.add(platform);
            await this.store.eval(editorialScripts.progress, 1, recordKey(id), JSON.stringify({
              platformsCompleted: completed.size, platformsTotal: prepared.input.selectedPlatforms.length,
            }));
          }, Math.min(remaining, 240_000), { deadlineAt, jobId: id });
          await check();
          remainingBudget();
          const output = JSON.stringify(result);
          if (Buffer.byteLength(output) > 512_000) throw new AIGenerationError("ai_invalid_output");
          return output;
        });
      // Only expose a completed result AFTER durable generation success commits.
      // A later Redis failure affects delivery, not the recorded provider outcome.
      remainingBudget();
      const saved = await this.store.eval(editorialScripts.finish, 2, recordKey(id), cancelKey(id), id, "completed", "result", serialized, EDITORIAL_RESULT_TTL);
      if (!saved) { controller.abort(new AIGenerationError("ai_cancelled")); controller.signal.throwIfAborted(); }
    } catch (error) {
      controller.abort();
      await this.fail(id, error);
    } finally {
      clearTimeout(timer); clearInterval(poller);
      controller.abort(); this.controllers.delete(controller);
    }
  }

  abortWorkers() { for (const controller of this.controllers) controller.abort(new AIGenerationError("ai_cancelled")); }
}

let queue: Bull.Queue<{ id: string }> | undefined;
let jobs: EditorialJobs | undefined;
const clients = new Set<Redis>();
export function getEditorialJobs() { return jobs; }
export function initializeEditorialJobs() {
  if (jobs || !redis || !process.env.REDIS_URL) return jobs;
  const options = queueOptions(process.env.REDIS_URL);
  const environment = process.env.NODE_ENV;
  let identity: ReturnType<typeof getEditorialModelIdentity> | undefined;
  if (environment === "development" || environment === "production") {
    try { identity = getEditorialModelIdentity(); }
    catch (error) {
      if (environment === "production" || !(error instanceof AIGenerationError) || error.code !== "ai_configuration") throw error;
      // Keep the app available without joining a queue with an unverified identity.
      console.warn("[editorial] Development queue disabled: invalid AI configuration");
      return undefined;
    }
  }
  if (tasksFor("editorial")) {
    cloudTasksSettings();
    // The tsp-worker function runs each job (processEditorialJob); this app only admits and reports.
    // Re-sending the same ID is refused by name, like re-adding a Bull job.
    jobs = new EditorialJobs(redis, { add: async ({ id }) => dispatchTask("editorial", id, { id }) });
    console.log("[editorial] Jobs are sent to the worker function through Cloud Tasks");
    return jobs;
  }
  const name = editorialQueueName(environment, identity);
  queue = new Bull(name, { ...options,
    createClient: (type, config) => {
      const client = options.createClient!(type, config);
      clients.add(client as unknown as Redis);
      return client;
    },
    settings: { maxStalledCount: 0 },
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true },
  });
  jobs = new EditorialJobs(redis, queue);
  const worker = jobs;
  queue.on("error", () => console.error("[editorial] Queue connection failure"));
  queue.on("failed", () => console.error("[editorial] Worker failed; automatic retry disabled"));
  if (process.env.BACKGROUND_JOBS_ENABLED === "false") {
    console.log("[editorial] Queue worker explicitly disabled; producer remains available");
  } else {
    queue.process(2, async job => {
      try { await worker.process(job.data.id); }
      catch { throw new EditorialQueueUnavailableError(); }
    });
  }
  return jobs;
}

/**
 * Runs one admitted job in the tsp-worker function (a Cloud Tasks delivery). The Redis record holds the
 * input and fences it: only the first delivery claims a queued job, so a repeat does nothing. The
 * outcome, success or failure, is written to the record that the author's browser reads.
 */
export async function processEditorialJob(id: string): Promise<void> {
  if (!redis) throw new Error("Editorial jobs need Redis");
  const worker = new EditorialJobs(redis, { add: async () => { throw new Error("The worker function does not admit editorial jobs"); } });
  await worker.process(id);
}

export async function closeEditorialJobs() {
  jobs?.abortWorkers();
  try { await queue?.close(); }
  finally {
    for (const client of clients) client.disconnect();
    clients.clear(); queue = undefined; jobs = undefined;
  }
}