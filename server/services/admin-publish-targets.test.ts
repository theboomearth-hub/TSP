import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { assertLocalTestServerAddress, requireLocalTestDatabase } from "../../test/database-safety";
import { pool } from "../db";
import { ownerDb, ownerPool } from "../../test/db-owner";
import { drafts, draftSchedules, draftScheduleTargets, tenants, users } from "@shared/schema";
import { getPublishTarget, listPublishTargets, publishWaitingAge } from "./admin-publish-targets";

// Real database: the point is that the app's restricted role, under per-workspace row security,
// still sees every workspace's posts once each read runs inside that workspace.
const prefix = `admin-targets-${randomUUID()}`;
const tenantIds = [`${prefix}-t1`, `${prefix}-t2`];
const userIds = [`${prefix}-u1`, `${prefix}-u2`];
const now = Date.now();
const minutes = (value: number) => new Date(now + value * 60_000);
// [workspace, schedule status, target status, due in minutes, last change in minutes]
const posts = [
  [0, "failed", "failed", -180, -180],
  [0, "failed", "unknown", -120, -120],
  [1, "failed", "failed", -60, -60],
  [0, "scheduled", "scheduled", -30, 0],
  [1, "scheduled", "queued", -5, 0],
  [0, "scheduled", "scheduled", 24 * 60, 0],
  [0, "publishing", "publishing", -1, -1],
  [0, "published", "published", -24 * 60, 0],
  [1, "cancelled", "scheduled", -48 * 60, 0],
] as const;
const ids = posts.map(() => randomUUID());
let validated = false;

beforeAll(async () => {
  const target = requireLocalTestDatabase();
  const { rows: [identity] } = await pool.query(`select current_database() as db, current_user as role, inet_server_port() as port,
    inet_server_addr()::text as address, rolsuper, rolbypassrls from pg_roles where rolname = current_user`);
  expect(identity).toMatchObject({ db: target.database, role: "tsp_app", port: target.port, rolsuper: false, rolbypassrls: false });
  assertLocalTestServerAddress(identity.address);
  validated = true;
  await ownerDb.insert(users).values(userIds.map(id => ({ id, email: `${id}@test.invalid` })));
  await ownerDb.insert(tenants).values(tenantIds.map(id => ({ id, name: id, kind: "personal" })));
  await ownerDb.insert(drafts).values(posts.map(([tenant], i) => ({ id: `${prefix}-d${i}`, tenantId: tenantIds[tenant], userId: userIds[tenant],
    platform: "linkedin", tone: "calm", content: "x" })));
  await ownerDb.insert(draftSchedules).values(posts.map(([tenant, status, , due], i) => ({ id: `${prefix}-s${i}`, tenantId: tenantIds[tenant],
    draftId: `${prefix}-d${i}`, scheduledPublishAt: minutes(due), status })));
  await ownerDb.insert(draftScheduleTargets).values(posts.map(([tenant, , status, , changed], i) => ({ id: ids[i], tenantId: tenantIds[tenant],
    draftScheduleId: `${prefix}-s${i}`, platform: "linkedin", status, retryCount: status === "failed" ? 3 : 0,
    lastError: "provider detail", updatedAt: minutes(changed) })));
});

afterAll(async () => {
  if (validated) {
    await ownerDb.delete(draftScheduleTargets).where(inArray(draftScheduleTargets.tenantId, tenantIds));
    await ownerDb.delete(draftSchedules).where(inArray(draftSchedules.tenantId, tenantIds));
    await ownerDb.delete(drafts).where(inArray(drafts.tenantId, tenantIds));
    await ownerDb.delete(tenants).where(inArray(tenants.id, tenantIds));
    await ownerDb.delete(users).where(inArray(users.id, userIds));
  }
  await pool.end();
  await ownerPool.end();
});

async function mine(state: "failed" | "waiting" | "active" | "delayed") {
  const items = [];
  for (let page = 1; ; page++) {
    const result = await listPublishTargets(state, page, new Date(now));
    items.push(...result.items.filter(item => tenantIds.includes(item.tenantId)));
    if (!result.hasMore) return items;
  }
}

it("lists each state across workspaces as the restricted role, in the order an admin works through them", async () => {
  expect((await pool.query("select count(*)::int as n from draft_schedule_targets where tenant_id = any($1)", [tenantIds])).rows[0].n).toBe(0);
  expect((await mine("failed")).map(item => item.id)).toEqual([ids[2], ids[1], ids[0]]);
  expect((await mine("waiting")).map(item => item.id)).toEqual([ids[3], ids[4]]);
  expect((await mine("active")).map(item => item.id)).toEqual([ids[6]]);
  expect((await mine("delayed")).map(item => item.id)).toEqual([ids[5]]);
});

it("describes the post without the provider's error text", async () => {
  const [failed] = await mine("failed");
  expect(failed).toMatchObject({ queue: "publishing", state: "failed", tenantId: tenantIds[1], userId: userIds[1], attemptsMade: 3,
    recoveryEligible: false, operationId: null, target: { platform: "linkedin", status: "failed" } });
  expect(JSON.stringify(failed)).not.toContain("provider detail");
});

it("reports how long the oldest due post has waited", async () => {
  const age = await publishWaitingAge(new Date(now));
  expect(age).toMatchObject({ available: true, complete: true });
  expect(age.scanned).toBeGreaterThanOrEqual(2);
  expect(age.oldestMs).toBeGreaterThanOrEqual(30 * 60_000);
});

it("finds one post by id in whichever workspace holds it", async () => {
  expect(await getPublishTarget(ids[4], new Date(now))).toMatchObject({ tenantId: tenantIds[1], state: "waiting" });
  expect(await getPublishTarget(ids[7], new Date(now))).toMatchObject({ state: "published" });
  expect(await getPublishTarget(ids[8], new Date(now))).toMatchObject({ state: "scheduled" });
  expect(await getPublishTarget(randomUUID())).toBeNull();
  expect(await getPublishTarget("not-an-id")).toBeNull();
});
