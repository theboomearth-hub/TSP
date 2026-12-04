import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useLocation, useSearch } from "wouter";
import { ArrowRight, Minimize2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { peekPendingFocus } from "@/lib/pending-focus";

export interface AppTourStep {
  readonly title: string;
  readonly description: string;
  readonly path: string;
  readonly targets: readonly string[];
}

/** "classic" walks Discover → Create → Content; "inbox" walks the Gmail-style LinkedIn Inbox and composer. */
export type AppTourVariant = "classic" | "inbox";

export const APP_TOUR_STEPS = [
  {
    title: "Start by talking to Pundit",
    description: "Tell Pundit what you do and who you want to reach, then send it. You can keep using the app while this guide is open, or select Next to keep exploring.",
    path: "/onboarding",
    // The whole one-click form, so the guide opens below its examples and Set me up, not over them.
    // The step-by-step workspace has no such form and falls back to its message box.
    targets: ['[data-app-tour="setup-ask"]', '[aria-label="Message Pundit"]'],
  },
  {
    title: "Check what Pundit understood",
    description: "Pundit replies with what it understood and builds your setup from today's news. Answer its question if it asks one. If you chose to pick everything yourself, choose Build my setup or Set up manually. Errors stay visible; the tour waits for Pundit to start.",
    path: "/onboarding",
    targets: ['[data-app-tour="setup-build"]', '[aria-label="Message Pundit"]'],
  },
  {
    title: "Review your curated setup",
    description: "Pundit saves the sources, topics, people and companies it found, then opens your workspace, where your first stories arrive. You can change your setup later in Settings. If you're picking them yourself, choose at least one topic, company or person, then press Start my workspace. This step only completes after the server confirms your setup was saved.",
    path: "/onboarding",
    // Quick setup shows its progress (setup-build) and then goes straight to the workspace; the step-by-step
    // flow ends on Start my workspace (a Your setup tab on small screens).
    targets: ['[data-testid="button-complete-onboarding"]', '[data-app-tour="setup-tab"]', '[data-app-tour="setup-build"]'],
  },
  {
    title: "Connect an account (optional)",
    description: "Connect a supported account and finish its authorization to enable direct publishing and scheduling. The guide waits for a confirmed connection, or you can continue without one and use manual publishing. Focus and voice remain editable in Settings → Content.",
    path: "/dashboard/settings?tab=integrations",
    targets: ['[data-testid="button-connect-linkedin"]', '[data-testid^="button-connect-"]', '[data-testid="tab-integrations"]'],
  },
  {
    title: "Find a story in Discover",
    description: "Refresh the feed if needed, open a story and choose Write a post. The guide advances when Create opens. If there is no suitable story, use your own idea instead.",
    path: "/dashboard/discover",
    targets: ['[data-testid^="button-generate-"]', '[data-testid="button-refresh-inbox"]'],
  },
  {
    title: "Write your document",
    description: "Add a title and write at least 20 characters, or ask Pundit to draft from your attached story. Review any generated suggestion before using it. The guide waits until your document is ready to adapt.",
    path: "/dashboard/create",
    targets: ['[aria-label="Message Pundit"]', '[aria-label="Document title"]'],
  },
  {
    title: "Adapt your reviewed document",
    description: "Review the document, then choose Adapt for platforms. This opens the platform chooser; it does not generate or publish automatically.",
    path: "/dashboard/create",
    targets: ['[aria-label="Adapt for platforms"]'],
  },
  {
    title: "Choose platforms and generate",
    description: "Select the platforms you want and press Create platform versions. Wait for a generated version. If generation fails, resolve the error or retry explicitly; the guide will not advance on a failed request.",
    path: "/dashboard/create",
    targets: ['[data-testid="button-generate-selected"]', '[aria-label="Adapt for platforms"]'],
  },
  {
    title: "Review and save a version",
    description: "Check the platform preview and edit it if needed, then press Save draft. The guide waits for a successful save, not just a click. Nothing is published by saving.",
    path: "/dashboard/create",
    targets: ['[data-app-tour="save-version"]', '[aria-label="Your platform posts"]'],
  },
  {
    title: "Open your saved draft",
    description: "Your platform draft was saved. Open this exact draft in Content to review its publishing options. Other drafts will not complete this walkthrough.",
    path: "/dashboard/content",
    targets: ['[data-app-tour="saved-content-link"]', '[aria-label="Post preview"]'],
  },
  {
    title: "Review before publishing",
    description: "Read the saved text and destination, then choose Schedule or Publishing options. Resolve any readiness blockers. You can edit the draft first; nothing is sent by opening these controls.",
    path: "/dashboard/content",
    targets: ['[data-app-tour="draft-publishing-actions"]', '[aria-label="Post preview"]'],
  },
  {
    title: "Confirm your publishing choice",
    description: "Review the exact text, destination and any required approval. For scheduling, choose a future date, time and timezone and confirm the review checkbox. Only press the app's final publish or schedule button when ready. Without a connection, Copy & Open is a manual handoff, not verified publication. The guide waits for the actual result.",
    path: "/dashboard/content",
    targets: ['[data-app-tour="publishing-confirmation"]', '[data-testid="button-publish-now"]', '[aria-label="Post preview"]'],
  },
  {
    title: "Review your result",
    description: "Check the result below. A schedule is a future plan, manual handoff is not verified publication, and a demo or uncertain delivery must never be called published. Content and Calendar retain your post and its status.",
    path: "/dashboard/content",
    targets: ['[data-app-tour="publishing-result"]', '[aria-label="Post preview"]', '[aria-label="Calendar controls"]'],
  },
] as const;

interface TourProgress {
  step: number;
  ready?: boolean;
  dismissed: boolean;
  completed: boolean;
  draftId?: string;
  outcome?: TourOutcome;
}

export type TourEvent = "focus-submitted" | "setup-started" | "setup-saved" | "connected" | "create-opened" |
  "document-ready" | "platforms-opened" | "versions-ready" | "draft-saved" | "draft-opened" |
  "publishing-opened" | "publishing-result";
export type TourOutcome = "scheduled" | "published" | "manual" | "simulated" | "attention";
interface AppTourContextValue {
  openTour: () => void;
  /**
   * Starts the tour at a step available in this phase; returns false otherwise. `step` is a classic
   * step index (as used by help content); other variants start at their equivalent step.
   */
  startTourAt: (step: number) => boolean;
  canStartAt: (step: number) => boolean;
  report: (event: TourEvent, draftId?: string, outcome?: TourOutcome) => void;
  /** Current step index within the active variant. */
  step: number;
  active: boolean;
  draftId?: string;
}

const AppTourContext = createContext<AppTourContextValue | null>(null);
/** Steps before this are onboarding (setup phase); every variant shares them and the connection step. */
const FIRST_WORKSPACE_STEP = 3;

type TourStepAction =
  | { kind: "report"; label: string; event: TourEvent }
  | { kind: "navigate"; label: string; href: string }
  | { kind: "open-draft"; label: string };

interface TourVariantConfig {
  storagePrefix: string;
  steps: readonly AppTourStep[];
  /** Event completing each step, index-aligned; the final step has none. */
  stepEvents: readonly TourEvent[];
  /** From this step on, reports must carry the draft the tour is bound to (the first draft reported binds it). */
  draftBindingFromStep: number;
  /** Once these steps are done their target disappears, so the spotlight moves to the next step's controls. */
  lookaheadSteps: readonly number[];
  /** From this step on, Calendar also counts as being on the step's page. */
  calendarFromStep?: number;
  /** Steps whose query string selects what to show, so advancing navigates when only the query differs. */
  queryRoutedSteps: readonly number[];
  /** Dialogs the guide renders inside, so it stays usable within their focus trap. */
  dialogContainer: string;
  path: (step: number, draftId?: string, outcome?: TourOutcome) => string;
  /** Extra button shown while a step is not done yet. */
  actions: Readonly<Partial<Record<number, TourStepAction>>>;
  outcomeMessages: Readonly<Record<TourOutcome, string>>;
  /** Maps a classic step index (help content "Show me") to this variant's equivalent step. */
  fromClassicStep: (step: number) => number | undefined;
  /** Adopts classic progress (written by onboarding) when this variant has none of its own yet. */
  handoff?: (classic: TourProgress) => TourProgress;
}

const CONTINUE_WITHOUT_CONNECTING: TourStepAction = { kind: "report", label: "Continue without connecting", event: "connected" };
const CLASSIC_DRAFT_STEP = 9;

const CLASSIC_TOUR: TourVariantConfig = {
  storagePrefix: "tsp-app-tour:v3:",
  steps: APP_TOUR_STEPS,
  stepEvents: [
    "focus-submitted", "setup-started", "setup-saved", "connected", "create-opened", "document-ready",
    "platforms-opened", "versions-ready", "draft-saved", "draft-opened", "publishing-opened", "publishing-result",
  ],
  draftBindingFromStep: CLASSIC_DRAFT_STEP,
  lookaheadSteps: [6, 10],
  calendarFromStep: 10,
  queryRoutedSteps: [],
  dialogContainer: '[role="dialog"]:not([data-testid="dialog-app-tour"])',
  path: (step, draftId) => step >= CLASSIC_DRAFT_STEP && draftId
    ? `${APP_TOUR_STEPS[step].path}?draft=${encodeURIComponent(draftId)}` : APP_TOUR_STEPS[step].path,
  actions: {
    3: CONTINUE_WITHOUT_CONNECTING,
    4: { kind: "navigate", label: "Use my own idea", href: "/dashboard/create" },
    9: { kind: "open-draft", label: "Open saved draft" },
  },
  outcomeMessages: {
    scheduled: "Schedule confirmed. This post is planned for future delivery, not published yet. Review it in Calendar or Content.",
    published: "Publication confirmed by the application's live delivery status. Review the publishing receipt in Content.",
    manual: "Text copied and platform opened. Finish publishing there yourself; the application has not verified publication.",
    simulated: "Demo only. No live publication was confirmed. Review the simulation status in Content.",
    attention: "Delivery needs attention or is unverified. Inspect the target status before retrying; do not send a duplicate.",
  },
  fromClassicStep: step => step,
};

export const INBOX_TOUR_STEPS: readonly AppTourStep[] = [
  ...APP_TOUR_STEPS.slice(0, FIRST_WORKSPACE_STEP + 1),
  {
    title: "Find a story in your Inbox",
    description: "Open a story and choose Draft my take, or press Compose and type any topic: Pundit finds related stories to write from. The guide advances when the composer opens.",
    path: "/dashboard",
    targets: ['[data-testid^="button-generate-"]', '[data-testid="button-refresh-inbox"]', '[data-testid="button-inbox-compose"]',
      '[data-testid="button-inbox-compose-mobile"]'],
  },
  {
    title: "Draft your take",
    description: "Write your post, or use Help me write and review the suggestion. Your draft saves automatically; nothing is posted by saving. The guide waits for a successful save.",
    path: "/dashboard",
    targets: ['[data-testid="compose-body"]', '[data-testid="button-help-me-write"]'],
  },
  {
    title: "Post in one click, or schedule",
    description: "Press Post when ready. Post holds your post for a short undo window before sending it to LinkedIn. To pick a time instead, open the arrow menu next to Post for schedule options. Without a LinkedIn connection the button says Connect LinkedIn. The guide waits for the actual result, or you can select Next to skip.",
    path: "/dashboard",
    targets: ['[data-testid="button-compose-post"]', '[aria-label="Schedule options"]'],
  },
  {
    title: "Find it in your folders",
    description: "Drafts keeps posts you have not sent. Under More in the folder list, Scheduled holds planned posts until they are sent, and Posted lists what you sent with its delivery status. A schedule is a future plan, and a demo or unverified delivery is never called published.",
    path: "/dashboard?folder=drafts",
    // Scheduled and Posted sit under More, which opens by itself on those folders; on Drafts the spotlight falls on Drafts.
    targets: ['[data-testid="nav-folder-posted"]', '[data-testid="nav-folder-scheduled"]', '[data-testid="nav-folder-drafts"]',
      '[data-testid="nav-more"]', '[aria-label="Open folders"]'],
  },
];

const INBOX_FINAL_STEP = INBOX_TOUR_STEPS.length - 1;
// Discover → Inbox story, Create/versions/save → Draft your take, Content publishing → Post, result → folders.
const CLASSIC_TO_INBOX_STEP: readonly number[] = [0, 1, 2, 3, 4, 5, 5, 5, 5, 6, 6, 6, 7];

function inboxFolder(outcome?: TourOutcome) {
  if (outcome === "scheduled") return "scheduled";
  return outcome === "published" || outcome === "simulated" || outcome === "attention" ? "posted" : "drafts";
}

const INBOX_TOUR: TourVariantConfig = {
  storagePrefix: "tsp-app-tour:inbox-v1:",
  steps: INBOX_TOUR_STEPS,
  stepEvents: ["focus-submitted", "setup-started", "setup-saved", "connected", "create-opened", "draft-saved", "publishing-result"],
  draftBindingFromStep: 6,
  lookaheadSteps: [4],
  queryRoutedSteps: [INBOX_FINAL_STEP],
  // The floating composer is a non-modal dialog; only render inside modal Radix dialogs.
  dialogContainer: '[role="dialog"][data-state="open"]:not([data-testid="dialog-app-tour"])',
  path: (step, _draftId, outcome) => step === INBOX_FINAL_STEP ? `/dashboard?folder=${inboxFolder(outcome)}` : INBOX_TOUR_STEPS[step].path,
  actions: { 3: CONTINUE_WITHOUT_CONNECTING },
  outcomeMessages: {
    scheduled: "Schedule confirmed. This post is planned for future delivery, not published yet. Find it in the Scheduled folder.",
    published: "Publication confirmed by the app's live delivery status. Find the post and its receipt in the Posted folder.",
    manual: "Text copied and LinkedIn opened. Finish posting there yourself; the app has not verified it, so the post stays in Drafts.",
    simulated: "Demo only. Nothing went live on LinkedIn. Check its simulation status in the Posted folder.",
    attention: "Delivery needs attention or is unverified. Check its status in the Posted folder before retrying; do not send a duplicate.",
  },
  fromClassicStep: step => CLASSIC_TO_INBOX_STEP[step],
  handoff: classic => classic.step <= FIRST_WORKSPACE_STEP
    ? { step: classic.step, ready: classic.ready === true, dismissed: classic.dismissed, completed: classic.completed }
    : { step: FIRST_WORKSPACE_STEP + 1, ready: false, dismissed: classic.dismissed, completed: classic.completed },
};

const TOUR_VARIANTS: Readonly<Record<AppTourVariant, TourVariantConfig>> = { classic: CLASSIC_TOUR, inbox: INBOX_TOUR };

interface TargetBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

function useTourTarget(open: boolean, targets: readonly string[]) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [bounds, setBounds] = useState<TargetBounds | null>(null);

  useEffect(() => {
    setTarget(null);
    setBounds(null);
    if (!open) return;
    let current: HTMLElement | null = null;
    let frame = 0;
    const resizeObserver = new ResizeObserver(() => scheduleMeasure());
    const measure = () => {
      frame = 0;
      const next = targets.flatMap(selector => Array.from(document.querySelectorAll<HTMLElement>(selector)))
        .find(element => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
        }) ?? null;
      if (next !== current) {
        resizeObserver.disconnect();
        current = next;
        setTarget(next);
        if (next) {
          next.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
          resizeObserver.observe(next);
        }
      }
      if (!next) {
        setBounds(null);
        return;
      }
      const rect = next.getBoundingClientRect();
      const left = Math.max(4, rect.left - 6);
      const top = Math.max(4, rect.top - 6);
      const width = Math.max(0, Math.min(innerWidth - 4, rect.right + 6) - left);
      const height = Math.max(0, Math.min(innerHeight - 4, rect.bottom + 6) - top);
      setBounds(previous => previous?.left === left && previous.top === top && previous.width === width && previous.height === height
        ? previous : { left, top, width, height });
    };
    const scheduleMeasure = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const observer = new MutationObserver(scheduleMeasure);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden", "data-state"] });
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, true);
    document.addEventListener("transitionend", scheduleMeasure, true);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      observer.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
      document.removeEventListener("transitionend", scheduleMeasure, true);
    };
  }, [open, targets]);

  const anchor = useMemo(() => ({
    current: target ?? {
      getBoundingClientRect: () => new DOMRect(window.innerWidth / 2, 80, 0, 0),
    },
  }), [target]);

  return { anchor, bounds, target };
}

