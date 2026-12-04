import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { apiRequest } from "@/lib/queryClient";
import { invalidatePublishingQueries, recheckPublishingRecovery, type ScheduleTarget } from "@/lib/publishing";
import { PLATFORMS } from "@/lib/platforms";

/** The server blocks a decision for five minutes after a send starts, while it may still be in flight. */
const IN_FLIGHT_MS = 5 * 60_000;
const ACTIVITY_URLS: Record<string, string> = { linkedin: "https://www.linkedin.com/in/me/recent-activity/all/" };

/** A sent post whose outcome the provider didn't confirm, and which nothing is still sending. */
export function needsDeliveryCheck(target: Pick<ScheduleTarget, "status" | "updatedAt" | "revision">, now = Date.now()): boolean {
  if (target.revision === undefined) return false;
  if (target.status === "unknown" || target.status === "accepted_unverified") return true;
  return target.status === "publishing" && Boolean(target.updatedAt) && Date.parse(target.updatedAt!) < now - IN_FLIGHT_MS;
}

/**
 * Two plain choices for an unconfirmed delivery. User testing (1 Dec 2026): a post sat in
 * "delivery unknown" for 11 days behind an operator form ("Record manual reconciliation",
 * "provider receipt", "in-flight workers"). The author can see their own profile; we can't.
 * Nothing is resent unless they say the post isn't there, so it can never appear twice.
 */
export function DeliveryCheck({ draftId, target }: Readonly<{ draftId: string; target: ScheduleTarget }>) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [link, setLink] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  if (!needsDeliveryCheck(target)) return null;
  const name = PLATFORMS.find(platform => platform.value === target.platform)?.label ?? target.platform;
  const activity = ACTIVITY_URLS[target.platform];
  const base = `/api/drafts/${encodeURIComponent(draftId)}/schedule/targets/${encodeURIComponent(target.id)}`;
  // "unknown" and "accepted_unverified" mean the attempt finished; a stale "publishing" claim is
  // past the server's five-minute in-flight block. Either way nothing is still sending.
  const decide = (decision: "delivered" | "not_delivered") => apiRequest("POST", `${base}/reconcile`, {
    expectedRevision: target.revision, decision, workerStopped: true,
    note: decision === "delivered" ? `The author checked ${name} and confirmed the post is there.` : `The author checked ${name} and the post is not there.`,
    ...(decision === "delivered" ? { receipt: link.trim() || `Confirmed by the author on ${name}` } : {}),
  });

  const run = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try { await work(); setResult({ ok: true, text: done }); }
    catch (error) { setResult({ ok: false, text: `${error instanceof Error ? error.message : "That didn't go through."} Refresh and check the status before trying again.` }); }
    finally { recheckPublishingRecovery(draftId); await invalidatePublishingQueries().catch(() => undefined); setBusy(false); }
  };

  return <div className="mt-3 space-y-3 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm" data-testid={`delivery-check-${target.id}`}>
    <div>
      <p className="font-medium">Is this post on {name}?</p>
      <p className="mt-1 text-muted-foreground">{name} didn't confirm whether it went out, so we haven't sent it again. Check your {name} activity, then tell us what you see.</p>
    </div>
    {activity && <a href={activity} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
      Open my {name} activity<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
    {confirming
      ? <form className="space-y-2" onSubmit={event => { event.preventDefault(); void run(() => decide("delivered"), `Marked as posted on ${name}.`); }}>
        <label className="block text-xs font-medium" htmlFor={`post-link-${target.id}`}>Link to the post (optional)</label>
        <Input id={`post-link-${target.id}`} type="url" inputMode="url" maxLength={300} placeholder={`https://www.${target.platform}.com/…`} value={link} onChange={event => setLink(event.target.value)} disabled={busy} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy}>Mark as posted</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Back</Button>
        </div>
      </form>
      : <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => setConfirming(true)} data-testid={`button-delivered-${target.id}`}>It's on {name}</Button>
        <AlertDialog>
          <AlertDialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={busy} data-testid={`button-not-delivered-${target.id}`}>It's not there — post again</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Post it to {name} again?</AlertDialogTitle>
              <AlertDialogDescription>Only do this if you checked and the post isn't on your profile. If it is there, posting again would show it twice.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Not yet</AlertDialogCancel>
              <AlertDialogAction onClick={() => void run(async () => {
                await decide("not_delivered");
                await apiRequest("POST", `${base}/retry`);
              }, `Sending it to ${name} again. You'll see the result in Posted or Outbox.`)}>Post again</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>}
    {result && <p role={result.ok ? "status" : "alert"} className={result.ok ? "text-success" : "text-destructive"}>{result.text}</p>}
  </div>;
}
