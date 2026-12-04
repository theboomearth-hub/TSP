import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, ExternalLink, Pencil, Star, ThumbsDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useInboxShell } from "@/components/inbox/inbox-shell";
import { CheckinCard } from "@/components/inbox/ideas/checkin-card";
import { useIdeaActions } from "@/components/inbox/ideas/use-idea-actions";
import { useIsSignedIn } from "@/lib/dev-auth";
import { ignoreInboxShortcut } from "@/lib/inbox-shortcuts";
import { ideasQuery, strategyQuery, useMoments } from "@/lib/strategy-queries";
import { cn } from "@/lib/utils";
import { FADE_IN, PANE_HEADER, PRESS, ROW_BASE, ROW_CHIP, SELECTED_ROW } from "@/components/inbox/shell-styles";
import { PILL_ACTION, WorkspaceEmptyState } from "@/components/inbox/empty-state";
import { IDEA_KIND_LABELS, mergeMomentIdeas, momentIdeas, shortDate, type RankedIdea } from "@shared/topic-ideas";

export const ideasHref = (view: "ideas" | "plan" | "strategy") => view === "ideas" ? "/dashboard?folder=ideas" : `/dashboard?folder=ideas&view=${view}`;
const matches = (idea: RankedIdea, needle: string) => !needle || [idea.title, idea.angle, idea.pillar ?? "", idea.why].some(text => text.toLocaleLowerCase().includes(needle));

/** One quiet meta line: the pillar as the only chip, the kind as text when it adds something, then Saved or Drafted. */
export function IdeaMeta({ idea }: Readonly<{ idea: RankedIdea }>) {
  const kind = idea.kind === "pillar" && idea.pillar ? null : IDEA_KIND_LABELS[idea.kind];
  return <>
    {idea.pillar && <span className={ROW_CHIP}>{idea.pillar}</span>}
    {kind && <span>{kind}</span>}
    {idea.state === "saved" && <span className="inline-flex items-center gap-0.5 font-medium text-warning"><Star className="h-3 w-3 fill-current" aria-hidden="true" />Saved</span>}
    {idea.state === "used" && <span className="font-medium">Drafted</span>}
  </>;
}

