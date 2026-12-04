import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useQuickSetup } from "@/hooks/use-quick-setup";
import { useInboxRefreshJob } from "@/hooks/use-inbox-refresh-job";
import type { OnboardingData } from "@/lib/onboarding-choices";
import type { SearchEditionId } from "@shared/search-editions";

const MIN_FOCUS = 10;
const listed = (names: string[]) => names.length ? names.join(", ") : "none strong enough";

interface RebuildFromFocusProps {
  /** The focus as typed (saved with the rebuilt setup). */
  focus: string;
  industry?: string;
  searchEdition: SearchEditionId;
  /** The profile now holds the rebuilt setup: reload the form from it. */
  onRebuilt: () => void;
}

/**
 * Rebuild topics, sources, people and companies from the person's own focus, with the same
 * research quick setup uses. User testing (1 Dec 2026): an ad-tech veteran's feed was driven by
 * generic topics ("Personal Branding", "LinkedIn Networking") picked long before; nothing in the
 * app could re-derive them from the focus they had written.
 */
export function RebuildFromFocus({ focus, industry, searchEdition, onRebuilt }: Readonly<RebuildFromFocusProps>) {
  const queryClient = useQueryClient();
  const { startRefresh } = useInboxRefreshJob();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const { state, start, reset } = useQuickSetup({
    industry, searchEdition,
    onSaved: (_setup: OnboardingData) => {
      void queryClient.invalidateQueries({ queryKey: ["/api/profile"] }).then(onRebuilt);
      void queryClient.invalidateQueries({ queryKey: ["/api/me"] });
      void startRefresh();
    },
  });
  const tooShort = focus.trim().length < MIN_FOCUS;
  const close = (next: boolean) => {
    if (!next && state.status === "running") return; // finish or stop first; closing mid-save would hide the outcome
    setOpen(next);
    if (!next) { reset(); setAnswer(""); }
  };
  const running = state.status === "running";
  const saved = state.saved?.setup;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={tooShort} data-testid="button-rebuild-from-focus"
          title={tooShort ? "Describe your focus in at least 10 characters first" : undefined}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />Rebuild my topics from this
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Rebuild your setup from your focus</DialogTitle>
          <DialogDescription>
            Pundit reads your focus, searches this week's news, and picks topics, sources, people and companies that fit it.
            They replace your current ones. Your drafts, saved stories and voice samples don't change.
          </DialogDescription>
        </DialogHeader>

        <blockquote className="rounded-md border-l-4 bg-muted/50 px-3 py-2 text-sm">{focus.trim()}</blockquote>

        {running && <div role="status" aria-live="polite" className="space-y-1 text-sm text-muted-foreground" data-testid="rebuild-progress">
          {(state.feed.length ? state.feed : ["Reading what you do…"]).map((line, index) => <p key={`${index}-${line}`}>{line}</p>)}
        </div>}

        {state.status === "question" && state.question && <div className="space-y-2" data-testid="rebuild-question">
          <p className="text-sm font-medium">{state.question.text}</p>
          <div className="flex flex-wrap gap-2">
            {state.question.options.map(option => <Button key={option} type="button" size="sm" variant="secondary"
              onClick={() => void start(focus, { clarification: { question: state.question!.text, answer: option } })}>{option}</Button>)}
          </div>
          <form className="flex gap-2" onSubmit={event => { event.preventDefault(); if (answer.trim()) void start(focus, { clarification: { question: state.question!.text, answer: answer.trim() } }); }}>
            <input className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm" value={answer} onChange={event => setAnswer(event.target.value)}
              placeholder="Or type your answer…" aria-label="Your answer" maxLength={200} />
            <Button type="submit" size="sm" disabled={!answer.trim()}>Answer</Button>
          </form>
          <button type="button" className="text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => void start(focus, { skipQuestion: true })}>Skip the question</button>
        </div>}

        {saved && <div className="space-y-1 text-sm" data-testid="rebuild-result">
          <p className="font-medium">Done. Discover is refreshing with your new setup.</p>
          <p><span className="text-muted-foreground">Topics:</span> {listed(saved.keywords.map(keyword => keyword.keyword))}</p>
          <p><span className="text-muted-foreground">Sources:</span> {listed(saved.publications)}</p>
          <p><span className="text-muted-foreground">People and companies:</span> {listed([...saved.influencers, ...saved.companies])}</p>
          {state.saved?.degraded && <p className="text-muted-foreground">Some picks came from your own words because the news search or AI couldn't help with every part.</p>}
        </div>}

        {state.status === "failed" && <p role="alert" className="text-sm text-destructive">{state.failure} Nothing was changed.</p>}

        <DialogFooter>
          {state.status === "idle" && <>
            <Button type="button" variant="ghost" onClick={() => close(false)}>Cancel</Button>
            <Button type="button" onClick={() => void start(focus)} data-testid="button-confirm-rebuild">Rebuild</Button>
          </>}
          {running && <Button type="button" variant="ghost" onClick={() => reset()}>Stop</Button>}
          {state.status === "failed" && <>
            <Button type="button" variant="ghost" onClick={() => close(false)}>Close</Button>
            <Button type="button" onClick={() => void start(focus)}>Try again</Button>
          </>}
          {state.status === "saved" && <Button type="button" onClick={() => close(false)}>Close</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
