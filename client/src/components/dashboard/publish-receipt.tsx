import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { getPlatformMeta } from "@/lib/platforms";
import type { PublishJobLog } from "@shared/schema";

/** Receipts are fetched only on explicit expansion, never for every list card. */
/** Plain words for delivery history (user testing: raw states, "Mode: live", "Provider post ID"). */
const LOG_STATUS: Record<string, string> = {
  pending: "Sending", publishing: "Sending", published: "Posted", simulated: "Demo only", failed: "Not posted", retrying: "Will retry",
  scheduled: "Scheduled", unknown: "Needs checking", accepted_unverified: "Needs checking", manual_published: "Posted (you confirmed)",
  superseded: "Replaced by a newer attempt", explicit_retry: "Sent again", cancelled: "Cancelled",
};

export function PublishReceipt({ draftId }: { draftId: string }) {
  const [expanded, setExpanded] = useState(false);
  const { data: logs, isLoading, isError, refetch, isFetching } = useQuery<PublishJobLog[]>({
    queryKey: [`/api/drafts/${encodeURIComponent(draftId)}/publish-logs`],
    queryFn: async ({ signal }) => {
      const response = await apiRequest("GET", `/api/drafts/${encodeURIComponent(draftId)}/publish-logs`, undefined, { signal });
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("Invalid receipt response");
      return rows;
    },
    enabled: expanded,
  });
  return <section className="mt-3 text-xs">
    <Button size="sm" variant="ghost" aria-expanded={expanded} aria-controls={`receipt-${draftId}`} onClick={() => setExpanded(value => !value)}>
      {expanded ? "Hide delivery history" : "Show delivery history"}
    </Button>
    {expanded && <div id={`receipt-${draftId}`} className="mt-2 max-h-60 space-y-2 overflow-y-auto rounded-md border p-3">
      {isLoading ? <p role="status">Loading delivery history…</p> : isError ? <div role="alert">
        <p>Delivery history couldn't be loaded. This doesn't mean the post failed.</p>
        <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>Try again</Button>
      </div> : !logs?.length ? <p>No publish log is available yet. This is not confirmation of delivery.</p> : logs.map(log => <div key={log.id} className="space-y-1 break-words border-b pb-2 last:border-0">
        <p>{getPlatformMeta(log.platform).label} · {LOG_STATUS[log.status] ?? "Needs checking"}{(log.maxAttempts ?? 1) > 1 ? ` · try ${log.attempt} of ${log.maxAttempts}` : ""}</p>
        {log.startedAt && <p className="text-muted-foreground">{new Date(log.startedAt).toLocaleString()}</p>}
        {log.executionMode === "live" && log.receiptKind === "provider_id" && log.publishedPostId && <p>Confirmed by the platform (post {log.publishedPostId}).</p>}
        {log.status === "simulated" && <p>Demo only: nothing was sent.</p>}
        {log.receiptKind === "unavailable" && <p>Accepted by the platform; it doesn't confirm delivery.</p>}
        {log.evidence && <div><p>{log.evidence.decision === "delivered" ? "You confirmed it was posted." : log.evidence.decision === "not_delivered" ? "You said it wasn't posted." : "Not resolved yet."}</p>{log.evidence.receipt && /^https?:\/\//.test(log.evidence.receipt) && <p><a className="text-primary underline-offset-4 hover:underline" href={log.evidence.receipt} target="_blank" rel="noopener noreferrer">Open the post</a></p>}</div>}
        {log.errorMessage && <p className="text-destructive whitespace-pre-wrap">{log.errorMessage}</p>}
      </div>)}
    </div>}
  </section>;
}