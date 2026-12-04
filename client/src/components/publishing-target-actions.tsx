import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PublishingReconciliation } from "./publishing-reconciliation";
import { DeliveryCheck, needsDeliveryCheck } from "./delivery-check";
import { PLATFORMS } from "@/lib/platforms";
import { invalidatePublishingQueries, recheckPublishingRecovery, type PublishingSchedule, type ScheduleTarget } from "@/lib/publishing";
import { queryClient } from "@/lib/queryClient";

/** Plain status words; raw states like "unknown" or "accepted_unverified" confused testers. */
const STATUS_LABELS: Record<string, string> = {
  scheduled: "Scheduled", queued: "Sending soon", publishing: "Sending", published: "Posted", failed: "Not posted", cancelled: "Cancelled",
  simulated: "Demo only", manual_published: "Posted (you confirmed)", unknown: "Needs checking", accepted_unverified: "Needs checking",
};

export function ScheduleTargetActions({ item }: Readonly<{ item: PublishingSchedule }>) {
  // The evidence form is an operator tool; authors get two plain choices (DeliveryCheck).
  // /api/me is loaded by the app's sign-in gate before any page renders.
  const staff = Boolean(queryClient.getQueryData<{ platformRole?: string | null }>(["/api/me"])?.platformRole);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const act = async (target: ScheduleTarget, retry: boolean) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const url = `/api/drafts/${encodeURIComponent(item.draftId)}/schedule/targets/${encodeURIComponent(target.id)}`;
      const response = await fetch(retry ? `${url}/retry` : url, { method: retry ? "POST" : "DELETE", credentials: "include" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || "Unable to update this target");
    } catch (failure) {
      setError(`${failure instanceof Error ? failure.message : "Unable to update this target"}. Refresh status before trying again; the request may have been saved.`);
    } finally {
      // Even a 503 may have saved a retry generation for the scheduler.
      recheckPublishingRecovery(item.draftId);
      try {
        await invalidatePublishingQueries();
      } catch {
        setError("Status could not be refreshed. Check status before trying again; the request may have been saved.");
      } finally {
        lock.current = false;
        setBusy(false);
      }
    }
  };
  return <div className="mt-2 space-y-2" aria-live="polite">
    {!item.targets?.length && <p className="text-xs text-muted-foreground">Status isn't available right now. Refresh before trying again, in case the post already went out.</p>}
    {(item.targets ?? []).map((target) => {
      const label = PLATFORMS.find((platform) => platform.value === target.platform)?.label ?? target.platform;
      return <div key={target.id} className="space-y-1">
        <Badge variant={target.status === "failed" ? "destructive" : "outline"} className="max-w-full whitespace-normal break-words">{label}: {STATUS_LABELS[target.status] ?? "Needs checking"}</Badge>
        {target.lastError && <p className="break-words text-xs text-destructive">{label}: {target.lastError}</p>}
        <div className="flex flex-wrap gap-1">
          {target.status === "failed" && <Button size="sm" variant="outline" disabled={busy || !!error} onClick={() => act(target, true)} aria-label={`Retry ${target.platform}`}>Retry {label}</Button>}
          {["scheduled", "queued", "failed"].includes(target.status) && <Button size="sm" variant="ghost" disabled={busy || !!error} onClick={() => act(target, false)} aria-label={`Cancel ${target.platform}`}>Cancel {label}</Button>}
        </div>
        {target.status === "publishing" && <p className="text-xs text-muted-foreground">Sending now, so it can't be cancelled.</p>}
        {target.status === "simulated" && <p className="text-xs">Demo only: nothing was sent to {label}.</p>}
        {target.status === "manual_published" && <p className="text-xs">You confirmed this is on {label}.</p>}
        {["unknown", "accepted_unverified"].includes(target.status) && !needsDeliveryCheck(target) && <p className="text-xs text-muted-foreground">Not sent again automatically, so it can't be posted twice. Refresh to check it.</p>}
        <DeliveryCheck draftId={item.draftId} target={target} />
        {staff && <PublishingReconciliation draftId={item.draftId} target={target} />}
      </div>;
    })}
    {error && <div role="alert" className="text-xs text-destructive">{error}<Button variant="outline" size="sm" disabled={busy} onClick={async () => {
      recheckPublishingRecovery(item.draftId);
      try { await invalidatePublishingQueries(); setError(""); }
      catch { setError("Status could not be refreshed. Check the provider before trying again."); }
    }}>Refresh target status</Button></div>}
  </div>;
}