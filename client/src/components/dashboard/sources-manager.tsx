import { useId, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Rss, Globe, Trash2, CheckCircle2, XCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fieldLabelRowClassName } from "@/components/ui/field";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { UserSource } from "@shared/schema";

/**
 * Shared "add your own sources" panel — the only thing (besides live
 * keyword search) Discover ever fetches from. Used both inline in Profile
 * Settings and in a Sheet directly on the Discover page, so there's one
 * place a user can add as many URLs as they want, no pre-configured list.
 */
/** Where a source comes from, readably: the site, or the site a news search follows. */
function sourceSite(feedUrl: string): string {
  try {
    const url = new URL(feedUrl);
    const site = url.hostname === "news.google.com" ? url.searchParams.get("q")?.match(/^site:(.+)$/)?.[1] : null;
    if (site) return `${site} (followed through news search)`;
    return url.hostname.replace(/^www\./, "");
  } catch { return feedUrl; }
}

/** Publications that couldn't be connected, with the reason (user testing: failures were hidden here). */
function PublicationFailures() {
  const { data = [] } = useQuery<Array<{ name: string; status: string; message: string }>>({ queryKey: ["/api/sources/publications"], retry: false });
  const failed = data.filter(item => item.status === "failed");
  if (!failed.length) return null;
  return <div role="status" className="mb-3 space-y-1 rounded-md border border-warning/40 bg-warning-subtle p-3 text-xs" data-testid="publication-failures">
    <p className="font-medium">{failed.length === 1 ? "1 publication isn't connected" : `${failed.length} publications aren't connected`}</p>
    <ul className="space-y-1">{failed.map(item => <li key={item.name}><span className="font-medium">{item.name}:</span> {item.message}</li>)}</ul>
  </div>;
}

export function SourcesManagerContent() {
  const { toast } = useToast();
  const sourceInputId = useId();
  const { data: sources = [], isLoading: sourcesLoading } = useQuery<UserSource[]>({ queryKey: ["/api/sources"] });
  const { data: sourceSuggestions = [] } = useQuery<Array<{ id: string; name: string; feedUrl: string }>>({ queryKey: ["/api/sources/suggestions"] });
  const [newSourceInput, setNewSourceInput] = useState("");

  const addSourceMutation = useMutation({
    mutationFn: async (input: string) => (await apiRequest("POST", "/api/sources", { input })).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sources"] });
      setNewSourceInput("");
      toast({ title: "Source added", description: "We'll include it the next time you refresh Discover." });
    },
    onError: (error: Error) => toast({ title: "Couldn't add that source", description: error.message, variant: "destructive" }),
  });
  const addSuggestedSourceMutation = useMutation({
    mutationFn: async (suggestion: { name: string; feedUrl: string }) => (await apiRequest("POST", "/api/sources", suggestion)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/sources"] }); toast({ title: "Source added" }); },
    onError: (error: Error) => toast({ title: "Couldn't add that source", description: error.message, variant: "destructive" }),
  });
  const toggleSourceMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => apiRequest("PATCH", `/api/sources/${id}`, { isActive }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/sources"] }),
  });
  const deleteSourceMutation = useMutation({
    mutationFn: async (id: string) => apiRequest("DELETE", `/api/sources/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/sources"] }); toast({ title: "Source removed" }); },
  });

  return (
    <div className="space-y-4">
      {sourcesLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <PublicationFailures />
      )}
      {sourcesLoading ? null : sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sources added yet. Add a website or feed URL below.</p>
      ) : (
        <div className="space-y-2">
          {sources.map((source) => (
            <div key={source.id} className="flex items-center gap-3 rounded-[4px] border p-3" data-testid={`source-${source.id}`}>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-info-subtle">
                {source.sourceType === "webpage" ? <Globe className="h-4 w-4 text-info" /> : <Rss className="h-4 w-4 text-info" />}
              </div>
              <div className="min-w-0 flex-1">
                {/* Full names (two lines) and the site, not a cut-off URL (user testing: "Campaign …", "https://www...."). */}
                <p className="line-clamp-2 break-words text-sm font-medium">{source.name}</p>
                <p className="truncate text-xs text-muted-foreground" title={source.feedUrl}>{sourceSite(source.feedUrl)}</p>
                {source.lastFetchStatus === "error" && (
                  <p className="break-words text-xs text-destructive">{source.lastFetchError || "This source could not be read. Try again later or check its URL."}</p>
                )}
              </div>
              {source.lastFetchStatus === "ok" && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-label="Last fetch succeeded" />}
              {source.lastFetchStatus === "error" && <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-label="Last fetch failed" />}
              <label htmlFor={`${sourceInputId}-${source.id}-active`} className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                <span className="sr-only">{`${source.isActive ? "Disable" : "Enable"} ${source.name}`}</span>
                <Switch
                  id={`${sourceInputId}-${source.id}-active`}
                  checked={source.isActive}
                  onCheckedChange={(checked) => toggleSourceMutation.mutate({ id: source.id, isActive: checked })}
                  aria-label={`${source.isActive ? "Disable" : "Enable"} ${source.name}`}
                />
              </label>
              <Button type="button" variant="ghost" size="icon" disabled={deleteSourceMutation.isPending} onClick={() => deleteSourceMutation.mutate(source.id)} aria-label={`Remove ${source.name}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="space-y-2">
        <div className={fieldLabelRowClassName}>
          <Label htmlFor={sourceInputId}>Source URL</Label>
          <InfoTooltip label="Source URL" descriptionId={`${sourceInputId}-help`}>
            Paste the publication's actual URL; names alone are not matched to guessed domains.
            Public feeds and readable webpages are supported.
            Refreshes process up to 30 sources at a time, oldest fetched first.
          </InfoTooltip>
        </div>
        <div className="flex items-center gap-2">
          <Input
            id={sourceInputId}
            value={newSourceInput}
            onChange={(event) => setNewSourceInput(event.target.value)}
            placeholder="https://publication.com/blog"
            aria-describedby={`${sourceInputId}-help ${sourceInputId}-warning`}
            maxLength={300}
            disabled={addSourceMutation.isPending || addSuggestedSourceMutation.isPending}
            onKeyDown={(event) => { if (event.key === "Enter" && newSourceInput.trim() && !addSourceMutation.isPending && !addSuggestedSourceMutation.isPending) addSourceMutation.mutate(newSourceInput.trim()); }}
          />
          <Button type="button" onClick={() => addSourceMutation.mutate(newSourceInput.trim())} disabled={!newSourceInput.trim() || addSourceMutation.isPending || addSuggestedSourceMutation.isPending}>
            <Plus className="mr-2 h-4 w-4" />{addSourceMutation.isPending ? "Adding..." : "Add"}
          </Button>
        </div>
      </div>
      <p id={`${sourceInputId}-warning`} className="text-xs text-muted-foreground">
        Login, paywall, bot-protected, and JavaScript-only pages may not be accessible.
      </p>
      {sourceSuggestions.length > 0 && (
        <div className="space-y-2 border-t pt-4">
          <p className="text-xs font-medium text-muted-foreground">Suggested for your industry</p>
          <div className="flex flex-wrap gap-2">
            {sourceSuggestions
              .filter((suggestion) => !sources.some((s) => s.feedUrl === suggestion.feedUrl))
              .map((suggestion) => (
                <Button
                  key={suggestion.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={addSuggestedSourceMutation.isPending || addSourceMutation.isPending}
                  title={suggestion.feedUrl}
                  onClick={() => addSuggestedSourceMutation.mutate(suggestion)}
                >
                  <Plus className="mr-1.5 h-3 w-3" />{suggestion.name}
                </Button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
