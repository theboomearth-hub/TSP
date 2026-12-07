import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useSearch } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlarmClock, Archive, ArrowLeft, CalendarClock, Clock, ExternalLink, Inbox, Mail, Newspaper, RefreshCw, Reply, Sparkles, Star, TrendingUp, X } from "lucide-react";
import { useIsSignedIn } from "@/lib/dev-auth";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InlineCompose, useComposer, type Compose } from "@/components/inbox/composer";
import { PostFolderView } from "@/components/inbox/post-folder-view";
import { NewsSearchView } from "@/components/inbox/news-search-view";
import { IdeasView } from "@/components/inbox/ideas-view";
import { DismissReasonDialog, ToastActions } from "@/components/inbox/dismiss-reason-dialog";
import { CalibrationDialog } from "@/components/inbox/calibration-dialog";
import type { ComposeSource } from "@/lib/linkedin-compose";
import { useInboxShell } from "@/components/inbox/inbox-shell";
import { refreshJobMessage, useInboxRefreshJob } from "@/hooks/use-inbox-refresh-job";
import { useArticleSourcing } from "@/hooks/use-client-features";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { articleDateLabel } from "@/lib/article-date-label";
import { relevanceSummary } from "@/lib/relevance-summary";
import { ignoreInboxShortcut } from "@/lib/inbox-shortcuts";
import { storeCalibration, useCalibration, useDensity, useReadingPane } from "@/lib/inbox-feedback";
import { INBOX_LIST_KEYS, inboxStatusKey, inboxStatusQuery, recordVisitQuery, SNOOZED_KEY, snoozedQuery, type InboxRow, type InboxStatus } from "@/lib/inbox-queries";
import { cn } from "@/lib/utils";
import { FADE_IN, PANE_HEADER, PRESS, ROW_BASE, ROW_CHIP, SELECTED_ROW, collapseRows, prefersReducedMotion } from "@/components/inbox/shell-styles";
import { PILL_ACTION, QUIET_ACTION, WorkspaceEmptyState, type Vignette } from "@/components/inbox/empty-state";
import { DEFAULT_DISCOVER_FILTERS, filterDiscoverRows, isNew, sortDiscoverRows } from "@shared/discover";
import {
  FOLDER_STATUS, inboxHref, inboxTimeLabel, isPostFolder, isStoryFolder, matchesLabel, parseInboxLocation, selectionAfterRemoval, snoozeLabel, snoozePresets, topPicks,
  type InboxTab, type StoryFolder,
} from "@shared/inbox-view";
import type { PersonalTrend } from "@shared/article-quality";
import { trackInbox } from "@/lib/inbox-analytics";

/** Empty states that don't repeat the folder's banner (user testing): six-word headline, one short line. */
/** Article sourcing off: no stories arrive, so the empty "For you" points straight at writing. */
const WRITE_FIRST_EMPTY = { title: "Write your first post", body: "Pick a keyword and add your thought. Pundit drafts it, and nothing posts until you approve it.", vignette: "caught-up" as Vignette };

const FOLDER_EMPTY: Record<StoryFolder, { title: string; body: string; vignette: Vignette }> = {
  inbox: { title: "You’re all caught up", body: "Find new stories from your sources, or write about any topic.", vignette: "caught-up" },
  shortlist: { title: "Your Shortlist is empty", body: "Star a story to keep it here for later.", vignette: "shortlist" },
  snoozed: { title: "Nothing snoozed", body: "Snooze a story to bring it back at a better time.", vignette: "snoozed" },
  dismissed: { title: "Nothing marked not relevant", body: "Stories you hide from For you show up here, so you can bring them back.", vignette: "dismissed" },
};
/** The first-story tip is shown once per browser. */
const START_HERE_KEY = "tsp:inbox-start-here-shown";
const readStartHere = () => { try { return window.localStorage.getItem(START_HERE_KEY) === "1"; } catch { return false; } };
const storeStartHere = () => { try { window.localStorage.setItem(START_HERE_KEY, "1"); } catch { /* Tip only. */ } };

const FOLDER_TITLES: Record<StoryFolder, { title: string; note: string }> = {
  inbox: { title: "For you", note: "" },
  shortlist: { title: "Shortlist", note: "Stories you saved to write about. Move one back to For you when you want it in your feed." },
  snoozed: { title: "Snoozed", note: "Snoozed stories return to For you at the time you chose. Unsnooze one to bring it back now." },
  dismissed: { title: "Not relevant", note: "Hidden from For you. Move a story back if you change your mind." },
};
const MOVE_LABEL: Record<InboxStatus, string> = { saved: "Saved to Shortlist", dismissed: "Marked not relevant", active: "Moved to For you" };
const TABS: Array<{ id: InboxTab; label: string }> = [{ id: "top", label: "Top picks" }, { id: "stories", label: "Stories" }, { id: "signals", label: "Signals" }];
const sourceOf = (row: InboxRow): ComposeSource => ({ id: row.id, headline: row.headline, source: row.source, articleUrl: row.articleUrl });
const snoozedUntil = (row: InboxRow) => row.snoozedUntil ? new Date(row.snoozedUntil) : null;
/** An ended snooze keeps its past time on the server; only a time the server would accept again can be restored. */
const restorableSnooze = (row: InboxRow) => {
  const until = snoozedUntil(row);
  return until && until.getTime() > Date.now() + 60_000 ? until : null;
};
const SNOOZE_MAX_DAYS = 90;
// Gmail-style row tools appear for a real mouse or keyboard focus only: on touch screens they would cover
// the row, so a tap would hit an action instead of opening the story. Actions stay in the reading pane.
const ROW_TOOLS_SHOW = "sm:[@media(hover:hover)]:group-hover:flex group-has-[:focus-visible]:flex has-[[data-state=open]]:flex";
const ROW_TOOLS_COVER = "sm:[@media(hover:hover)]:group-hover:invisible group-has-[:focus-visible]:invisible";
type SnoozeTarget = { id: string; until: Date | null };

function velocityLabel(trend: PersonalTrend) {
  if (trend.velocityPercent === null) return "New this week";
  if (Math.round(trend.velocityPercent) === 0) return "Same as last week";
  // Whole percentages (user testing: "+143.75%").
  return `${trend.velocityPercent > 0 ? "+" : "−"}${Math.round(Math.abs(trend.velocityPercent))}% vs last week`;
}

/** Topics are stored lower-cased ("content marketing"); show them as names, keeping acronyms. */
function topicName(topic: string): string {
  return topic.split(" ").map((word, index) => word && word === word.toLowerCase() && (index === 0 || word.length > 3) ? word[0].toUpperCase() + word.slice(1) : word).join(" ");
}

