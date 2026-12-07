import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowRight, Hash, Inbox, MessageSquareText, Newspaper, PenLine, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { OnboardingData } from "@/lib/onboarding-choices";
import { browserSearchEdition } from "@/lib/onboarding-suggestions";
import { peekPendingFocus, takePendingFocus } from "@/lib/pending-focus";
import { track } from "@/lib/analytics-consent";
import { useQuickSetup, type QuickSetupState } from "@/hooks/use-quick-setup";
import { useAppTourSignal } from "@/components/app-tour";
import { OnboardingHeader } from "@/components/onboarding/onboarding-header";
import { SetupSteps, type SetupStep } from "@/components/onboarding/setup-steps";
import { CARD, ENTER, H1, LEAD, PILL, PILL_SM, QUIET_LINK, SMALL } from "@/components/calm-ui";
import { SWAP_IN } from "@/components/motion/tokens";

/** After the save: Pundit's first look through the new sources (the workspace's first refresh). */
export interface FirstStories {
  status: "searching" | "found" | "none" | "failed";
  /** Articles checked and new stories created so far, as the refresh reports them. */
  checked: number;
  found: number;
}

interface QuickSetupProps {
  firstName?: string;
  userIndustry?: string;
  userCountry?: string;
  /**
   * Setup isn't done and the account has loaded: a sentence the visitor typed on the home page
   * (see pending-focus) starts setup by itself instead of asking "What do you do?" again.
   */
  resume: boolean;
  /** Pundit saved the setup; `degraded` when part of it came straight from the user's words. */
  onSaved: (setup: OnboardingData, degraded: boolean) => void;
  /** Once saved, how the first stories are coming along; the workspace opens when they're in. */
  firstStories: FirstStories | null;
  /** Open the workspace now instead of waiting for the first stories. */
  onOpenWorkspace: () => void;
  /** Pick every source, topic and person yourself instead. */
  onManual: () => void;
  /**
   * Pundit finds stories (article sourcing). Off: setup picks only the keywords the person writes about,
   * searches no news, and opens Compose; there are no sources to choose.
   */
  sourcing?: boolean;
}

const MIN_FOCUS = 10;
const MAX_FOCUS = 500;
const EXAMPLES = [
  { label: "Founder, B2B SaaS", text: "I'm the founder of a B2B SaaS startup, writing for CTOs and engineering leaders." },
  { label: "Fintech marketing", text: "I lead marketing at a fintech company in India, reaching CFOs and founders." },
  { label: "Healthcare consultant", text: "I advise hospitals on digital transformation and healthcare technology." },
  { label: "Climate investor", text: "I invest in early-stage climate tech startups in Europe." },
];
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const listed = (names: string[], max = 3) => names.length > max ? `${names.slice(0, max).join(", ")} +${names.length - max}` : names.join(", ");

function readStep(state: QuickSetupState): SetupStep {
  const { understanding } = state;
  return { key: "read", label: "Understanding what you do", icon: MessageSquareText, ...(understanding
    ? { state: "done", detail: [understanding.role, understanding.industry, understanding.region, understanding.audience ? `for ${understanding.audience}` : ""].filter(Boolean).join(" · ") }
    : state.understandingSkipped ? { state: "done", detail: "Working from your own words" }
      : state.status === "failed" ? { state: "error", detail: "Stopped" } : { state: "running", detail: "Reading your sentence…" }) };
}

/** Setup without article sourcing: understand the person, pick their keywords, then write. Each step follows a real event. */
function writingSteps(state: QuickSetupState): SetupStep[] {
  const saved = state.status === "saved";
  const keywords = state.saved?.setup.keywords.map(entry => entry.keyword) ?? [];
  const read = readStep(state);
  const keywordsStep: SetupStep = { key: "keywords", label: "Choosing your keywords", icon: Hash, ...(saved
    ? { state: "done", detail: keywords.length ? listed(keywords) : "Add your own anytime" }
    : state.status === "failed" ? { state: "error", detail: "Your setup wasn't saved" }
      : read.state === "done" && state.status === "running" ? { state: "running", detail: "Picking them from what you wrote…" }
        : { state: "waiting", detail: "Next" }) };
  const ready: SetupStep = { key: "ready", label: "Ready to write", icon: PenLine, ...(saved ? { state: "done", detail: "Opening Compose…" } : { state: "waiting", detail: "Last" }) };
  return [read, keywordsStep, ready];
}