function storageKey(config: TourVariantConfig, scope: string) {
  return `${config.storagePrefix}${scope}`;
}

function readProgress(config: TourVariantConfig, scope: string): TourProgress | null {
  try {
    const raw = window.localStorage.getItem(storageKey(config, scope));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") throw new Error("Invalid tour progress");
    const progress = value as Partial<TourProgress>;
    if (typeof progress.step !== "number" || !Number.isInteger(progress.step) || progress.step < 0 || progress.step >= config.steps.length) throw new Error("Invalid tour step");
    if (typeof progress.dismissed !== "boolean" || typeof progress.completed !== "boolean") throw new Error("Invalid tour status");
    if (progress.ready !== undefined && typeof progress.ready !== "boolean") throw new Error("Invalid tour readiness");
    const outcomes: readonly string[] = ["scheduled", "published", "manual", "simulated", "attention"];
    return { step: progress.step, ready: progress.ready === true, dismissed: progress.dismissed, completed: progress.completed,
      draftId: typeof progress.draftId === "string" ? progress.draftId : undefined,
      outcome: progress.outcome && outcomes.includes(progress.outcome) ? progress.outcome : undefined };
  } catch {
    console.warn("App tour progress could not be read. The tour will start from the beginning.");
    return null;
  }
}

function writeProgress(config: TourVariantConfig, scope: string, progress: TourProgress) {
  try {
    window.localStorage.setItem(storageKey(config, scope), JSON.stringify(progress));
  } catch {
    console.warn("App tour progress could not be saved. It may restart after reloading.");
  }
}

