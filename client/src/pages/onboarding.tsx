import { useEffect, useRef, useState } from "react";
import { browserSearchEdition } from "@/lib/onboarding-suggestions";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { OnboardingWorkspace } from "@/components/onboarding/onboarding-workspace";
import { QuickSetup, type FirstStories } from "@/components/onboarding/quick-setup";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { isRefreshJobRunning, useInboxRefreshJob, type RefreshJobState } from "@/hooks/use-inbox-refresh-job";
import type { OnboardingData } from "@/lib/onboarding-choices";
import { track } from "@/lib/analytics-consent";
import { useAppTourReporter } from "@/components/app-tour";
import { forgetPendingFocus } from "@/lib/pending-focus";
import { useArticleSourcing } from "@/hooks/use-client-features";

interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  industry?: string;
  country?: string;
}

/** Longest Pundit keeps the new user on setup while the first refresh looks for stories. */
const FIRST_STORIES_WAIT_MS = 20_000;

/** The first refresh, as setup shows it. Only real counts from the refresh job. */
function firstStoriesOf(refresh: RefreshJobState, searching: boolean): FirstStories {
  const { articlesProcessed: checked, articlesCreated: found } = refresh.progress;
  if (!searching) return { status: "none", checked: 0, found: 0 };
  if (found > 0) return { status: "found", checked, found };
  if (isRefreshJobRunning(refresh)) return { status: "searching", checked, found };
  return { status: refresh.status === "completed" ? "none" : "failed", checked, found };
}

interface OnboardingPageProps {
  /** Setup was saved: keep showing it (the first stories, or the step-by-step result) instead of switching to the app at once. */
  onSetupSaved?: () => void;
  /** The user moved on from the result: show the app. */
  onSetupDone?: () => void;
}

/** First-run setup. It appears on the dashboard's own URL, so setup and the app are one place. */
export default function OnboardingPage({ onSetupSaved, onSetupDone }: Readonly<OnboardingPageProps>) {
  const [location, navigate] = useLocation();
  const reportTour = useAppTourReporter();
  const { toast } = useToast();
  const [saved, setSaved] = useState<OnboardingData | null>(null);
  // Pundit sets everything up from one answer; "choose myself" opens the step-by-step workspace.
  const [flow, setFlow] = useState<"quick" | "manual">("quick");
  const refresh = useInboxRefreshJob();
  // Off: setup picks keywords only, starts no story search and opens Compose.
  const sourcing = useArticleSourcing();
  // Quick setup saved: whether its first refresh started, and whether part of it came from the user's words.
  const [quickSaved, setQuickSaved] = useState<{ searching: boolean; degraded: boolean } | null>(null);

  const { data: user } = useQuery<User>({
    queryKey: ["/api/me"],
  });
  const { data: profile } = useQuery<{ onboardingStatus?: string | null }>({
    queryKey: ["/api/profile"],
  });
  const setupDone = profile?.onboardingStatus === "completed";
  // A sentence typed on the home page only starts setup; once setup is done it has no use.
  useEffect(() => { if (setupDone) forgetPendingFocus(); }, [setupDone]);

  /** After either flow saves: setup is done everywhere, and Discover starts filling. Returns whether it did. */
  const finishSetup = (data: OnboardingData) => {
    // The rest of the app sees setup as done right away (leaving by the logo or Back never
    // brings the question back).
    queryClient.setQueryData<Record<string, unknown>>(["/api/profile"], current => current ? { ...current, onboardingStatus: "completed" } : current);
    queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
    // Quick setup may have set the industry. Pages opened next reload it; refetching now
    // would restart the step-by-step result's headline preview.
    queryClient.invalidateQueries({ queryKey: ["/api/me"], refetchType: "none" });
    reportTour?.("setup-saved");
    track("onboarding_complete", { flow });
    // The refresh runs server-side; the workspace shows its progress. Nothing to search: skip.
    const searching = sourcing && Boolean(data.keywords.length || data.publications.length || data.influencers.length || data.companies.length);
    if (searching) void refresh.startRefresh();
    return searching;
  };

  /** Quick setup saved: it stays on screen while the first refresh finds stories, then the workspace opens. */
  const quickSetupSaved = (data: OnboardingData, degraded: boolean) => {
    onSetupSaved?.();
    const searching = finishSetup(data);
    setQuickSaved({ searching, degraded });
  };
  const firstStories = quickSaved ? firstStoriesOf(refresh, quickSaved.searching) : null;

  const opened = useRef(false);
  const openWorkspace = (stories: FirstStories | null = firstStories) => {
    if (opened.current) return;
    opened.current = true;
    if (!sourcing) {
      toast({
        title: "You're set up",
        description: quickSaved?.degraded ? "Some keywords came straight from your words. Change them anytime in Settings." : "Pick a keyword and write your first post.",
      });
      leave("/dashboard?compose=1");
      return;
    }
    const found = stories?.status === "found" ? stories.found : 0;
    toast({
      title: "Your feed is set up",
      description: quickSaved?.degraded ? "Some picks came straight from your words. Change them anytime in Settings."
        : found ? `${found === 1 ? "Your first story is" : `${found} new stories are`} waiting for you.`
          : stories?.status === "searching" ? "Pundit is still finding your first stories."
            : "New stories will appear as the news comes in.",
    });
    leave();
  };
  // The workspace opens as soon as the first stories are in, the refresh ends, or after a short wait.
  const storiesStatus = firstStories?.status;
  const openRef = useRef(openWorkspace);
  openRef.current = openWorkspace;
  useEffect(() => {
    if (!storiesStatus) return;
    if (storiesStatus !== "searching") { openRef.current(); return; }
    const timer = setTimeout(() => openRef.current(), FIRST_STORIES_WAIT_MS);
    return () => clearTimeout(timer);
  }, [storiesStatus]);

  const completeOnboardingMutation = useMutation({
    mutationFn: async (data: OnboardingData) => {
      // Save the news region setup searched with; Discover used to fall back to English (US).
      return await apiRequest("POST", "/api/profile/complete-onboarding", { ...data, searchEdition: browserSearchEdition(user?.country) });
    },
    onSuccess: (_response, data) => {
      // The step-by-step flow keeps its result on screen until the user moves on.
      onSetupSaved?.();
      finishSetup(data);
      setSaved(data);
    },
    onError: () => {
      toast({
        title: "Something went wrong",
        description: "Please try again.",
        variant: "destructive",
      });
    },
  });

  /** Move on from the result: to a page, or to the app at the current dashboard URL. */
  const leave = (to?: string, state?: Record<string, unknown>) => {
    onSetupDone?.();
    const target = to ?? (location.startsWith("/dashboard") ? undefined : "/dashboard");
    if (target) navigate(target, state ? { state } : undefined);
  };

  if (flow === "quick") {
    return (
      <QuickSetup
        firstName={user?.firstName}
        userIndustry={user?.industry}
        userCountry={user?.country}
        // Wait for the account and setup state, so a home-page sentence starts setup once, with them.
        resume={Boolean(user) && profile !== undefined && !setupDone}
        onSaved={quickSetupSaved}
        firstStories={firstStories}
        onOpenWorkspace={() => openWorkspace()}
        onManual={() => setFlow("manual")}
        sourcing={sourcing}
      />
    );
  }

  return (
    <OnboardingWorkspace
      onComplete={data => completeOnboardingMutation.mutate(data)}
      isPending={completeOnboardingMutation.isPending}
      userIndustry={user?.industry}
      userCountry={user?.country}
      completed={saved}
      onLeave={leave}
    />
  );
}