/** The four things setup really does, each ticked by its own event from the server or the refresh. */
function setupSteps(state: QuickSetupState, stories: FirstStories | null): SetupStep[] {
  const failed = state.status === "failed";
  const asking = state.status === "question";
  const { steps } = state;
  const researching = !asking && state.phase === "researching";
  const settled = (step: keyof typeof steps) => steps[step].status === "done" || steps[step].status === "error";
  const picks = (step: keyof typeof steps) => steps[step].result?.picks ?? [];

  const read = readStep(state);

  const sources: SetupStep = { key: "sources", label: "Picking sources", icon: Newspaper, ...(!researching ? { state: "waiting", detail: "Next" }
    : steps.publications.status === "error" ? { state: "error", detail: "None this time. You can add your own later." }
      : steps.publications.status === "done" ? { state: "done", detail: picks("publications").length ? `${count(picks("publications").length, "source", "sources")}: ${listed(picks("publications"))}` : "Nothing strong enough yet" }
        : failed ? { state: "error", detail: "Stopped" } : { state: "running", detail: "Looking through today's news…" }) };

  const topicPicks = picks("topics");
  const peoplePicks = picks("people");
  const topicsDone = settled("topics") && settled("people");
  const topicsDetail = [topicPicks.length ? listed(topicPicks) : "", peoplePicks.length ? count(peoplePicks.length, "person or company", "people and companies") : ""].filter(Boolean).join(" · ");
  const topics: SetupStep = { key: "topics", label: "Choosing topics and people", icon: Hash, ...(!researching ? { state: "waiting", detail: "Next" }
    : topicsDone ? (steps.topics.status === "error" && steps.people.status === "error"
      ? { state: "error", detail: "None this time. You can add your own later." }
      : { state: "done", detail: topicsDetail || "Nothing strong enough yet" })
      : failed ? { state: "error", detail: "Stopped" } : { state: "running", detail: "Finding what your field is talking about…" }) };

  const researched = researching && settled("publications") && topicsDone;
  let storiesStep: Pick<SetupStep, "state" | "detail">;
  if (!researched) storiesStep = { state: "waiting", detail: "Last" };
  else if (failed) storiesStep = { state: "error", detail: "Your setup wasn't saved" };
  else if (state.status !== "saved" || !stories) storiesStep = { state: "running", detail: "Saving your setup…" };
  else if (stories.status === "found") storiesStep = { state: "done", detail: `${count(stories.found, "new story", "new stories")} ready` };
  else if (stories.status === "none") storiesStep = { state: "done", detail: "More arrive as the news comes in" };
  else if (stories.status === "failed") storiesStep = { state: "error", detail: "Your workspace keeps looking" };
  else storiesStep = { state: "running", detail: stories.checked ? `Checked ${count(stories.checked, "article", "articles")} so far` : "Checking your sources…" };
  const first: SetupStep = { key: "stories", label: "Finding your first stories", icon: Inbox, ...storiesStep };

  return [read, sources, topics, first];
}