/**
 * Reads this variant's progress. A variant without progress of its own adopts the classic progress once
 * (onboarding always writes classic), so indices of different variants are never mixed.
 */
function loadProgress(config: TourVariantConfig, scope: string): TourProgress | null {
  const saved = readProgress(config, scope);
  if (saved || !config.handoff) return saved;
  const classic = readProgress(CLASSIC_TOUR, scope);
  if (!classic) return null;
  const adopted = config.handoff(classic);
  writeProgress(config, scope, adopted);
  return adopted;
}

/** Whether this browser has tour progress for this user and workspace, in any layout. */
function hasProgressHere(scope: string) {
  return Object.values(TOUR_VARIANTS).some(variant => readProgress(variant, scope) !== null);
}

/** Dismissing or finishing the tour in one layout must not let the other layout reopen it. */
function shareDismissal(current: TourVariantConfig, scope: string, completed: boolean) {
  for (const other of Object.values(TOUR_VARIANTS)) {
    if (other === current) continue;
    const saved = readProgress(other, scope);
    writeProgress(other, scope, { ...(saved ?? { step: FIRST_WORKSPACE_STEP }), ready: saved?.ready ?? false, dismissed: true, completed: Boolean(saved?.completed) || completed });
  }
}

export function useAppTour() {
  const context = useContext(AppTourContext);
  if (!context) throw new Error("useAppTour must be used within AppTourProvider");
  return context;
}