/** Ideas list + reading pane, like the post folders. j/k move, o opens, u goes back, r drafts, s saves, e hides. */
export function IdeasList() {
  const signedIn = Boolean(useIsSignedIn());
  const { query } = useInboxShell();
  const actions = useIdeaActions();
  const moments = useMoments(signedIn);
  const ideas = useQuery(ideasQuery(moments.extra, signedIn && moments.ready));
  const strategy = useQuery(strategyQuery(signedIn));
  const plan = strategy.data?.strategy ?? strategy.data?.suggested;
  const needle = query.trim().toLocaleLowerCase();
  const list = useMemo(() => {
    if (!ideas.data) return [];
    const merged = plan ? mergeMomentIdeas(ideas.data, momentIdeas(moments.moments, plan, moments.today)) : ideas.data.ideas;
    return merged.filter(idea => matches(idea, needle));
  }, [ideas.data, moments.moments, moments.today, plan, needle]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  // A clicked idea fades in (120ms); j/k shows it at once.
  const [paneFade, setPaneFade] = useState(true);
  const lastIndex = useRef(0);
  const index = list.findIndex(idea => idea.id === selectedId);
  if (index >= 0) lastIndex.current = index;
  const selected = index >= 0 ? list[index] : null;
  useEffect(() => {
    if (!selected && list.length) setSelectedId(list[Math.min(lastIndex.current, list.length - 1)].id);
  }, [selected, list]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (ignoreInboxShortcut(event) || !["j", "k", "o", "u", "r", "s", "e"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "u") { setReadingOpen(false); return; }
      if (!selected) return;
      if (event.key === "o") { setReadingOpen(true); return; }
      if (event.key === "r") { actions.draft(selected); return; }
      if (event.key === "s") { void actions.toggleSave(selected); return; }
      if (event.key === "e") { void actions.dismiss(selected, index); return; }
      const next = list[Math.max(0, Math.min(list.length - 1, index + (event.key === "j" ? 1 : -1)))];
      if (!next) return;
      setPaneFade(false);
      setSelectedId(next.id);
      setReadingOpen(true);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="row-idea-${CSS.escape(next.id)}"]`)?.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list, index, selected, actions]);

  const hasStrategy = ideas.data?.hasStrategy ?? strategy.data?.saved ?? true;
  return (
    <div className="flex h-full min-h-0">
      <section aria-label="Ideas list" data-inbox-list className={cn("min-h-0 min-w-0 flex-col border-r lg:flex lg:w-[min(46%,36rem)] lg:shrink-0", readingOpen ? "hidden" : "flex w-full")}>
        <div className="min-h-0 flex-1 overflow-y-auto pb-24 lg:pb-0">
          <CheckinCard />
          {ideas.isPending ? <div className="space-y-px" aria-label="Loading ideas">{[0, 1, 2].map(key => <div key={key} className="space-y-2 border-b p-4"><Skeleton className="h-3 w-1/4" /><Skeleton className="h-4 w-4/5" /></div>)}</div>
            : ideas.isError ? <div role="alert" className="p-6 text-sm"><p className="font-medium">Ideas could not be loaded.</p><Button variant="outline" className="mt-3" onClick={() => void ideas.refetch()}>Try again</Button></div>
            : list.length ? <ul aria-label="Topic ideas">{list.map(idea => {
                const isSelected = idea.id === selected?.id;
                return <li key={idea.id} className={cn(ROW_BASE, "border-b border-border/70", isSelected && SELECTED_ROW)}>
                  <button type="button" onClick={() => { setPaneFade(true); setSelectedId(idea.id); setReadingOpen(true); }} aria-current={isSelected ? "true" : undefined}
                    className="block w-full px-4 py-2.5 text-left transition-colors duration-fast ease-out hover:bg-muted/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" data-testid={`row-idea-${idea.id}`}>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"><IdeaMeta idea={idea} /></span>
                    <span className={cn("mt-1 block truncate text-sm", idea.state === "used" ? "text-muted-foreground" : "font-semibold")}>{idea.title}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">{idea.angle}</span>
                  </button>
                </li>;
              })}</ul>
            : <WorkspaceEmptyState vignette={needle ? "search" : "ideas"} heading="h3" testId="ideas-empty"
                title={needle ? "No matching ideas" : hasStrategy ? "No ideas right now" : "Set up your strategy"}
                body={needle ? "Try another search." : hasStrategy ? "Add pillars to your strategy, or answer this week's check-in." : "Tell us who you write for and the topics you know."}
                action={needle ? undefined : <Button asChild variant={hasStrategy ? "outline" : "default"} className={cn(PILL_ACTION, hasStrategy && "border-border")}><Link href={ideasHref("strategy")}>Open Strategy</Link></Button>} />}
          {/* After the ideas, not above them: the list comes first. */}
          {ideas.isSuccess && !hasStrategy && list.length > 0 && <p className="px-4 py-3 text-xs text-muted-foreground" data-testid="banner-suggested-strategy">
            These ideas use suggestions from your profile. <Link href={ideasHref("strategy")} className="font-medium text-foreground underline underline-offset-2 hover:text-primary">Review your strategy</Link> to make them yours.
          </p>}
        </div>
      </section>
      <section aria-label="Reading pane" className={cn("min-h-0 min-w-0 flex-1 flex-col lg:flex", readingOpen ? "flex" : "hidden")}>
        {selected ? <IdeaPane key={selected.id} idea={selected} index={index} fade={paneFade} onBack={() => setReadingOpen(false)} />
          : list.length ? <WorkspaceEmptyState vignette="ideas" title="Pick an idea" body="Open one to see why it fits you and draft it." className="m-auto" /> : null}
      </section>
    </div>
  );
}

function IdeaPane({ idea, index, fade, onBack }: Readonly<{ idea: RankedIdea; index: number; fade: boolean; onBack: () => void }>) {
  const actions = useIdeaActions();
  return <>
    <div className={PANE_HEADER} aria-label="Idea actions">
      <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Back to list" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" aria-label={idea.state === "saved" ? "Remove from saved" : "Save idea"} title={idea.state === "saved" ? "Remove from saved" : "Save idea"} aria-pressed={idea.state === "saved"}
        onClick={() => void actions.toggleSave(idea)}><Star className={cn("h-4 w-4", idea.state === "saved" && "fill-current text-warning")} aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" aria-label="Not for me" title="Not for me" onClick={() => void actions.dismiss(idea, index)}><ThumbsDown className="h-4 w-4" aria-hidden="true" /></Button>
    </div>
    <article className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7", fade && FADE_IN)} aria-labelledby="idea-title">
      <h2 id="idea-title" className="break-words font-heading text-xl font-semibold leading-snug tracking-tight" data-testid="text-idea-title">{idea.title}</h2>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><IdeaMeta idea={idea} /></p>
      <p className="mt-3 break-words text-sm leading-relaxed" data-testid="text-idea-angle">{idea.angle}</p>
      <section className="mt-5 rounded-card border border-border/70 bg-muted/40 px-4 py-3" aria-label="Why this idea">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Why this idea</h3>
        <p className="mt-1 break-words text-sm" data-testid="text-idea-why">{idea.why}</p>
      </section>
      {idea.momentDate && <p className="mt-3 flex items-center gap-1.5 text-sm"><CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />On {shortDate(idea.momentDate)}</p>}
      {idea.sourceStory && <a href={idea.sourceStory.url} target="_blank" rel="noopener noreferrer" className="mt-3 flex items-start gap-2 rounded-card border border-border/70 p-3 text-sm hover:bg-muted/50" data-testid="link-idea-story">
        <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0"><span className="block break-words font-medium">{idea.sourceStory.headline}</span><span className="text-xs text-muted-foreground">{idea.sourceStory.source}</span></span>
      </a>}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button className={PILL_ACTION} onClick={() => actions.draft(idea)} data-testid="button-draft-idea"><Pencil className="mr-1 h-4 w-4" aria-hidden="true" />Draft this</Button>
        <Button variant="outline" className="rounded-full border-border" onClick={() => void actions.toggleSave(idea)} aria-pressed={idea.state === "saved"} data-testid="button-save-idea">
          <Star className={cn("mr-2 h-4 w-4", idea.state === "saved" && "fill-current text-warning")} aria-hidden="true" />{idea.state === "saved" ? "Saved" : "Save"}
        </Button>
        <Button variant="ghost" className="rounded-full" onClick={() => void actions.dismiss(idea, index)} data-testid="button-dismiss-idea"><ThumbsDown className="mr-2 h-4 w-4" aria-hidden="true" />Not for me</Button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Draft this opens the composer. Nothing is posted until you press Post.</p>
    </article>
  </>;
}