/** One-click onboarding: one question (or the home page's sentence), then Pundit builds and saves the setup. */
export function QuickSetup({ firstName, userIndustry, userCountry, resume, onSaved, firstStories, onOpenWorkspace, onManual, sourcing = true }: Readonly<QuickSetupProps>) {
  // Shown from the first frame, so a visitor arriving with a sentence never sees the question flash.
  const [focus, setFocus] = useState(() => resume ? peekPendingFocus() ?? "" : "");
  const [draft, setDraft] = useState(focus);
  const [typedAnswer, setTypedAnswer] = useState("");
  // Started from the home page: it already asked, so Pundit doesn't ask a follow-up question.
  const [fromHome, setFromHome] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const searchEdition = useMemo(() => browserSearchEdition(userCountry), [userCountry]);
  const { state, start, reset } = useQuickSetup({ industry: userIndustry, searchEdition, onSaved });

  useAppTourSignal("focus-submitted", Boolean(focus));
  useAppTourSignal("setup-started", state.status !== "idle");

  const asked = useRef(false);
  useEffect(() => {
    if (state.status !== "question" || asked.current) return;
    asked.current = true;
    track("onboarding_question_shown");
  }, [state.status]);

  // The home page's sentence starts setup once per visit. Deferred a tick so React's development
  // double-mount doesn't send (and abort) a first request; taken as it starts, so it runs once.
  // Never again after that, even if `resume` flips back while setup runs or saves.
  const pickedUp = useRef(false);
  useEffect(() => {
    if (!resume || pickedUp.current) return;
    const timer = setTimeout(() => {
      pickedUp.current = true;
      const pending = takePendingFocus();
      // Gone (another tab started setup from it): ask, with the sentence ready to send.
      if (!pending) { setFocus(""); return; }
      setFocus(pending);
      setDraft(pending);
      setFromHome(true);
      track("onboarding_started", { flow: "quick", source: "home" });
      void start(pending, { skipQuestion: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [resume, start]);

  const trimmed = draft.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < MIN_FOCUS;
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (trimmed.length < MIN_FOCUS) { input.current?.focus(); return; }
    const next = trimmed.slice(0, MAX_FOCUS);
    pickedUp.current = true;
    setFocus(next);
    setFromHome(false);
    track("onboarding_started", { flow: "quick" });
    void start(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
  };
  const fillExample = (text: string) => {
    setDraft(text);
    requestAnimationFrame(() => { const element = input.current; if (element) { element.focus(); element.setSelectionRange(text.length, text.length); } });
  };
  /** Stop and edit the sentence: back to the question with it filled in. */
  const edit = () => { reset(); setFocus(""); setDraft(focus); requestAnimationFrame(() => input.current?.focus()); };
  const answer = (reply: string) => {
    if (!state.question || !reply.trim()) return;
    setTypedAnswer("");
    void start(focus, { clarification: { question: state.question.text, answer: reply.trim().slice(0, 200) } });
  };
  const retry = () => void start(focus, fromHome ? { skipQuestion: true } : {});

  let body;
  if (state.status === "idle" && !focus) {
    body = (
      <section aria-labelledby="quick-setup-title" className={cn(CARD, "p-6 sm:p-10", ENTER)}>
        <p className="text-[0.9375rem] text-muted-foreground">Hi{firstName ? ` ${firstName}` : ""}, I'm Pundit. {sourcing ? "I'll set up your news feed." : "I'll set up your writing."}</p>
        <h1 id="quick-setup-title" className={cn(H1, "mt-2")}>What do you do?</h1>
        <p className={cn(LEAD, "mt-3")}>And who do you want to reach? One sentence is enough.</p>
        <form onSubmit={submit} data-app-tour="setup-ask" className="mt-8">
          <Textarea ref={input} aria-label="Message Pundit" aria-describedby="quick-setup-hint" value={draft} maxLength={MAX_FOCUS} rows={3} autoFocus
            placeholder="e.g. I lead growth at a B2B fintech in India, writing for CFOs and founders."
            onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown} className="resize-none px-4 py-3 text-base md:text-base" />
          <p id="quick-setup-hint" className={cn("mt-2", SMALL, tooShort && "text-foreground")}>
            {tooShort ? `Add a little more. A full sentence helps Pundit ${sourcing ? "find the right news" : "pick your keywords"}.` : "Include your role, your field and who you write for."}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-1.5" role="group" aria-labelledby="quick-setup-examples">
            <span id="quick-setup-examples" className={cn("mr-1", SMALL)}>Or start from an example:</span>
            {EXAMPLES.map(example => (
              // A 44px target around a small, quiet pill.
              <button key={example.label} type="button" onClick={() => fillExample(example.text)} className="group inline-flex min-h-11 items-center focus-visible:outline-none">
                <span className="rounded-full border bg-background px-3 py-1 text-sm text-muted-foreground transition-colors duration-fast ease-out group-hover:border-primary/40 group-hover:text-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2">{example.label}</span>
              </button>
            ))}
          </div>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Button type="submit" size="lg" className={PILL} data-app-tour="setup-build" disabled={trimmed.length < MIN_FOCUS}>
              Set me up <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            {sourcing && <button type="button" onClick={onManual} className={QUIET_LINK}>I'd rather choose each source myself</button>}
          </div>
        </form>
      </section>
    );
  } else {
    const saved = state.status === "saved";
    const waitingForStories = saved && firstStories?.status === "searching";
    const latest = state.status === "running" ? state.feed.at(-1) : undefined;
    body = (
      <section aria-label="Pundit is setting you up" className={cn(CARD, "p-6 sm:p-10")}>
        <h1 className={H1}>{sourcing ? "Setting up your feed" : "Setting up your writing"}</h1>
        {state.status !== "failed" && <p className={cn(LEAD, "mt-3")}>{sourcing ? "Your workspace opens when your first stories are in." : "Compose opens as soon as your keywords are picked."}</p>}
        <div className="mt-6 flex items-start gap-3 rounded-card bg-primary/5 px-4 py-3">
          <p className="min-w-0 flex-1 text-[0.9375rem] leading-relaxed [overflow-wrap:anywhere]">
            <span className="text-muted-foreground">Setting up from what you wrote: </span>“{focus}”
          </p>
          {!saved && <button type="button" onClick={edit} className={cn(QUIET_LINK, "-my-2 shrink-0 decoration-current")}>Change</button>}
        </div>
        {state.status === "question" && state.question && (
          <section aria-label="Pundit's question" className="mt-6 space-y-3">
            <p className="text-base font-semibold">{state.question.text}</p>
            <div className="flex flex-wrap gap-2">
              {state.question.options.map(option => <Button key={option} type="button" variant="outline" className={PILL_SM} onClick={() => answer(option)}>{option}</Button>)}
            </div>
            <form className="flex gap-2" onSubmit={event => { event.preventDefault(); answer(typedAnswer); }}>
              <Input aria-label="Or type your answer" value={typedAnswer} maxLength={200} placeholder="Or type your answer…" onChange={event => setTypedAnswer(event.target.value)} />
              <Button type="submit" variant="outline" className={PILL_SM} disabled={!typedAnswer.trim()}>Answer</Button>
            </form>
            <button type="button" onClick={() => void start(focus, { skipQuestion: true })} className={QUIET_LINK}>Skip, just set me up</button>
          </section>
        )}
        {state.status === "failed" && (
          <div role="alert" className="mt-6 space-y-4 rounded-card bg-destructive-subtle p-5">
            <p className="text-[0.9375rem]">{state.failure} {sourcing ? "Try again, change what you wrote, or choose your sources yourself." : "Try again, or change what you wrote."}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" className={PILL_SM} onClick={retry}>Try again</Button>
              {sourcing && <Button type="button" variant="outline" className={cn(PILL_SM, "bg-card")} onClick={onManual}>Set up manually</Button>}
            </div>
          </div>
        )}
        <div data-app-tour="setup-build" className="mt-8">
          <SetupSteps steps={sourcing ? setupSteps(state, firstStories) : writingSteps(state)} />
        </div>
        {/* What Pundit is doing right now: the only thing that moves while it works, and only when it changes. */}
        <p role="status" className={cn("mt-4 text-[0.9375rem] text-muted-foreground", state.status === "running" && "min-h-6")}>
          {latest && <span key={latest} className={cn("inline-block", SWAP_IN)}>{latest}</span>}
        </p>
        {state.feed.length > 0 && (
          <details className={cn("mt-2", SMALL)}>
            <summary className="inline-flex min-h-11 cursor-pointer items-center">Show what I did</summary>
            <ol className="mt-1 max-h-40 list-decimal space-y-0.5 overflow-y-auto pl-5">{state.feed.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ol>
          </details>
        )}
        {waitingForStories && (
          <button type="button" onClick={onOpenWorkspace} className={cn(QUIET_LINK, "mt-2 decoration-current")}>Open my workspace now</button>
        )}
      </section>
    );
  }

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-muted/30">
      <OnboardingHeader />
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6 sm:py-14">
        <div className="mx-auto w-full max-w-2xl">
          {body}
          <p className={cn("mt-6 flex items-center justify-center gap-2 text-center", SMALL)}>
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            Nothing is posted without your approval, and you can change everything later.
          </p>
        </div>
      </main>
    </div>
  );
}