export function useAppTourSignal(event: TourEvent, ready: boolean, draftId?: string, outcome?: TourOutcome) {
  const context = useContext(AppTourContext);
  useEffect(() => {
    if (ready) context?.report(event, draftId, outcome);
  }, [context, event, ready, draftId, outcome]);
}

export function useAppTourReporter() {
  return useContext(AppTourContext)?.report;
}

export function AppTourButton() {
  const context = useContext(AppTourContext);
  if (!context) return null;
  return <Button variant="outline" size="sm" onClick={context.openTour}>App tour</Button>;
}

type AppTourProviderProps = Readonly<{
  children: ReactNode;
  scope: string | null;
  enabled: boolean;
  phase?: "setup" | "workspace";
  variant?: AppTourVariant;
}>;

export function AppTourProvider(props: AppTourProviderProps) {
  // Variants have different steps and storage; switching remounts so nothing carries over by index.
  return <VariantTourProvider key={props.variant ?? "classic"} {...props} />;
}

function VariantTourProvider({ children, scope, enabled, phase = "workspace", variant = "classic" }: AppTourProviderProps) {
  const config = TOUR_VARIANTS[variant];
  const { steps } = config;
  const lastStep = steps.length - 1;
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const [isOpen, setIsOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const firstStep = phase === "setup" ? 0 : FIRST_WORKSPACE_STEP;
  const [stepIndex, setStepIndex] = useState(firstStep);
  const [draftId, setDraftId] = useState<string>();
  const [outcome, setOutcome] = useState<TourOutcome>();
  const [ready, setReady] = useState(false);
  const progressRef = useRef<TourProgress>({ step: firstStep, dismissed: false, completed: false });
  const initializedScope = useRef<string | null>(null);
  const openRef = useRef(false);
  /** Setup reported that it already started (from the home page's sentence) before the guide initialised. */
  const setupBegun = useRef(false);

  useEffect(() => {
    if (!enabled || !scope || initializedScope.current === scope) return;
    initializedScope.current = scope;
    const saved = loadProgress(config, scope);
    const nextIndex = phase === "setup" ? Math.min(saved?.step ?? 0, FIRST_WORKSPACE_STEP - 1)
      : saved?.step === 2 && saved.ready ? 2 : Math.max(saved?.step ?? FIRST_WORKSPACE_STEP, FIRST_WORKSPACE_STEP);
    setStepIndex(nextIndex);
    setReady(saved?.step === nextIndex && saved.ready === true);
    setDraftId(saved?.draftId);
    setOutcome(saved?.outcome);
    progressRef.current = { ...saved, step: nextIndex, ready: saved?.step === nextIndex && saved.ready === true,
      dismissed: saved?.dismissed ?? false, completed: saved?.completed ?? false };
    const awaitingSetup = phase === "setup" && saved && saved.step >= FIRST_WORKSPACE_STEP;
    // Setup is done before the workspace mounts. With no tour progress in this browser at all (another device,
    // or cleared storage), nobody is following the guide here: it waits for App tour instead of taking over the page.
    const newHere = phase === "workspace" && !saved && !hasProgressHere(scope);
    // A sentence typed on the home page starts setup by itself: the guide must not cover that screen.
    // Setup takes the sentence a tick after it mounts, so it is still there now. App tour reopens the guide.
    const autoSetup = phase === "setup" && (peekPendingFocus() !== null || setupBegun.current);
    if (autoSetup && !saved) {
      progressRef.current = { ...progressRef.current, dismissed: true };
      writeProgress(config, scope, progressRef.current);
    }
    const shouldStart = !awaitingSetup && !newHere && !autoSetup && (!saved || (!saved.dismissed && !saved.completed));
    setIsOpen(shouldStart);
    openRef.current = shouldStart;
    if (shouldStart && phase === "workspace") setLocation(config.path(nextIndex, saved?.draftId, saved?.outcome));
  }, [enabled, scope, setLocation, phase, config]);

  const persist = useCallback((progress: TourProgress) => {
    progressRef.current = progress;
    if (scope) writeProgress(config, scope, progress);
  }, [scope, config]);

  const report = useCallback((event: TourEvent, savedDraftId?: string, result?: TourOutcome) => {
    if (phase === "setup" && initializedScope.current === null && (event === "focus-submitted" || event === "setup-started")) setupBegun.current = true;
    const current = progressRef.current;
    // Setup saved while the guide isn't open on its last setup step: it isn't being followed,
    // so it must not pop up over the new workspace. App tour reopens it at the next step.
    if (event === "setup-saved" && phase === "setup" && !(openRef.current && current.step === FIRST_WORKSPACE_STEP - 1)) {
      persist({ ...current, step: Math.max(current.step, FIRST_WORKSPACE_STEP), ready: false, dismissed: true });
      if (scope) shareDismissal(config, scope, false);
      setIsOpen(false);
      openRef.current = false;
      return;
    }
    if (!openRef.current || current.ready || config.stepEvents[current.step] !== event) return;
    if (current.step >= config.draftBindingFromStep && (!savedDraftId || (current.draftId && savedDraftId !== current.draftId))) return;
    if (event === "draft-saved" && !savedDraftId) return;
    if (event === "publishing-result" && !result) return;
    const next = { ...current, ready: true,
      draftId: event === "draft-saved" || !current.draftId ? savedDraftId : current.draftId, outcome: result ?? current.outcome };
    persist(next);
    setMinimized(false);
    setReady(true);
    setDraftId(next.draftId);
    setOutcome(next.outcome);
  }, [persist, config, phase, scope]);

  const advance = useCallback(() => {
    const current = progressRef.current;
    if (!openRef.current || current.step >= lastStep) return;
    const next = { ...current, step: current.step + 1, ready: false };
    persist(next);
    setMinimized(false);
    setReady(false);
    if (phase === "setup" && next.step >= FIRST_WORKSPACE_STEP) {
      // The workspace provider resumes the tour once onboarding is saved.
      if (current.ready) setLocation(config.path(next.step, next.draftId, next.outcome));
      else { setIsOpen(false); openRef.current = false; }
      return;
    }
    setStepIndex(next.step);
    const nextPath = config.path(next.step, next.draftId, next.outcome);
    const [nextPathname, nextSearch = ""] = nextPath.split("?");
    const onCalendar = config.calendarFromStep !== undefined && next.step >= config.calendarFromStep && location === "/dashboard/calendar";
    const searchChanged = config.queryRoutedSteps.includes(next.step) && search !== nextSearch;
    if (phase === "workspace" && !onCalendar && (location !== nextPathname || searchChanged)) setLocation(nextPath);
  }, [persist, setLocation, phase, location, search, config, lastStep]);

  const openTour = useCallback(() => {
    setMinimized(false);
    const saved = scope ? loadProgress(config, scope) : null;
    const requested = saved?.completed ? firstStep : (saved?.step ?? firstStep);
    const nextIndex = phase === "setup" ? (requested < FIRST_WORKSPACE_STEP ? requested : 0)
      : requested === 2 && saved?.ready ? 2 : Math.max(requested, FIRST_WORKSPACE_STEP);
    setStepIndex(nextIndex);
    const next = { ...saved, step: nextIndex, ready: !saved?.completed && saved?.step === nextIndex && saved.ready === true, dismissed: false, completed: false };
    setReady(next.ready);
    if (saved?.completed) { next.draftId = undefined; next.outcome = undefined; }
    setDraftId(next.draftId);
    setOutcome(next.outcome);
    persist(next);
    setIsOpen(true);
    openRef.current = true;
    if (phase === "workspace") setLocation(config.path(nextIndex, next.draftId, next.outcome));
  }, [persist, scope, setLocation, firstStep, phase, config]);

  const canStartAt = useCallback((classicStep: number) => {
    const step = config.fromClassicStep(classicStep);
    return step !== undefined && Boolean(scope) && enabled && step >= 0 && step < steps.length
      && (phase === "setup" ? step < FIRST_WORKSPACE_STEP : step >= FIRST_WORKSPACE_STEP);
  }, [scope, enabled, phase, config, steps]);

  const startTourAt = useCallback((classicStep: number) => {
    const step = config.fromClassicStep(classicStep);
    if (step === undefined || !canStartAt(classicStep)) return false;
    const saved = scope ? loadProgress(config, scope) : null;
    const draft = saved && !saved.completed ? saved.draftId : undefined;
    const next: TourProgress = { step, ready: false, dismissed: false, completed: false, draftId: draft };
    persist(next);
    setMinimized(false);
    setStepIndex(step);
    setReady(false);
    setDraftId(draft);
    setOutcome(undefined);
    setIsOpen(true);
    openRef.current = true;
    if (phase === "workspace") setLocation(config.path(step, draft));
    return true;
  }, [canStartAt, persist, scope, setLocation, phase, config]);

  const dismiss = useCallback((completed = false) => {
    setIsOpen(false);
    openRef.current = false;
    persist({ ...progressRef.current, dismissed: true, completed });
    if (scope) shareDismissal(config, scope, completed);
  }, [persist, scope, config]);

  const handleOpenChange = (open: boolean) => {
    if (!open && openRef.current) dismiss();
  };

  const activeStep = steps[stepIndex];
  const targets = ready && config.lookaheadSteps.includes(stepIndex) ? steps[stepIndex + 1].targets : activeStep.targets;
  const phaseStart = phase === "setup" ? 0 : FIRST_WORKSPACE_STEP;
  const phaseEnd = phase === "setup" ? FIRST_WORKSPACE_STEP : steps.length;
  const shownStep = Math.min(Math.max(stepIndex - phaseStart + 1, 1), phaseEnd - phaseStart);
  const shownTotal = Math.max(phaseEnd - phaseStart, 1);
  const { anchor, bounds, target } = useTourTarget(isOpen, targets);
  const titleId = useId();
  const descriptionId = useId();
  const contextValue = useMemo(() => ({ openTour, startTourAt, canStartAt, report, step: stepIndex, draftId, active: isOpen }),
    [openTour, startTourAt, canStartAt, report, stepIndex, draftId, isOpen]);
  const expectedPath = config.path(stepIndex, draftId, outcome);
  const onStepPage = location === expectedPath.split("?")[0]
    || (config.calendarFromStep !== undefined && stepIndex >= config.calendarFromStep && location === "/dashboard/calendar")
    || (stepIndex === 2 && ready);
  const container = target?.closest<HTMLElement>(config.dialogContainer) ?? undefined;
  const action = ready ? undefined : config.actions[stepIndex];

  return <AppTourContext.Provider value={contextValue}>
    {children}
    <Popover.Root open={isOpen} onOpenChange={handleOpenChange}>
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Portal>
        <div aria-hidden="true" className={`pointer-events-none fixed inset-0 z-[60] ${bounds ? "" : "bg-foreground/10"}`}>
          {bounds && <div data-testid="app-tour-spotlight" className="pointer-events-none fixed rounded-lg border-2 border-primary"
            style={{ ...bounds, boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.18)" }} />}
        </div>
      </Popover.Portal>
      <Popover.Portal container={container}>
      {minimized ? <Button className="fixed right-4 top-4 z-[70] shadow-xl" onClick={() => setMinimized(false)}
        aria-label={`Show guide, step ${shownStep} of ${shownTotal}`}>
        <Sparkles aria-hidden="true" className="h-4 w-4" />Show guide ({shownStep}/{shownTotal})
      </Button> : <Popover.Content
        key={stepIndex}
        data-testid="dialog-app-tour"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        side={container && window.innerWidth >= 900 ? "right" : "bottom"}
        align="start"
        sideOffset={16}
        collisionPadding={16}
        sticky="always"
        // Each step's card fades in (180ms, scale from 0.98); reduced motion shows it at once.
        className="z-[70] w-[min(23rem,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border bg-card p-4 text-card-foreground shadow-xl outline-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-[0.98] [animation-duration:var(--motion-normal)] ease-out"
        onOpenAutoFocus={event => event.preventDefault()}
        onEscapeKeyDown={() => dismiss()}
        onInteractOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => {
          const focusTarget = phase === "setup"
            ? document.querySelector<HTMLInputElement>('[aria-label="Message Pundit"]:not(:disabled)')
            : target?.matches('a[href], button:not(:disabled), input:not(:disabled), [tabindex="0"]')
              ? target : document.querySelector<HTMLElement>('[data-testid="button-navbar-account"]');
          if (focusTarget) {
            event.preventDefault();
            focusTarget.focus();
          }
        }}
      >
        <div className="space-y-2">
          <p className="flex items-center gap-2 pr-16 text-xs font-semibold uppercase tracking-wide text-primary">
            <Sparkles aria-hidden="true" className="h-4 w-4" />
            TheSocialPundit app tour
          </p>
          <h2 id={titleId} className="pr-7 text-lg font-semibold">{activeStep.title}</h2>
          <p id={descriptionId} className="text-sm leading-relaxed text-muted-foreground">{activeStep.description}</p>
        </div>
        {outcome && stepIndex === lastStep && <p role="status" className="mt-3 text-sm font-medium" data-testid="app-tour-outcome">{config.outcomeMessages[outcome]}</p>}
        <Button variant="ghost" size="icon" aria-label="Minimize guide" title="Minimize guide to use the controls underneath" className="absolute right-10 top-2" onClick={() => setMinimized(true)}>
          <Minimize2 aria-hidden="true" className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close tour" className="absolute right-2 top-2" onClick={() => dismiss()}>
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
        {!target && !ready && <p role="status" className="mt-3 text-sm text-muted-foreground">Waiting for this control to appear. Follow the app's loading or error messages, or pause this guide and resume later.</p>}
        {ready && stepIndex < lastStep && <p role="status" className="mt-3 text-sm font-medium text-primary">Done. Select Next to continue.</p>}
        {phase === "setup" && stepIndex === FIRST_WORKSPACE_STEP - 1 && !ready && <p className="mt-3 text-sm text-muted-foreground">Finish setup to open your workspace. If you select Next now, the tour continues there after setup is saved.</p>}
        <div className="my-4 space-y-2" aria-label="Tour progress">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            {/* Count only this phase's steps: the workspace tour began at "Step 4 of 8" (user testing). */}
            <span>Step {shownStep} of {shownTotal}</span>
            <span>{Math.round((shownStep / shownTotal) * 100)}% complete</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={1} aria-valuemax={shownTotal} aria-valuenow={shownStep} aria-label="Tour progress">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(shownStep / shownTotal) * 100}%` }} />
          </div>
        </div>
        {/* Pinned to the card's bottom so Next is never scrolled out of view in a short window. */}
        <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t bg-card px-4 py-3">
          <Button variant="ghost" onClick={() => dismiss()} data-testid="button-app-tour-skip">Skip tour</Button>
          <div className="flex flex-wrap justify-end gap-2">
            {!onStepPage && phase !== "setup" && <Button size="sm" onClick={() => setLocation(expectedPath)}>Return to this step</Button>}
            {action?.kind === "report" && <Button size="sm" onClick={() => report(action.event)}>{action.label}</Button>}
            {action?.kind === "navigate" && <Button size="sm" variant="outline" onClick={() => setLocation(action.href)}>{action.label}</Button>}
            {action?.kind === "open-draft" && draftId && <Button size="sm" variant="outline" onClick={() => setLocation(expectedPath)}>{action.label}</Button>}
            {stepIndex < lastStep && <Button size="sm" onClick={advance} data-testid="button-app-tour-next">
              Next<ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Button>}
            {stepIndex === lastStep && <Button size="sm" onClick={() => dismiss(true)}>Finish tour</Button>}
          </div>
        </div>
        {target && <Popover.Arrow aria-hidden="true" data-testid="app-tour-arrow" width={18} height={9} className="fill-card" />}
      </Popover.Content>}
      </Popover.Portal>
    </Popover.Root>
  </AppTourContext.Provider>;
}
