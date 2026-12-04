import type Bull from "bull";
import { storage, ScheduleConflictError, type TenantScope } from "../../storage";
import { publishToPlatform } from "../../services/publishers";
import { PublishingPolicyError } from "../../services/publishing-policy";
import type { PublishingMode } from "@shared/publishing-capabilities";
import { emailTemplates, sendAppEmail } from "../../services/email";

export interface PublishDraftJobConfig {
  tenantId: string;
  userId: string;
  draftId: string;
  draftScheduleId: string;
  draftScheduleTargetId?: string;
  publishAt: Date | string;
}

export interface PublishDraftJobData extends PublishDraftJobConfig {
  platform: string;
  attemptNumber: number;
}

export interface PublishDraftJobProgress {
  platform: string;
  status: "publishing" | "published" | "simulated" | "accepted_unverified" | "failed" | "skipped" | "unknown";
  postId?: string;
  error?: string;
}

/**
 * The DB claim fences concurrent/stale deliveries, not the external provider.
 * A crash after sending leaves the target publishing (reconciliation required).
 * Never automatically replay an ambiguous external side effect.
 */
/** The provider certainly did not create the post (refused it, or it never left). */
class ProviderRefusedError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); this.name = "ProviderRefusedError"; }
}

const platformName = (platform: string) => PLATFORMS_FOR_MESSAGES[platform] ?? platform.charAt(0).toUpperCase() + platform.slice(1);
const PLATFORMS_FOR_MESSAGES: Record<string, string> = { linkedin: "LinkedIn", twitter: "X", devto: "DEV", bluesky: "Bluesky", mastodon: "Mastodon", facebook: "Facebook", threads: "Threads" };

export async function handlePublishDraft(job: Bull.Job<PublishDraftJobData>): Promise<PublishDraftJobProgress> {
  const { tenantId, userId, draftId, draftScheduleId, draftScheduleTargetId, platform } = job.data;
  if (!tenantId || !userId) throw new Error("Job missing tenant/user scope");
  const scope: TenantScope = { tenantId, userId };
  const attempt = (job.attemptsMade ?? 0) + 1;
  const maxAttempts = job.opts?.attempts ?? 3;
  const draft = await storage.claimPublishTarget(scope, job.data);
  if (!draft || !draftScheduleTargetId) return { platform, status: "skipped" };
  const claim = draft.publishClaim;
  let sent = false;
  let postId: string | undefined;
  let receiptKind: "provider_id" | "unavailable" | "none" = "none";
  let outcome: "published" | "simulated" | "accepted_unverified";
  const finish = async (status: "published" | "simulated" | "accepted_unverified" | "failed" | "scheduled" | "unknown", error?: string) => {
    const saved = await storage.finishPublishTarget(scope, draftScheduleTargetId, status, {
      draftId, draftScheduleId, platform, targetId: draftScheduleTargetId, claimToken: claim.token,
      executionMode: claim.mode, receiptKind,
      status: status === "scheduled" ? "retrying" : status,
      publishedPostId: postId ?? null, errorMessage: error ?? null,
      attempt, maxAttempts,
    });
    if (!saved) throw new ScheduleConflictError("Publication claim no longer current");
  };

  try {
    await storage.createPublishLog(scope, { draftId, draftScheduleId, targetId: draftScheduleTargetId, claimToken: claim.token, executionMode: claim.mode, platform, status: "pending", attempt, maxAttempts });
    await storage.authorizePublishClaim(scope, draftId, draftScheduleTargetId, claim.token);
    sent = claim.mode === "live";
    const result = await publishToPlatform(scope, draftId, draft.content, platform, draft.media ?? [], claim.mode as PublishingMode);
    // The provider refused it or it never left: a plain failure, safe to retry, never "unknown".
    if (result.notSent && result.mode === claim.mode) { sent = false; throw new ProviderRefusedError(result.error ?? `${platformName(platform)} didn't accept this post.`, Boolean(result.retryable)); }
    if (!result.success || result.mode !== claim.mode) throw new Error("Delivery not confirmed");
    if (claim.mode !== "live" && result.status === "simulated" && !result.postId) outcome = "simulated";
    else if (claim.mode === "live" && result.status === "accepted_unverified" && result.receiptKind === "unavailable") {
      outcome = "accepted_unverified"; receiptKind = "unavailable";
    } else if (claim.mode === "live" && result.status === "published" && result.receiptKind === "provider_id" && result.postId) {
      outcome = "published"; postId = result.postId; receiptKind = "provider_id";
    } else throw new Error("Provider receipt unavailable");
    await finish(outcome);
  } catch (error) {
    if (sent) {
      // The request reached the provider but its answer was unclear: never resend automatically
      // (a duplicate post is worse than a missing one). Ask the author, by email and in Outbox.
      const reason = `${platformName(platform)} didn't confirm whether this post went out. Check your ${platformName(platform)} activity, then tell us in Outbox whether it's there.`;
      // Retain a known post ID if the database recovers after a commit failure.
      let recorded = false;
      try { await finish("unknown", reason); recorded = true; } catch { /* keep publishing: still blocks replay */ }
      job.discard?.();
      // Only the attempt that recorded the outcome notifies; a stale claim belongs to someone else.
      if (recorded) try {
        const user = await storage.getUser(userId);
        if (user?.email) await sendAppEmail({ type: "post_failed", recipient: user.email, recipientName: user.name, userId, ...emailTemplates.postNeedsCheck(platform), dedupeKey: `post-check:${draftScheduleTargetId}` });
      } catch { console.error("[publish] Delivery-check notification failed"); }
      throw new Error(reason);
    }
    const permanent = error instanceof ScheduleConflictError || error instanceof PublishingPolicyError || (error instanceof ProviderRefusedError && !error.retryable);
    const retry = !permanent && attempt < maxAttempts;
    const message = error instanceof PublishingPolicyError || error instanceof ProviderRefusedError ? error.message : `This post couldn't be sent to ${platformName(platform)}. Nothing was posted; your draft is safe.`;
    await finish(retry ? "scheduled" : "failed", message);
    if (!retry) {
      job.discard?.();
      // The failure is recorded; the email is best-effort and sent once per target.
      try {
        const user = await storage.getUser(userId);
        if (user?.email) await sendAppEmail({ type: "post_failed", recipient: user.email, recipientName: user.name, userId, ...emailTemplates.postFailed(platform, message), dedupeKey: `post-failed:${draftScheduleTargetId}` });
      } catch { console.error("[publish] Failure notification failed"); }
    }
    throw new Error(message);
  }

  const progress: PublishDraftJobProgress = { platform, status: outcome, ...(postId ? { postId } : {}) };
  // Auxiliary failures must never downgrade a committed publication or resend it.
  try { await job.progress(progress); } catch { console.error("[publish] Progress reporting failed"); }
  if (outcome !== "published") return progress;
  try {
    const user = await storage.getUser(userId);
    if (user?.email) await sendAppEmail({ type: "post_published", recipient: user.email, recipientName: user.name, userId, ...emailTemplates.postPublished(platform), dedupeKey: `post-published:${draftScheduleTargetId}` });
  } catch { console.error("[publish] Notification failed"); }
  return progress;
}