/** Gmail-style Inbox: story folders with a reading pane, and your own posts in Drafts / Scheduled / Posted / Outbox. */
export default function InboxPage() {
  const { folder, tab, label, news, saved } = parseInboxLocation(useSearch());
  if (news) return <NewsSearchView key={`${news}\u0000${saved ?? ""}`} query={news} savedId={saved} />;
  if (folder === "ideas") return <IdeasView />;
  if (isPostFolder(folder)) return <PostFolderView folder={folder} />;
  return isStoryFolder(folder) ? <StoryFolderView folder={folder} tab={tab} label={label} /> : null;
}

function StoryFolderView({ folder, tab, label }: Readonly<{ folder: StoryFolder; tab: InboxTab; label: string | null }>) {
  const signedIn = Boolean(useIsSignedIn());
  const [, navigate] = useLocation();
  const { query } = useInboxShell();
  const composer = useComposer();
  const { toast } = useToast();
  const status = FOLDER_STATUS[folder];
  const showSignals = folder === "inbox" && tab === "signals";
  const snoozedFolder = folder === "snoozed";
  const canSnooze = status === "active";

  const statusList = useQuery(inboxStatusQuery(status, signedIn && !snoozedFolder));
  const snoozedList = useQuery(snoozedQuery(signedIn && snoozedFolder));
  const list = snoozedFolder ? snoozedList : statusList;
  const listKey = useMemo(() => snoozedFolder ? SNOOZED_KEY : inboxStatusKey(status), [snoozedFolder, status]);
  const visit = useQuery(recordVisitQuery(signedIn));
  const trends = useQuery<PersonalTrend[]>({ queryKey: ["/api/trends"], enabled: signedIn && showSignals });
  const refresh = useInboxRefreshJob();
  const sourcing = useArticleSourcing(signedIn);
  // Setup sends a new writer straight to Compose (?compose=1); the link is cleared once it opens.
  const composeRequested = new URLSearchParams(useSearch()).get("compose") === "1";
  useEffect(() => {
    if (!composeRequested) return;
    composer.openBlank();
    navigate(inboxHref({ folder, tab }), { replace: true });
    // Runs once per request: the composer and the route stay the same for this view.
  }, [composeRequested]);
  const newSince = visit.data ? visit.data.previousVisitAt ?? visit.data.currentVisitAt : null;

  const [locallyRead, setLocallyRead] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);
  const [whyFor, setWhyFor] = useState<InboxRow | null>(null);
  const [tuning, setTuning] = useState(false);
  // "Start here": the top story for a brand-new account, pinned once so it doesn't move as more stories arrive.
  const [hintId, setHintId] = useState<string | null>(null);
  const [hintShown, setHintShown] = useState(readStartHere);
  // A story opened by click fades in (120ms); one reached with j/k appears at once, so holding j never flickers.
  const [paneFade, setPaneFade] = useState(true);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const busy = useRef(false);
  const compact = useDensity() === "compact";
  const split = useReadingPane() === "right";
  const calibration = useCalibration();

  useEffect(() => { setChecked(new Set()); setReadingOpen(false); }, [folder, tab, label]);

  const rows = useMemo(() => {
    const inFolder = (list.data ?? []).filter(item => item.status === status);
    const matching = filterDiscoverRows(inFolder, { ...DEFAULT_DISCOVER_FILTERS, search: query }, { locallyRead }).filter(row => matchesLabel(row, label));
    if (snoozedFolder) return [...matching].sort((a, b) => (snoozedUntil(a)?.getTime() ?? 0) - (snoozedUntil(b)?.getTime() ?? 0));
    return folder === "inbox" && tab === "top" && !query.trim() && !label ? topPicks(matching) : sortDiscoverRows(matching, "added");
  }, [list.data, status, query, locallyRead, label, folder, tab, snoozedFolder]);
  const signals = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (trends.data ?? []).filter(trend => !needle || trend.topic.toLocaleLowerCase().includes(needle));
  }, [trends.data, query]);
  const newCount = useMemo(() => (list.data ?? []).filter(item => item.status === "active" && isNew(item, newSince, locallyRead)).length, [list.data, newSince, locallyRead]);

  const selected = rows.find(row => row.id === selectedId) ?? null;
  const selectedSignal = signals.find(trend => trend.topic === selectedTopic) ?? null;
  // Desktop shows the first item without marking it read; only an explicit open does that.
  useEffect(() => { if (!showSignals && !selected && rows.length) setSelectedId(rows[0].id); }, [showSignals, selected, rows]);
  // ?story=<id> (from a watchlist alert) opens that story once it is in this list.
  const storyParam = new URLSearchParams(useSearch()).get("story");
  const openedStory = useRef<string | null>(null);
  useEffect(() => { if (showSignals && !selectedSignal && signals.length) setSelectedTopic(signals[0].topic); }, [showSignals, selectedSignal, signals]);

  const markRead = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `/api/inbox/${id}/read`)).json() as Promise<{ id: string; readAt: string }>,
    onSuccess: ({ id, readAt }) => {
      const stamp = (current?: InboxRow[]) => current?.map(item => item.id === id && !item.readAt ? { ...item, readAt: readAt as unknown as Date } : item);
      for (const key of [["/api/inbox"], ...INBOX_LIST_KEYS]) queryClient.setQueryData<InboxRow[]>(key, stamp);
    },
  });

  const markUnread = useCallback(async (ids: string[]) => {
    if (busy.current || !ids.length) return;
    busy.current = true;
    const done = new Set<string>();
    let failure: string | null = null;
    try {
      for (const id of ids) {
        try { await apiRequest("DELETE", `/api/inbox/${id}/read`); done.add(id); }
        catch (error) { failure = error instanceof Error ? error.message : "The story could not be marked unread."; break; }
      }
      if (done.size) {
        setLocallyRead(current => new Set([...current].filter(id => !done.has(id))));
        const clear = (current?: InboxRow[]) => current?.map(item => done.has(item.id) ? { ...item, readAt: null } : item);
        for (const key of [["/api/inbox"], ...INBOX_LIST_KEYS]) queryClient.setQueryData<InboxRow[]>(key, clear);
        setChecked(new Set());
        setReadingOpen(false);
      }
      if (failure) toast({ title: done.size ? `Marked ${done.size} of ${ids.length} unread` : "Couldn't mark as unread", description: failure, variant: "destructive" });
      else toast({ title: done.size > 1 ? `Marked ${done.size} stories as unread` : "Marked as unread" });
    } finally { busy.current = false; }
  }, [toast]);

  /**
   * Rows that left this list fade and collapse (180ms) so the rows below slide up, then they are dropped and the next
   * story is selected. If focus was on a removed row (or is now nowhere), it moves to the next row in the list.
   */
  const refocus = useRef<{ next: string; removed: ReadonlySet<string> } | null>(null);
  const removeRows = useCallback(async (removed: ReadonlySet<string>, order: readonly string[]) => {
    const elements = [...removed].map(id => document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)).filter((element): element is HTMLElement => element !== null);
    const focusedRow = document.activeElement?.closest<HTMLElement>("[data-row-id]")?.dataset.rowId ?? null;
    await collapseRows(elements);
    const next = selectionAfterRemoval(order, removed, focusedRow && removed.has(focusedRow) ? focusedRow : selectedRef.current);
    refocus.current = next ? { next, removed } : null;
    // The new selection commits before the rows leave, so "select the first row" never sees an empty selection.
    flushSync(() => {
      setSelectedId(current => selectionAfterRemoval(order, removed, current));
      setChecked(current => new Set([...current].filter(id => !removed.has(id))));
      setReadingOpen(false);
    });
    queryClient.setQueryData<InboxRow[]>(listKey, current => current?.filter(item => !removed.has(item.id)));
  }, [listKey]);
  // Once the removal has rendered: if focus went with the removed row (or into a pane that just closed), it moves to the next row.
  useEffect(() => {
    const pending = refocus.current;
    if (!pending || rows.some(row => pending.removed.has(row.id))) return;
    refocus.current = null;
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body || !active.isConnected || active.offsetParent === null)
      document.querySelector<HTMLElement>(`[data-testid="row-inbox-${CSS.escape(pending.next)}"]`)?.focus();
  }, [rows, readingOpen]);

  /** Snooze or unsnooze; Undo restores each story's previous snooze time. */
  const setSnooze = useCallback(async (targets: SnoozeTarget[], undoable = true) => {
    if (busy.current || !targets.length) return;
    busy.current = true;
    const order = rows.map(row => row.id);
    const before = new Map((list.data ?? []).map(row => [row.id, restorableSnooze(row)]));
    const done: SnoozeTarget[] = [];
    let failure: string | null = null;
    let removed: ReadonlySet<string> = new Set();
    try {
      for (const target of targets) {
        try {
          if (target.until) await apiRequest("POST", `/api/inbox/${target.id}/snooze`, { until: target.until.toISOString() });
          else await apiRequest("DELETE", `/api/inbox/${target.id}/snooze`);
          done.push(target);
        } catch (error) { failure = error instanceof Error ? error.message : "The story could not be snoozed."; break; }
      }
      // Snoozing leaves For you; unsnoozing leaves Snoozed. Changing a snooze time keeps it in place.
      removed = new Set(done.filter(target => snoozedFolder ? !target.until : Boolean(target.until)).map(target => target.id));
      const snoozing = done.find(target => target.until)?.until;
      const undo = undoable && done.length ? { action: <ToastAction altText="Undo" onClick={() => void setSnooze(done.map(target => ({ id: target.id, until: before.get(target.id) ?? null })), false)}>Undo</ToastAction> } : {};
      const title = snoozing ? `Snoozed until ${snoozeLabel(snoozing)}` : "Moved to For you";
      if (failure) toast({ title: done.length ? `Updated ${done.length} of ${targets.length}` : "Couldn't snooze the story", description: failure, variant: "destructive", ...undo });
      else if (done.length) toast({ title: done.length > 1 ? `${title}: ${done.length} stories` : title, ...undo });
    } finally { busy.current = false; }
    // After the toast, so Undo is there at once; the rows then fold away (180ms).
    if (removed.size) await removeRows(removed, order);
    if (done.length) void queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
  }, [rows, list.data, snoozedFolder, toast, removeRows]);
  const snooze = useCallback((ids: string[], until: Date) => void setSnooze(ids.map(id => ({ id, until }))), [setSnooze]);
  const unsnooze = useCallback((ids: string[]) => void setSnooze(ids.map(id => ({ id, until: null }))), [setSnooze]);

  const open = useCallback((row: InboxRow) => {
    setSelectedId(row.id);
    setReadingOpen(true);
    trackInbox("story_opened", { folder, tab });
    if (!row.readAt && !locallyRead.has(row.id)) {
      setLocallyRead(current => new Set(current).add(row.id));
      markRead.mutate(row.id);
    }
  }, [locallyRead, markRead, folder, tab]);
  useEffect(() => {
    if (!storyParam || openedStory.current === storyParam) return;
    const row = rows.find(item => item.id === storyParam);
    if (!row) return;
    openedStory.current = storyParam;
    open(row);
  }, [storyParam, rows, open]);

  /** `resnooze` restores snoozes that a move out of Snoozed cleared (the server clears a snooze on any status change). */
  const triage = useCallback(async (ids: string[], to: InboxStatus, undoable = true, resnooze?: ReadonlyMap<string, Date>) => {
    if (busy.current || !ids.length) return;
    busy.current = true;
    const from = status;
    const order = rows.map(row => row.id);
    const snoozes = new Map<string, Date>();
    if (snoozedFolder) for (const row of list.data ?? []) { const until = restorableSnooze(row); if (until) snoozes.set(row.id, until); }
    const done: string[] = [];
    let failure: string | null = null;
    try {
      for (const id of ids) {
        try { await apiRequest("PATCH", `/api/inbox/${id}`, { status: to }); done.push(id); }
        catch (error) { failure = error instanceof Error ? error.message : "The story could not be moved."; break; }
        const until = resnooze?.get(id);
        if (until && until.getTime() > Date.now() + 60_000) {
          try { await apiRequest("POST", `/api/inbox/${id}/snooze`, { until: until.toISOString() }); }
          catch (error) { failure = `Moved back, but the snooze could not be restored. ${error instanceof Error ? error.message : ""}`.trim(); break; }
        }
      }
      const undoMove = () => void triage(done, from, false, snoozes);
      // A single story marked Not relevant can say why; bulk moves never ask.
      const asked = to === "dismissed" && undoable && ids.length === 1 && done.length === 1 && !failure ? (list.data ?? []).find(row => row.id === done[0]) : undefined;
      const undo = undoable && done.length ? { action: asked
        ? <ToastActions onClick={undoMove} extra={{ label: "Why?", altText: "Tell us why this is not relevant", onClick: () => setWhyFor(asked) }} />
        : <ToastAction altText="Undo" onClick={undoMove}>Undo</ToastAction> } : {};
      // One toast only (the toaster shows one at a time): a partial failure must keep Undo for what moved.
      if (failure) toast({ title: done.length ? `Moved ${done.length} of ${ids.length}` : "Couldn't move the story", description: failure, variant: "destructive", ...undo });
      else if (done.length) toast({ title: done.length > 1 ? `${MOVE_LABEL[to]}: ${done.length} stories` : MOVE_LABEL[to], ...undo });
    } finally { busy.current = false; }
    // After the toast, so Undo is there at once; the rows then fold away (180ms).
    if (done.length) {
      await removeRows(new Set(done), order);
      void queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
    }
  }, [rows, status, toast, snoozedFolder, list.data, removeRows]);

  const draft = useCallback((row: InboxRow) => {
    setHintId(current => current === row.id ? null : current);
    open(row);
    composer.openForStory(sourceOf(row), true, { write: true });
  }, [open, composer]);
  const shortlistTarget: InboxStatus = status === "saved" ? "active" : "saved";

  // Deferred until the row renders; yields if focus has meanwhile moved out of the list (e.g. into the composer).
  const focusRow = (id: string) => requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("[data-inbox-list]")) return;
    document.querySelector<HTMLElement>(`[data-testid="row-inbox-${CSS.escape(id)}"]`)?.focus();
  });
  useEffect(() => {
    if (showSignals) return;
    const onKey = (event: KeyboardEvent) => {
      if (ignoreInboxShortcut(event)) return;
      const index = rows.findIndex(row => row.id === selectedId);
      const current = index >= 0 ? rows[index] : null;
      const step = (delta: number) => {
        const next = rows[Math.max(0, Math.min(rows.length - 1, (index < 0 ? -1 : index) + delta))];
        if (next) { setPaneFade(false); open(next); focusRow(next.id); }
      };
      const actions: Record<string, () => void> = {
        j: () => step(1), k: () => step(-1),
        o: () => { if (current) open(current); },
        r: () => { if (current) draft(current); },
        s: () => { if (current) void triage([current.id], shortlistTarget); },
        e: () => { if (current && status !== "dismissed") void triage([current.id], "dismissed"); },
        b: () => { if (current && canSnooze) { setReadingOpen(true); setSnoozeMenuOpen(true); } },
        U: () => { if (current && (current.readAt || locallyRead.has(current.id))) void markUnread([current.id]); },
        x: () => { if (current) setChecked(previous => { const next = new Set(previous); if (next.has(current.id)) next.delete(current.id); else next.add(current.id); return next; }); },
        u: () => setReadingOpen(false),
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSignals, rows, selectedId, open, draft, triage, shortlistTarget, status, canSnooze, markUnread, locallyRead]);

  const checkedIds = rows.filter(row => checked.has(row.id)).map(row => row.id);
  const allChecked = rows.length > 0 && checkedIds.length === rows.length;
  const loading = showSignals ? trends.isLoading : list.isLoading;
  const failed = showSignals ? trends.isError : list.isError;
  const refreshing = refresh.isLoading;
  // A new account arrives here while its first refresh is still queued or running: say so calmly instead of
  // "You're all caught up" and the worker status. Uses the refresh state already in memory; no extra requests.
  const findingFirst = folder === "inbox" && !showSignals && refreshing && !query.trim() && !label && !list.isLoading && !list.isError && rows.length === 0;
  // First run lasts while that refresh runs: skeleton rows stand in for stories and give way to real rows as the
  // refresh reports them. Nothing here is timed or simulated; it follows the refresh state.
  const [firstRun, setFirstRun] = useState(false);
  useEffect(() => {
    if (findingFirst) setFirstRun(true);
    else if (!refreshing) setFirstRun(false);
  }, [findingFirst, refreshing]);
  const showFirstRun = firstRun && folder === "inbox" && !showSignals && !query.trim() && !label;
  const created = refresh.progress?.articlesCreated ?? 0;
  const seenCreated = useRef(created);
  const refetchList = list.refetch;
  useEffect(() => {
    // The refresh reported new stories: load them now rather than at the end (a GET, only while it runs).
    if (firstRun && created > seenCreated.current) void refetchList();
    seenCreated.current = created;
  }, [firstRun, created, refetchList]);
  const arrived = useRef(new Set<string>());
  if (showFirstRun) for (const row of rows) arrived.current.add(row.id);
  const welcomed = firstRun || visit.data?.previousVisitAt === null;
  useEffect(() => {
    if (hintShown || !welcomed || folder !== "inbox" || showSignals || query.trim() || label || !rows.length) return;
    setHintId(rows[0].id);
    setHintShown(true);
    storeStartHere();
  }, [hintShown, welcomed, folder, showSignals, query, label, rows]);
  const hinted = hintId && rows.some(row => row.id === hintId) ? hintId : null;
  const refreshMessage = refresh.status !== "idle" && !showFirstRun ? refreshJobMessage(refresh) : "";
  const count = showSignals ? signals.length : rows.length;
  const activeCount = folder === "inbox" ? (list.data ?? []).filter(item => item.status === "active").length : 0;
  const offerTuning = folder === "inbox" && !showSignals && calibration === "none" && activeCount >= 5;

  return (
    <main className="flex h-full min-h-0" aria-label={FOLDER_TITLES[folder].title}>
      <section aria-label={`${FOLDER_TITLES[folder].title} list`} data-inbox-list className={cn("min-h-0 min-w-0 flex-col", split && "border-r lg:flex lg:w-[min(46%,36rem)] lg:shrink-0", readingOpen ? "hidden" : "flex w-full")}>
        <div className={PANE_HEADER} aria-label="List actions">
          {!showSignals && rows.length > 0 && <span className="flex h-10 w-10 items-center justify-center">
            <Checkbox aria-label="Select all" checked={allChecked ? true : checkedIds.length ? "indeterminate" : false} disabled={!rows.length}
              onCheckedChange={value => setChecked(value === true ? new Set(rows.map(row => row.id)) : new Set())} />
          </span>}
          {checkedIds.length ? <>
            {status !== "saved" && <Button variant="ghost" size="icon" aria-label="Save selected to Shortlist" onClick={() => void triage(checkedIds, "saved")}><Star className="h-4 w-4" aria-hidden="true" /></Button>}
            {status !== "dismissed" && <Button variant="ghost" size="icon" aria-label="Mark selected not relevant" onClick={() => void triage(checkedIds, "dismissed")}><Archive className="h-4 w-4" aria-hidden="true" /></Button>}
            {status !== "active" && <Button variant="ghost" size="icon" aria-label="Move selected to For you" onClick={() => void triage(checkedIds, "active")}><Inbox className="h-4 w-4" aria-hidden="true" /></Button>}
            {canSnooze && <SnoozeMenu label="Snooze selected" onSnooze={until => snooze(checkedIds, until)}>
              <Button variant="ghost" size="icon" aria-label="Snooze selected"><Clock className="h-4 w-4" aria-hidden="true" /></Button>
            </SnoozeMenu>}
            {snoozedFolder && <Button variant="ghost" size="icon" aria-label="Unsnooze selected" onClick={() => unsnooze(checkedIds)}><AlarmClock className="h-4 w-4" aria-hidden="true" /></Button>}
            <Button variant="ghost" size="icon" aria-label="Mark selected as unread" onClick={() => void markUnread(checkedIds)}><Mail className="h-4 w-4" aria-hidden="true" /></Button>
            <span className="ml-1 text-xs text-muted-foreground">{checkedIds.length} selected</span>
          </> : folder === "inbox" && sourcing && <Button variant="ghost" size="icon" aria-label={refreshing ? "Finding new stories" : "Find new stories"} title="Find new stories"
              onClick={() => void refresh.startRefresh()} disabled={refreshing || refresh.status === "unavailable"} data-testid="button-refresh-inbox">
              <RefreshCw className={cn("h-4 w-4", refreshing && "motion-safe:animate-spin")} aria-hidden="true" />
            </Button>}
          {label && <span className="ml-1 inline-flex h-7 max-w-[12rem] items-center gap-1 rounded-full bg-muted pl-2.5 pr-1 text-xs">
            <span className="truncate">Topic: {label}</span>
            <button type="button" className="rounded-full p-0.5 hover:bg-background" aria-label="Clear label filter" onClick={() => navigate(inboxHref({ folder, tab }))}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
          </span>}
          <span className="ml-auto pr-2 text-xs tabular-nums text-muted-foreground" aria-live="polite">{loading ? "Loading…" : count ? `1–${count} of ${count}` : "0"}</span>
        </div>
        {refreshMessage && <p role="status" className="shrink-0 border-b border-border/70 bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{refreshMessage}</p>}
        {folder === "inbox" ? (
          <div role="tablist" aria-label="Inbox categories" className="flex shrink-0 border-b border-border/70">
            {TABS.map(entry => <button key={entry.id} type="button" role="tab" aria-selected={tab === entry.id} onClick={() => navigate(inboxHref({ folder, tab: entry.id, label }))}
              className={cn("flex h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap border-b-2 px-2 text-sm transition-colors hover:bg-muted/60", tab === entry.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground")}
              data-testid={`tab-inbox-${entry.id}`}>
              {entry.label}
              {entry.id === "stories" && newCount > 0 && <span className="rounded-full bg-accent px-1.5 text-xs font-medium text-accent-foreground">{newCount} new</span>}
            </button>)}
          </div>
        ) : <div className="shrink-0 border-b border-border/70 px-4 py-2.5">
          <h2 className="font-heading text-sm font-semibold">{FOLDER_TITLES[folder].title}</h2>
          <p className="text-xs text-muted-foreground">{FOLDER_TITLES[folder].note}</p>
        </div>}
        {offerTuning && <div role="region" aria-label="Tune your feed" className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-muted/40 py-1.5 pl-4 pr-2 text-sm" data-testid="banner-tune-feed">
          <p className="min-w-0 flex-1 text-muted-foreground">Tune your feed in 30 seconds. Rate a few stories and we’ll show more of what fits.</p>
          <Button variant="outline" className="h-8 border-border px-3" onClick={() => setTuning(true)} data-testid="button-start-tuning">Start</Button>
          <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label="Dismiss Tune your feed" onClick={() => storeCalibration("dismissed")}><X className="h-4 w-4" aria-hidden="true" /></Button>
        </div>}
        {/* A new folder, tab or topic cross-fades its list in (120ms). */}
        <div key={`${folder}:${tab}:${label ?? ""}`} className={cn("min-h-0 flex-1 overflow-y-auto", FADE_IN)}>
          {loading ? <div className="space-y-px" role="status" aria-label="Loading">{[0, 1, 2, 3].map(index => <div key={index} className="space-y-2 border-b p-4"><Skeleton className="h-3 w-1/3" /><Skeleton className="h-4 w-4/5" /><Skeleton className="h-3 w-2/3" /></div>)}</div>
            : failed ? <div role="alert" className="p-6 text-sm"><p className="font-medium">This list could not be loaded.</p><Button variant="outline" className="mt-3" onClick={() => void (showSignals ? trends.refetch() : list.refetch())}>Try again</Button></div>
            : showSignals ? (signals.length ? <ul aria-label="Signals">{signals.map(trend => {
                const isSelected = trend.topic === selectedSignal?.topic;
                return <li key={trend.topic} className={cn(ROW_BASE, "border-b border-border/70", isSelected && SELECTED_ROW)}>
                  <button type="button" className="block w-full px-4 py-3 text-left transition-colors duration-fast ease-out hover:bg-muted/60" aria-current={isSelected ? "true" : undefined} onClick={() => { setPaneFade(true); setSelectedTopic(trend.topic); setReadingOpen(true); }} data-testid={`row-signal-${trend.topic}`}>
                    <span className="block truncate text-sm font-semibold">{topicName(trend.topic)}</span>
                    <span className="block truncate text-xs text-muted-foreground">{trend.count} stories this week from {trend.sourceCount} {trend.sourceCount === 1 ? "source" : "sources"} · {velocityLabel(trend)}</span>
                  </button>
                </li>;
              })}</ul> : <WorkspaceEmptyState vignette="signals" title="No signals yet" body="Signals appear when two new stories share a topic this week." />)
            : rows.length || showFirstRun ? <>
              {showFirstRun && <FirstRunLine found={created} />}
              {rows.length > 0 && <ul aria-label="Stories" data-density={compact ? "compact" : "comfortable"}>{rows.map(row => {
                const unread = !row.readAt && !locallyRead.has(row.id);
                const isSelected = row.id === selected?.id;
                const snippet = relevanceSummary(row) ?? row.summary ?? "";
                const returns = snoozedFolder ? snoozedUntil(row) : null;
                const chip = (row.matchedKeywords ?? [])[0];
                const isHinted = row.id === hinted;
                return <li key={row.id} data-row-id={row.id} className={cn(ROW_BASE, "group grid grid-cols-[auto_auto_minmax(0,1fr)] items-start gap-x-1 border-b border-border/70 pl-1 pr-3", compact ? "py-1" : "py-2.5", "hover:bg-muted/40", unread ? "bg-card" : "bg-muted/20", isSelected && SELECTED_ROW,
                  isHinted && "bg-accent/60 ring-1 ring-inset ring-primary/30",
                  arrived.current.has(row.id) && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 [animation-duration:var(--motion-normal)]")} data-start-here={isHinted ? "" : undefined}>
                  <span className="flex h-8 w-9 items-center justify-center"><Checkbox aria-label={`Select ${row.headline}`} checked={checked.has(row.id)} onCheckedChange={value => setChecked(current => { const next = new Set(current); if (value === true) next.add(row.id); else next.delete(row.id); return next; })} /></span>
                  <button type="button" className={cn("flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted", PRESS)} aria-pressed={status === "saved"}
                    aria-label={status === "saved" ? `Move ${row.headline} back to For you` : `Save ${row.headline} to Shortlist`} onClick={() => void triage([row.id], shortlistTarget)}>
                    <Star className={cn("h-4 w-4", status === "saved" && "fill-warning text-warning")} aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => { setPaneFade(true); open(row); }} aria-current={isSelected ? "true" : undefined} className="min-w-0 rounded-md px-1 py-0.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" data-testid={`row-inbox-${row.id}`}>
                    {/* One meta line (source, New, topic, time), the headline, then the snippet: at most one chip. */}
                    <span className="flex min-w-0 items-center gap-1.5 text-xs">
                      <span className={cn("min-w-0 truncate", unread ? "font-semibold text-foreground" : "text-muted-foreground")}>{row.source}</span>
                      {isNew(row, newSince, locallyRead) && <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground"><span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />New</span>}
                      {isHinted && <span className="shrink-0 rounded-full bg-card px-2 font-medium text-accent-foreground ring-1 ring-primary/20">Start here</span>}
                      <span className="flex-1" />
                      {chip && <span className={cn(ROW_CHIP, "hidden max-w-[9rem] sm:inline-block", ROW_TOOLS_COVER)}>{chip}</span>}
                      {returns
                        ? <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium text-warning", ROW_TOOLS_COVER)}><Clock className="h-3 w-3" aria-hidden="true" />{snoozeLabel(returns)}</span>
                        : <span className={cn("shrink-0 whitespace-nowrap tabular-nums", ROW_TOOLS_COVER, unread ? "font-semibold text-foreground" : "text-muted-foreground")}>{inboxTimeLabel(row)}</span>}
                    </span>
                    <span className={cn("mt-0.5 block truncate text-sm", unread ? "font-semibold" : "text-foreground/90")}>{row.headline}</span>
                    {!compact && snippet && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{snippet}</span>}
                  </button>
                  <div className={cn("absolute right-2 top-1.5 hidden items-center gap-0.5 rounded-full border border-border/70 bg-card p-0.5", ROW_TOOLS_SHOW)}>
                    <Button variant="ghost" size="icon" className={cn("h-8 w-8", PRESS)} aria-label={`Draft my take on ${row.headline}`} onClick={() => draft(row)}><Reply className="h-4 w-4" aria-hidden="true" /></Button>
                    {status === "dismissed"
                      ? <Button variant="ghost" size="icon" className={cn("h-8 w-8", PRESS)} aria-label={`Move ${row.headline} to For you`} onClick={() => void triage([row.id], "active")}><Inbox className="h-4 w-4" aria-hidden="true" /></Button>
                      : <Button variant="ghost" size="icon" className={cn("h-8 w-8", PRESS)} aria-label={`Mark ${row.headline} not relevant`} onClick={() => void triage([row.id], "dismissed")}><Archive className="h-4 w-4" aria-hidden="true" /></Button>}
                    {!unread && <Button variant="ghost" size="icon" className={cn("h-8 w-8", PRESS)} aria-label={`Mark ${row.headline} as unread`} onClick={() => void markUnread([row.id])}><Mail className="h-4 w-4" aria-hidden="true" /></Button>}
                    {snoozedFolder
                      ? <Button variant="ghost" size="icon" className={cn("h-8 w-8", PRESS)} aria-label={`Unsnooze ${row.headline}`} onClick={() => unsnooze([row.id])}><AlarmClock className="h-4 w-4" aria-hidden="true" /></Button>
                      : canSnooze && <SnoozeMenu label={`Snooze ${row.headline}`} onSnooze={until => snooze([row.id], until)}>
                        <Button variant="ghost" size="icon" className={cn("h-8 w-8", PRESS)} aria-label={`Snooze ${row.headline}`}><Clock className="h-4 w-4" aria-hidden="true" /></Button>
                      </SnoozeMenu>}
                  </div>
                </li>;
              })}</ul>}
              {showFirstRun && <SkeletonStoryRows key={rows.length} count={Math.max(1, 3 - rows.length)} />}
            </>
            : query || label ? <WorkspaceEmptyState vignette="search" title="Nothing here" body="Try another search or topic." />
            : folder === "inbox" && !sourcing ? <WorkspaceEmptyState vignette={WRITE_FIRST_EMPTY.vignette} title={WRITE_FIRST_EMPTY.title} body={WRITE_FIRST_EMPTY.body} testId="empty-inbox"
                action={<Button className={PILL_ACTION} onClick={() => composer.openBlank()}>Write a post</Button>} />
            : <WorkspaceEmptyState vignette={FOLDER_EMPTY[folder].vignette} title={FOLDER_EMPTY[folder].title} body={FOLDER_EMPTY[folder].body} testId={`empty-${folder}`}
                action={folder === "inbox"
                  ? <Button className={PILL_ACTION} onClick={() => void refresh.startRefresh()} disabled={refreshing}>{refreshing ? "Finding stories…" : "Find new stories"}</Button>
                  : <Button asChild variant="outline" className={cn(PILL_ACTION, "border-border")}><Link href={inboxHref()}>Back to For you</Link></Button>}
                secondary={folder === "inbox" ? <Button variant="ghost" className={QUIET_ACTION} onClick={() => composer.openBlank()}>Write from your idea</Button> : undefined} />}
        </div>
      </section>

      <section aria-label="Reading pane" className={cn("min-h-0 min-w-0 flex-1 flex-col", split && "lg:flex", readingOpen ? "flex" : "hidden")}>
        {showSignals ? (selectedSignal ? <SignalPane trend={selectedSignal} split={split} onBack={() => setReadingOpen(false)} onStories={() => navigate(inboxHref({ folder: "inbox", tab: "stories", label: selectedSignal.topic }))}
            onDraft={() => { const links = new Set(selectedSignal.articles.map(article => article.link)); const story = (list.data ?? []).find(item => links.has(item.articleUrl)); if (story) composer.openForStory(sourceOf(story), false); else composer.openBlank(selectedSignal.topic); }} />
          : signals.length ? <EmptyPane /> : null)
          : selected ? <StoryPane row={selected} status={status} split={split} fade={paneFade} compose={composer.inlineFor(selected.id)} onBack={() => setReadingOpen(false)} onDraft={() => draft(selected)}
              startHere={selected.id === hinted ? { onDismiss: () => setHintId(null) } : undefined}
              onShortlist={() => void triage([selected.id], shortlistTarget)} onDismiss={() => void triage([selected.id], "dismissed")} onRestore={() => void triage([selected.id], "active")}
              read={Boolean(selected.readAt || locallyRead.has(selected.id))} onMarkUnread={() => void markUnread([selected.id])}
              snooze={canSnooze ? { until: snoozedFolder ? snoozedUntil(selected) : null, menuOpen: snoozeMenuOpen, onMenuOpenChange: setSnoozeMenuOpen,
                onSnooze: until => snooze([selected.id], until), onUnsnooze: () => unsnooze([selected.id]) } : undefined} />
          : rows.length ? <EmptyPane /> : showFirstRun ? <WorkspaceEmptyState vignette="reading" title="First stories on the way" body="Open one when it arrives to see why it fits you." className="m-auto" /> : null}
      </section>
      <DismissReasonDialog story={whyFor} onClose={() => setWhyFor(null)} />
      {folder === "inbox" && <CalibrationDialog open={tuning} onOpenChange={setTuning} />}
    </main>
  );
}

function SnoozeMenu({ label, open, onOpenChange, onSnooze, children }: Readonly<{
  label: string; open?: boolean; onOpenChange?: (open: boolean) => void; onSnooze: (until: Date) => void; children: ReactNode;
}>) {
  const [picking, setPicking] = useState(false);
  const now = new Date();
  return <>
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64" aria-label={label}>
        <DropdownMenuLabel>Snooze until…</DropdownMenuLabel>
        {snoozePresets(now).map(preset => <DropdownMenuItem key={preset.id} onSelect={() => onSnooze(preset.until)} data-testid={`snooze-${preset.id}`}>
          {preset.label}<span className="ml-auto pl-4 text-xs text-muted-foreground">{snoozeLabel(preset.until, now)}</span>
        </DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setPicking(true)} data-testid="snooze-pick"><CalendarClock className="mr-2 h-4 w-4" aria-hidden="true" />Pick date & time…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <SnoozePicker open={picking} onOpenChange={setPicking} onSnooze={until => { setPicking(false); onSnooze(until); }} />
  </>;
}

function SnoozePicker({ open, onOpenChange, onSnooze }: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; onSnooze: (until: Date) => void }>) {
  const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [value, setValue] = useState(() => local(snoozePresets()[0].until));
  useEffect(() => { if (open) setValue(local(snoozePresets()[0].until)); }, [open]);
  const until = new Date(value);
  const delay = until.getTime() - Date.now();
  const valid = Number.isFinite(delay) && delay > 60_000 && delay <= SNOOZE_MAX_DAYS * 86_400_000;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Snooze until</DialogTitle><DialogDescription>The story leaves For you and comes back at this time ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</DialogDescription></DialogHeader>
        <label className="block text-sm font-medium">Return on
          <input type="datetime-local" value={value} min={local(new Date())} onChange={event => setValue(event.target.value)} className="mt-1 block h-10 w-full rounded-md border px-3" data-testid="input-snooze-until" />
        </label>
        {!valid && <p className="text-xs text-destructive">Choose a time between a minute and {SNOOZE_MAX_DAYS} days from now.</p>}
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={!valid} onClick={() => onSnooze(until)}>Snooze</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** First run: one calm line over the stand-in rows, with the real count once the refresh reports one. */
function FirstRunLine({ found }: Readonly<{ found: number }>) {
  return <p role="status" className="flex min-h-12 items-center gap-2.5 border-b border-border/70 bg-accent/50 px-4 py-2.5 text-sm" data-testid="inbox-finding-first">
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border/70 bg-card text-accent-foreground" aria-hidden="true"><Newspaper className="h-3.5 w-3.5" /></span>
    <span className="min-w-0 flex-1 font-heading font-medium">Reading today’s news in your field…</span>
    {found > 0 && <span className="shrink-0 text-xs text-muted-foreground">{found === 1 ? "1 story so far" : `${found} stories so far`}</span>}
  </p>;
}

/**
 * Stand-ins shaped like story rows. Each set shimmers for 3 seconds (1.5 s twice) when it appears, which is when
 * the first run starts or a story arrives, then holds still. Reduced motion turns the shimmer off.
 */
function SkeletonStoryRows({ count }: Readonly<{ count: number }>) {
  const shimmer = { animationDuration: "1.5s", animationIterationCount: 2 };
  return <ul aria-hidden="true" data-testid="first-run-skeletons">{Array.from({ length: count }, (_, index) =>
    <li key={index} className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-start gap-x-1 border-b border-border/70 py-2.5 pl-1 pr-3">
      <span className="flex h-8 w-9 items-center justify-center"><span className="h-4 w-4 rounded border border-border" /></span>
      <span className="flex h-8 w-8 items-center justify-center"><Star className="h-4 w-4 text-muted-foreground/30" /></span>
      <span className="space-y-2 px-1 py-1">
        <Skeleton className="h-2.5 w-1/3 motion-reduce:animate-none" style={shimmer} />
        <Skeleton className="h-3.5 w-4/5 motion-reduce:animate-none" style={shimmer} />
        <Skeleton className="h-2.5 w-2/3 motion-reduce:animate-none" style={shimmer} />
      </span>
    </li>)}</ul>;
}

function EmptyPane() {
  return <WorkspaceEmptyState vignette="reading" title="Pick something worth saying" body="Open a story to see why it fits you, then draft your take." className="m-auto"
    secondary={<p className="mt-1 text-xs text-muted-foreground"><kbd className="rounded border px-1 font-mono text-xs">j</kbd> / <kbd className="rounded border px-1 font-mono text-xs">k</kbd> move · <kbd className="rounded border px-1 font-mono text-xs">r</kbd> draft · <kbd className="rounded border px-1 font-mono text-xs">?</kbd> shortcuts</p>} />;
}

interface StoryDetail { summary: string | null; keyFacts: string[]; basis: "article" | "excerpt" | "unreadable" }

interface PaneSnooze { until: Date | null; menuOpen: boolean; onMenuOpenChange: (open: boolean) => void; onSnooze: (until: Date) => void; onUnsnooze: () => void }

function StoryPane({ row, status, split, compose, onBack, onDraft, onShortlist, onDismiss, onRestore, read, onMarkUnread, snooze, startHere, fade = true }: Readonly<{
  row: InboxRow; status: InboxStatus; split: boolean; compose?: Compose; onBack: () => void; onDraft: () => void; onShortlist: () => void; onDismiss: () => void; onRestore: () => void;
  read: boolean; onMarkUnread: () => void; snooze?: PaneSnooze; startHere?: { onDismiss: () => void }; fade?: boolean;
}>) {
  const hintId = `start-here-${row.id}`;
  const why = relevanceSummary(row);
  const keywords = row.matchedKeywords ?? [];
  // The article's own opening and figures (user testing: the page showed only a headline).
  const detail = useQuery<StoryDetail>({
    queryKey: ["story-detail", row.id],
    queryFn: async ({ signal }) => (await apiRequest("GET", `/api/inbox/${encodeURIComponent(row.id)}/detail`, undefined, { signal })).json(),
    staleTime: 10 * 60_000, retry: false,
  });
  const summary = row.summary?.trim() || detail.data?.summary || null;
  return <>
    <div className={PANE_HEADER} aria-label="Story actions">
      <Button variant="ghost" size="icon" className={cn(split && "lg:hidden")} aria-label="Back to list" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" className={PRESS} aria-pressed={status === "saved"} aria-label={status === "saved" ? "Move back to For you" : "Save to Shortlist"} onClick={onShortlist}>
        <Star className={cn("h-4 w-4", status === "saved" && "fill-warning text-warning")} aria-hidden="true" />
      </Button>
      {status === "dismissed"
        ? <Button variant="ghost" size="icon" className={PRESS} aria-label="Move to For you" onClick={onRestore}><Inbox className="h-4 w-4" aria-hidden="true" /></Button>
        : <Button variant="ghost" size="icon" className={PRESS} aria-label="Mark not relevant" onClick={onDismiss}><Archive className="h-4 w-4" aria-hidden="true" /></Button>}
      {snooze && <SnoozeMenu label="Snooze" open={snooze.menuOpen} onOpenChange={snooze.onMenuOpenChange} onSnooze={snooze.onSnooze}>
        <Button variant="ghost" size="icon" className={PRESS} aria-label={snooze.until ? "Change snooze time" : "Snooze"} title="Snooze (b)"><Clock className="h-4 w-4" aria-hidden="true" /></Button>
      </SnoozeMenu>}
      {read && <Button variant="ghost" size="icon" className={PRESS} aria-label="Mark as unread" title="Mark as unread (Shift+U)" onClick={onMarkUnread}><Mail className="h-4 w-4" aria-hidden="true" /></Button>}
      <a href={row.articleUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" data-testid={`link-article-${row.id}`}>
        Open original<span className="sr-only"> (opens in a new tab)</span><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
    <article className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
      {snooze?.until && <p role="status" className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
        <Clock className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span className="flex-1">Snoozed until <span className="font-semibold">{snoozeLabel(snooze.until)}</span>. It returns to For you then.</span>
        <Button size="sm" variant="outline" onClick={snooze.onUnsnooze} data-testid="button-unsnooze">Unsnooze</Button>
      </p>}
      {/* The story's text fades in (120ms) when a different story opens; the actions below stay put and keep focus. */}
      <div key={row.id} className={fade ? FADE_IN : undefined}>
      <h2 className="break-words font-heading text-xl font-semibold leading-snug tracking-tight" data-testid={`text-headline-${row.id}`}>{row.headline}</h2>
      {/* One meta line: source, date and the topic it matched (the other matched topics are in "Why you're seeing this"). */}
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{row.source}</span><span aria-hidden="true">·</span><span>{articleDateLabel(row)}</span>
        {keywords[0] && <span className={ROW_CHIP} title={keywords.length > 1 ? keywords.join(", ") : undefined}>{keywords[0]}</span>}
      </p>
      {summary && <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90" data-testid={`text-summary-${row.id}`}>{summary}</p>}
      {!summary && detail.isLoading && <p role="status" className="mt-4 text-sm text-muted-foreground">Reading the article…</p>}
      {!summary && !detail.isLoading && <p className="mt-4 text-sm text-muted-foreground">We couldn't read this article here (it may be paywalled or blocked). Open the original to read it.</p>}
      {(detail.data?.keyFacts.length ?? 0) > 0 && <section className="mt-4" aria-label="Key facts" data-testid={`key-facts-${row.id}`}>
        <h3 className="text-sm font-semibold">Key facts</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground/90">{detail.data!.keyFacts.map(fact => <li key={fact}>{fact}</li>)}</ul>
        <p className="mt-1 text-xs text-muted-foreground">Quoted from the article{detail.data!.basis === "excerpt" ? "'s feed summary" : ""}. Check them in the original before you post.</p>
      </section>}
      {why && <p className="mt-4 rounded-card border border-border/70 bg-muted/40 px-4 py-3 text-sm text-muted-foreground"><span className="font-medium text-foreground">Why you’re seeing this:</span> {why}</p>}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {/* Stays in place while a draft is open, so the row never shifts under the cursor (user testing). */}
        <Button onClick={onDraft} variant={compose ? "secondary" : "default"} className={cn(PILL_ACTION, startHere && "ring-2 ring-primary/25 ring-offset-2 ring-offset-card")}
          aria-describedby={startHere ? hintId : undefined} data-testid={`button-generate-${row.id}`}><Reply className="mr-1 h-4 w-4" aria-hidden="true" />{compose ? "Continue your draft" : "Draft my take"}</Button>
        {status !== "saved" && <Button variant="outline" className="rounded-full border-border" onClick={onShortlist}><Star className="mr-1 h-4 w-4" aria-hidden="true" />Save to Shortlist</Button>}
        {status === "dismissed"
          ? <Button variant="outline" className="rounded-full border-border" onClick={onRestore}><Inbox className="mr-1 h-4 w-4" aria-hidden="true" />Move to For you</Button>
          : <Button variant="outline" className="rounded-full border-border" onClick={onDismiss}><Archive className="mr-1 h-4 w-4" aria-hidden="true" />Not relevant</Button>}
      </div>
      {/* Shown once, for a brand-new account's first story: the path to a first post is this one click. */}
      {startHere && <div className="mt-3 flex max-w-md items-center gap-2 rounded-card border border-primary/15 bg-accent py-1.5 pl-3 pr-1 text-xs text-accent-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 duration-normal ease-out" data-testid="hint-start-here">
        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <p id={hintId} className="min-w-0 flex-1"><span className="font-semibold">Start here.</span> Pundit drafts your take; nothing posts until you approve it.</p>
        <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 rounded-full text-accent-foreground hover:bg-card/70" aria-label="Dismiss the Start here tip" onClick={startHere.onDismiss}><X className="h-3.5 w-3.5" aria-hidden="true" /></Button>
      </div>}
      {compose && <InlineCompose compose={compose} />}
    </article>
  </>;
}

/** One example per story: the same article syndicated under two links showed twice (user testing). */
function uniqueArticles<T extends { link: string; title: string }>(articles: readonly T[]): T[] {
  const seen = new Set<string>();
  return articles.filter(article => {
    const key = article.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || article.link;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function SignalPane({ trend, split, onBack, onStories, onDraft }: Readonly<{ trend: PersonalTrend; split: boolean; onBack: () => void; onStories: () => void; onDraft: () => void }>) {
  return <>
    <div className={PANE_HEADER}>
      <Button variant="ghost" size="icon" className={cn(split && "lg:hidden")} aria-label="Back to list" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" /></Button>
      <span className="ml-1 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><TrendingUp className="h-4 w-4" aria-hidden="true" />Signal from your sources</span>
    </div>
    <article key={trend.topic} className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7", FADE_IN)}>
      <h2 className="break-words font-heading text-xl font-semibold leading-snug tracking-tight">{topicName(trend.topic)}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{velocityLabel(trend)}</p>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-sm">
        {([["This week", trend.count], ["Previous week", trend.previousCount], ["Known sources", trend.sourceCount]] as const).map(([name, value]) =>
          <div key={name} className="rounded-card border border-border/70 p-3"><dt className="text-xs text-muted-foreground">{name}</dt><dd className="text-xl font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      {trend.articles.length > 0 && <section className="mt-4" aria-label="Example articles">
        <h3 className="text-sm font-semibold">Example articles</h3>
        <ul className="mt-1">{uniqueArticles(trend.articles).map(article => <li key={article.link}><a className="flex min-h-9 items-center break-words py-1 text-sm underline" href={article.link} target="_blank" rel="noopener noreferrer">{article.title}<span className="sr-only"> (opens in a new tab)</span></a></li>)}</ul>
      </section>}
      <p className="mt-4 rounded-card border border-border/70 bg-muted/40 px-4 py-3 text-xs text-muted-foreground">More of your sources are writing about this than last week, so it may be a good moment to post about it. Counted from stories found for you{trend.coverage.partial ? " (some days are missing)" : ""}; a rise can also come from sources you added recently.</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button className={PILL_ACTION} onClick={onDraft}><Reply className="mr-1 h-4 w-4" aria-hidden="true" />Draft a post on this</Button>
        <Button variant="outline" className="rounded-full border-border" onClick={onStories}>Show matching stories</Button>
      </div>
    </article>
  </>;
}
