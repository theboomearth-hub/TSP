import { and, asc, count, desc, eq, gt, inArray, lte, min, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { drafts, draftSchedules, draftScheduleTargets, tenants } from "@shared/schema";
import type { AdminJobRecord } from "@shared/admin-controls";

/**
 * The admin view of publishing when posts go to the worker function through Cloud Tasks. Cloud Tasks
 * keeps no history to list, so the schedule tables are the record: each post's target row says
 * whether it failed, is due, is being published or is still ahead. Those tables enforce
 * per-workspace row security, so every read runs inside one workspace at a time.
 */
export type PublishTargetState = "failed" | "waiting" | "active" | "delayed";

const PAGE_SIZE = 25;
/** Rows read per workspace for one page; the deepest page a database view offers is MAX_ROWS / PAGE_SIZE. */
const MAX_ROWS = 1000;
const TENANT_BATCH = 100;
/** Targets the publish job would still pick up; the same filter as storage.getScheduledDraftsForPublishing. */
const PENDING_TARGET = ["scheduled", "queued"];
const LIVE_SCHEDULE = ["scheduled", "queued", "publishing"];

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function stateFilter(state: PublishTargetState, now: Date): SQL | undefined {
  switch (state) {
    // "unknown" means the provider may or may not have the post; it needs a person, like a failure.
    case "failed": return inArray(draftScheduleTargets.status, ["failed", "unknown"]);
    case "active": return eq(draftScheduleTargets.status, "publishing");
    case "waiting": return and(inArray(draftScheduleTargets.status, PENDING_TARGET), inArray(draftSchedules.status, LIVE_SCHEDULE),
      lte(draftSchedules.scheduledPublishAt, now));
    case "delayed": return and(inArray(draftScheduleTargets.status, PENDING_TARGET), inArray(draftSchedules.status, LIVE_SCHEDULE),
      gt(draftSchedules.scheduledPublishAt, now));
  }
}

/** Newest failures first; for the rest, whatever has waited longest or is due next. */
function order(state: PublishTargetState) {
  if (state === "failed") return [desc(draftScheduleTargets.updatedAt), asc(draftScheduleTargets.id)];
  if (state === "active") return [asc(draftScheduleTargets.updatedAt), asc(draftScheduleTargets.id)];
  return [asc(draftSchedules.scheduledPublishAt), asc(draftScheduleTargets.id)];
}

function sortKey(state: PublishTargetState, row: TargetRow): number {
  if (state === "failed") return -(row.updatedAt?.getTime() ?? 0);
  if (state === "active") return row.updatedAt?.getTime() ?? 0;
  return row.publishAt.getTime();
}

type TargetRow = {
  id: string; tenantId: string; userId: string | null; platform: string; status: string; retryCount: number | null;
  createdAt: Date | null; updatedAt: Date | null; publishedAt: Date | null; publishAt: Date;
};

/** Runs `read` once per workspace, inside one read-only transaction with that workspace's row security. */
async function eachTenant(read: (tx: Tx, tenantId: string) => Promise<void>) {
  let cursor: string | undefined;
  for (;;) {
    const page = await db.select({ id: tenants.id }).from(tenants).where(cursor ? gt(tenants.id, cursor) : undefined)
      .orderBy(tenants.id).limit(TENANT_BATCH);
    if (!page.length) return;
    await db.transaction(async tx => {
      await tx.execute(sql`set transaction read only`);
      await tx.execute(sql`select set_config('statement_timeout', '10000', true)`);
      for (const { id } of page) {
        await tx.execute(sql`select set_config('app.tenant_id', ${id}, true)`);
        await read(tx, id);
      }
    });
    if (page.length < TENANT_BATCH) return;
    cursor = page[page.length - 1].id;
  }
}

/** A target's state in queue terms; a finished post (published, cancelled...) keeps its own status. */
function stateOf(row: TargetRow, scheduleStatus: string, now: Date): string {
  if (["failed", "unknown"].includes(row.status)) return "failed";
  if (row.status === "publishing") return "active";
  if (PENDING_TARGET.includes(row.status) && LIVE_SCHEDULE.includes(scheduleStatus)) return row.publishAt <= now ? "waiting" : "delayed";
  return row.status;
}

function record(row: TargetRow, state: string): AdminJobRecord {
  // Never the provider's error text: like the queue view, this lists work, not failure payloads.
  return { id: row.id, queue: "publishing", state, tenantId: row.tenantId, userId: row.userId,
    attemptsMade: row.retryCount ?? 0, createdAt: (row.createdAt ?? row.publishAt).toISOString(),
    finishedAt: state === "failed" ? (row.updatedAt?.toISOString() ?? null) : (row.publishedAt?.toISOString() ?? null),
    recoveryEligible: false, operationId: null,
    target: { platform: row.platform, status: row.status, publishAt: row.publishAt.toISOString() } };
}

const columns = {
  id: draftScheduleTargets.id, tenantId: draftScheduleTargets.tenantId, userId: drafts.userId,
  platform: draftScheduleTargets.platform, status: draftScheduleTargets.status, retryCount: draftScheduleTargets.retryCount,
  createdAt: draftScheduleTargets.createdAt, updatedAt: draftScheduleTargets.updatedAt, publishedAt: draftScheduleTargets.publishedAt,
  publishAt: draftSchedules.scheduledPublishAt,
};

export async function listPublishTargets(state: PublishTargetState, page: number, now = new Date()) {
  const offset = (page - 1) * PAGE_SIZE;
  if (offset >= MAX_ROWS) return { items: [], page, hasMore: false };
  // Each workspace's first offset + PAGE_SIZE + 1 rows, merged: enough for this page and to know if there is another.
  const limit = Math.min(offset + PAGE_SIZE + 1, MAX_ROWS);
  const rows: TargetRow[] = [];
  await eachTenant(async (tx, tenantId) => {
    rows.push(...await tx.select(columns).from(draftScheduleTargets)
      .innerJoin(draftSchedules, eq(draftSchedules.id, draftScheduleTargets.draftScheduleId))
      .leftJoin(drafts, eq(drafts.id, draftSchedules.draftId))
      .where(and(eq(draftScheduleTargets.tenantId, tenantId), stateFilter(state, now)))
      .orderBy(...order(state)).limit(limit));
  });
  rows.sort((a, b) => sortKey(state, a) - sortKey(state, b) || a.id.localeCompare(b.id));
  const items = rows.slice(offset, offset + PAGE_SIZE).map(row => record(row, state));
  return { items, page, hasMore: rows.length > offset + PAGE_SIZE && offset + PAGE_SIZE < MAX_ROWS };
}

/** One post's target by id. The id does not say which workspace holds it, so each is checked until found. */
export async function getPublishTarget(id: string, now = new Date()): Promise<AdminJobRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  let found: AdminJobRecord | null = null;
  await eachTenant(async (tx, tenantId) => {
    if (found) return;
    const [row] = await tx.select({ ...columns, scheduleStatus: draftSchedules.status }).from(draftScheduleTargets)
      .innerJoin(draftSchedules, eq(draftSchedules.id, draftScheduleTargets.draftScheduleId))
      .leftJoin(drafts, eq(drafts.id, draftSchedules.draftId))
      .where(and(eq(draftScheduleTargets.tenantId, tenantId), eq(draftScheduleTargets.id, id))).limit(1);
    if (row) found = record(row, stateOf(row, row.scheduleStatus, now));
  });
  return found;
}

/** How long the oldest due post has gone unpublished. Every workspace is read, so the answer is complete. */
export async function publishWaitingAge(now = new Date()) {
  const seen = { oldest: Infinity, scanned: 0 };
  await eachTenant(async (tx, tenantId) => {
    const [row] = await tx.select({ count: count(), oldest: min(draftSchedules.scheduledPublishAt) })
      .from(draftScheduleTargets).innerJoin(draftSchedules, eq(draftSchedules.id, draftScheduleTargets.draftScheduleId))
      .where(and(eq(draftScheduleTargets.tenantId, tenantId), stateFilter("waiting", now)));
    if (!row?.count || !row.oldest) return;
    seen.scanned += row.count;
    seen.oldest = Math.min(seen.oldest, row.oldest.getTime());
  });
  return { available: true, oldestMs: seen.scanned ? Math.max(0, now.getTime() - seen.oldest) : null, scanned: seen.scanned, complete: true };
}
