import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, Archive, CalendarClock, CalendarDays, ChevronRight, Clock, Eye, FileText, Inbox, Lightbulb, Linkedin, ListTodo, Menu, MoreHorizontal, Pencil, PenLine, Rss, Send, Sparkles, Star, StickyNote, Tag, Trash2, X,
} from "lucide-react";
import { useIsSignedIn } from "@/lib/dev-auth";
import { ComposerProvider, useComposer } from "@/components/inbox/composer";
import { HelpButton } from "@/components/help-panel";
import { SourcesManagerContent } from "@/components/dashboard/sources-manager";
import { ShellSearch } from "@/components/inbox/shell-search";
import { SavedSearchesNav } from "@/components/inbox/saved-searches-nav";
import { PlanPanel } from "@/components/inbox/plan-panel";
import { QuickSettingsPanel } from "@/components/inbox/quick-settings-panel";
import { InputsPanel } from "@/components/inbox/inputs-panel";
import { WatchAlertsList } from "@/components/inbox/watch-alerts";
import { WorkspaceAccountMenu } from "@/components/inbox/workspace-account-menu";
import { PANEL_IN, PANEL_OUT, prefersReducedMotion, PRESS, SELECTED_NAV } from "@/components/inbox/shell-styles";
import { watchAlertsQuery } from "@/lib/moments-queries";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ToastAction } from "@/components/ui/toast";
import { usePostRows } from "@/hooks/use-post-rows";
import { useToast } from "@/hooks/use-toast";
import { ignoreInboxShortcut, INBOX_SHORTCUTS } from "@/lib/inbox-shortcuts";
import { inboxStatusQuery, LINKEDIN_STATUS_KEY, linkedInPostingState, type LinkedInConnectionStatus } from "@/lib/inbox-queries";
import { postCounts } from "@/lib/post-folders";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { inboxHref, parseInboxLocation, topicLabels, withoutLessAbout, type InboxFolder } from "@shared/inbox-view";
import { FEED_PREFERENCES_KEY } from "@/lib/inbox-feedback";
import type { FeedPreferencesView } from "@shared/schema";
import type { UserNote, UserProfile } from "@shared/schema";

type Connector = "plan" | "watchlist" | "settings" | "notes" | "linkedin" | "sources";
type RailConnector = "plan" | "watchlist" | "notes" | "sources";
type OpenPanel = (panel: Connector, opener?: HTMLElement | null) => void;
interface InboxShellContextValue { query: string; setQuery: (query: string) => void; openShortcuts: () => void }
const InboxShellContext = createContext<InboxShellContextValue>({ query: "", setQuery: () => {}, openShortcuts: () => {} });
export const useInboxShell = () => useContext(InboxShellContext);

const isInboxPath = (path: string) => path === "/dashboard" || path === "/dashboard/discover";
const accountButton = () => document.querySelector<HTMLElement>('[data-testid="button-navbar-account"]');
const focusPanel = (panel: Connector) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="panel-connector-${panel}"]`)?.focus());

/** Gmail-style workspace frame: search bar, folders, topics and a side panel around every signed-in page. */
export function InboxShell({ children }: Readonly<{ children: ReactNode }>) {
  const [panel, setPanel] = useState<Connector | null>(null);
  // A panel closed by the person fades out (150ms) before it unmounts; it takes no input meanwhile.
  const [leaving, setLeaving] = useState<Connector | null>(null);
  const current = useRef(panel);
  current.current = panel;
  // Closing a panel returns focus to whatever opened it (a rail button, the account menu or the folder menu).
  const opener = useRef<HTMLElement | null>(null);
  const openPanel = useCallback<OpenPanel>((next, from) => {
    opener.current = from ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
    setLeaving(null);
    setPanel(next);
  }, []);
  // Leaving the page closes the panel at once.
  const clearPanel = useCallback(() => { setLeaving(null); setPanel(null); }, []);
  const closePanel = useCallback(() => {
    if (current.current && !prefersReducedMotion()) setLeaving(current.current);
    setPanel(null);
    if (opener.current?.isConnected) opener.current.focus();
    opener.current = null;
  }, []);
  const left = useCallback(() => setLeaving(null), []);
  return (
    <ComposerProvider onConnectLinkedIn={() => openPanel("linkedin")} sidePanelOpen={panel !== null}>
      <ShellFrame panel={panel} leaving={leaving} onLeft={left} openPanel={openPanel} closePanel={closePanel} clearPanel={clearPanel}>{children}</ShellFrame>
    </ComposerProvider>
  );
}

function ShellFrame({ children, panel, leaving, onLeft, openPanel, closePanel, clearPanel }: Readonly<{
  children: ReactNode; panel: Connector | null; leaving: Connector | null; onLeft: () => void; openPanel: OpenPanel; closePanel: () => void; clearPanel: () => void;
}>) {
  const [location] = useLocation();
  const search = useSearch();
  const signedIn = useIsSignedIn();
  const composer = useComposer();
  const [query, setQuery] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const sheetPanel = useRef<RailConnector | null>(null);
  const composeRef = useRef(composer.openBlank);
  composeRef.current = composer.openBlank;
  const openCompose = () => composeRef.current();
  useEffect(() => { setNavOpen(false); }, [location, search]);
  // A side panel belongs to the page it was opened on (user testing: Quick settings stayed open over Settings).
  useEffect(() => { clearPanel(); }, [location, clearPanel]);

  // Capture phase: the Inbox owns "?" (Gmail's shortcut list) ahead of Help's bubbling listener.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (ignoreInboxShortcut(event)) return;
      if (event.key === "c") { event.preventDefault(); composeRef.current(); }
      else if (event.key === "/") { event.preventDefault(); searchRef.current?.focus(); }
      else if (event.key === "?") { event.preventDefault(); setShortcutsOpen(true); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const context = useMemo(() => ({ query, setQuery, openShortcuts: () => setShortcutsOpen(true) }), [query]);
  const togglePanel = (next: Connector, from: HTMLElement) => { if (panel === next) closePanel(); else openPanel(next, from); };

  return (
    <InboxShellContext.Provider value={context}>
      <div className="flex h-full min-h-0 w-full flex-col overflow-clip bg-background text-foreground" data-clarity-mask="True">
        <header className="flex h-16 shrink-0 items-center gap-2 px-2 sm:px-3" aria-label="Workspace">
          <Button ref={menuRef} variant="ghost" size="icon" className="shrink-0 lg:hidden" aria-label="Open folders" onClick={() => setNavOpen(true)}><Menu className="h-5 w-5" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" className="hidden shrink-0 lg:inline-flex" aria-label={navCollapsed ? "Expand folders" : "Collapse folders"} aria-pressed={navCollapsed} onClick={() => setNavCollapsed(value => !value)}><Menu className="h-5 w-5" aria-hidden="true" /></Button>
          <Link href="/dashboard" className="flex shrink-0 items-center gap-2 pr-2 lg:w-44" aria-label="TheSocialPundit Inbox" data-testid="link-navbar-logo">
            <img src="/logo-mark.png" alt="" className="h-7 w-7 rounded-md" aria-hidden="true" />
            <span className="hidden font-semibold text-foreground sm:inline">TheSocialPundit</span>
          </Link>
          <ShellSearch query={query} setQuery={setQuery} inputRef={searchRef} />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <PostingStatusChip signedIn={signedIn} onOpen={event => openPanel("linkedin", event.currentTarget)} />
            <HelpButton iconOnly />
            <WorkspaceAccountMenu onOpenPanel={next => openPanel(next, accountButton())} />
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className={cn("hidden shrink-0 overflow-y-auto lg:block", navCollapsed ? "w-[4.5rem]" : "w-60")}>
            <InboxNav collapsed={navCollapsed} location={location} search={search} signedIn={signedIn} onCompose={openCompose} onWriteAbout={topic => composer.openTopic(topic)} />
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-clip border-t border-border/70 bg-card lg:mb-2 lg:rounded-card lg:border" id="workspace-content">{children}</div>
          {/* Keyed by panel: switching panels slides the new one in; closing keeps the same element so it can fade out. */}
          {(panel ?? leaving) && <ConnectorPanel key={panel ?? leaving} panel={(panel ?? leaving)!} leaving={!panel} onLeft={onLeft} onClose={closePanel} />}
          <ConnectorRail panel={panel} onToggle={togglePanel} />
        </div>
        {/* User testing: this button covered toggles, links and post text on almost every screen.
            It now stays out of the way of compose windows, side panels, Settings and open dialogs. */}
        {!composer.floating && !panel && !location.startsWith("/dashboard/settings") &&
          <Button onClick={openCompose} className="fixed bottom-5 right-5 z-20 h-14 w-14 rounded-full p-0 shadow-lg lg:hidden [body[data-scroll-locked]_&]:hidden" aria-label="Compose a LinkedIn post" title="Compose a LinkedIn post" data-testid="button-inbox-compose-mobile">
            <Pencil className="h-5 w-5" aria-hidden="true" />
          </Button>}
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-72 overflow-y-auto p-0"
          onCloseAutoFocus={event => {
            const chosen = sheetPanel.current;
            sheetPanel.current = null;
            if (chosen) { event.preventDefault(); focusPanel(chosen); }
          }}>
          <SheetHeader className="sr-only"><SheetTitle>Folders</SheetTitle><SheetDescription>Inbox folders, topics and tools.</SheetDescription></SheetHeader>
          <InboxNav collapsed={false} location={location} search={search} signedIn={signedIn} onCompose={() => { setNavOpen(false); openCompose(); }}
            onWriteAbout={topic => { setNavOpen(false); composer.openTopic(topic); }}
            onOpenTool={tool => { sheetPanel.current = tool; setNavOpen(false); openPanel(tool, menuRef.current); }} />
        </SheetContent>
      </Sheet>
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>Shortcuts work in the Inbox when you are not typing.</DialogDescription></DialogHeader>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {INBOX_SHORTCUTS.map(([key, action]) => <div key={key} className="flex items-center justify-between gap-3 border-b pb-2 text-sm"><dt>{action}</dt><dd><kbd className="rounded border border-b-2 bg-muted px-1.5 py-0.5 font-mono text-xs">{key}</kbd></dd></div>)}
          </dl>
        </DialogContent>
      </Dialog>
    </InboxShellContext.Provider>
  );
}

const NAV_MORE_KEY = "tsp:inbox-nav:more-open";
const NAV_TOPICS_KEY = "tsp:inbox-nav:topics-open";
const readFlag = (key: string) => { try { return window.localStorage.getItem(key) === "1"; } catch { return false; } };
const writeFlag = (key: string, value: boolean) => { try { window.localStorage.setItem(key, value ? "1" : "0"); } catch { /* Preference only. */ } };

/** A nav disclosure remembered in this browser; it also opens while one of its items is the current page. */
function useNavDisclosure(key: string, holdsCurrent: boolean) {
  const [open, setOpen] = useState(() => holdsCurrent || readFlag(key));
  useEffect(() => { if (holdsCurrent) setOpen(true); }, [holdsCurrent]);
  const toggle = () => { setOpen(!open); writeFlag(key, !open); };
  return [open, toggle] as const;
}

interface NavFolder { label: string; href: string; icon: typeof Inbox; count?: number; countLabel?: string; strong?: boolean; active: boolean }

function InboxNav({ collapsed, location, search, signedIn, onCompose, onWriteAbout, onOpenTool }: Readonly<{
  collapsed: boolean; location: string; search: string; signedIn: boolean; onCompose: () => void; onWriteAbout: (topic: string) => void; onOpenTool?: (tool: RailConnector) => void;
}>) {
  const profile = useQuery<UserProfile>({ queryKey: ["/api/profile"], enabled: signedIn });
  const active = useQuery(inboxStatusQuery("active", signedIn));
  const saved = useQuery(inboxStatusQuery("saved", signedIn));
  const { rows: posts } = usePostRows(signedIn);
  const postCount = postCounts(posts);
  const unread = (active.data ?? []).filter(item => item.status === "active" && !item.readAt).length;
  const current = isInboxPath(location) ? parseInboxLocation(search) : null;
  const learned = useQuery<FeedPreferencesView>({ queryKey: FEED_PREFERENCES_KEY, enabled: signedIn, staleTime: 60_000 });
  const labels = withoutLessAbout(topicLabels(profile.data?.keywords), learned.data?.keywordAdjustments);
  const at = (folder: InboxFolder) => current?.folder === folder && !current.news;
  const primary: NavFolder[] = [
    // The side menu counts unread stories; the list header counts all of them (user testing: 188 vs 192).
    { label: "For you", href: inboxHref(), icon: Inbox, count: unread, countLabel: `${unread} unread`, strong: unread > 0, active: at("inbox") && !current?.label },
    { label: "Ideas", href: inboxHref({ folder: "ideas" }), icon: Lightbulb, active: at("ideas") },
    { label: "Shortlist", href: inboxHref({ folder: "shortlist" }), icon: Star, count: saved.data?.length, active: at("shortlist") },
    { label: "Drafts", href: inboxHref({ folder: "drafts" }), icon: FileText, count: postCount.drafts, active: at("drafts") },
    // Like Gmail's Outbox: only shown while something needs checking, and never folded away under More.
    ...(postCount.outbox || at("outbox") ? [{ label: "Outbox", href: inboxHref({ folder: "outbox" }), icon: AlertTriangle, count: postCount.outbox, strong: postCount.outbox > 0, active: at("outbox") }] : []),
    { label: "Calendar", href: "/dashboard/calendar", icon: CalendarDays, active: location === "/dashboard/calendar" },
  ];
  const more: NavFolder[] = [
    { label: "Snoozed", href: inboxHref({ folder: "snoozed" }), icon: Clock, active: at("snoozed") },
    { label: "Scheduled", href: inboxHref({ folder: "scheduled" }), icon: CalendarClock, count: postCount.scheduled, active: at("scheduled") },
    { label: "Posted", href: inboxHref({ folder: "posted" }), icon: Send, active: at("posted") },
    { label: "Not relevant", href: inboxHref({ folder: "dismissed" }), icon: Archive, active: at("dismissed") },
  ];
  const [moreOpen, toggleMore] = useNavDisclosure(NAV_MORE_KEY, more.some(folder => folder.active));
  const [topicsOpen, toggleTopics] = useNavDisclosure(NAV_TOPICS_KEY, Boolean(current?.label && !current.news));
  const moreId = useId();
  const topicsId = useId();
  const item = "flex h-9 w-full items-center gap-3 pr-3 text-sm text-foreground/90 transition-colors duration-fast ease-out hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring";
  const shape = collapsed ? "justify-center rounded-md px-0" : "rounded-r-full pl-6";
  const quietToggle = "flex h-8 w-full items-center gap-2 rounded-r-full pl-6 pr-3 text-xs font-medium text-muted-foreground transition-colors duration-fast ease-out hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring";
  const folderLink = (folder: NavFolder) => {
    const countLabel = folder.countLabel ?? `${folder.count} posts`;
    return <li key={folder.label}>
      <Link href={folder.href} className={cn(item, shape, folder.active && SELECTED_NAV)} aria-current={folder.active ? "page" : undefined}
        aria-label={collapsed ? (folder.count ? `${folder.label}, ${countLabel}` : folder.label) : undefined} title={collapsed ? folder.label : undefined}
        data-testid={`nav-folder-${folder.label.toLowerCase().replace(/\s+/g, "-")}`}>
        <folder.icon className={cn("h-4 w-4 shrink-0", folder.active ? "text-accent-foreground" : "text-muted-foreground")} aria-hidden="true" />
        {!collapsed && <><span className={cn("flex-1 truncate", folder.strong && "font-semibold text-foreground")}>{folder.label}</span>
          {!!folder.count && <span className="text-xs tabular-nums text-muted-foreground" title={countLabel} aria-label={countLabel}>{folder.count}</span>}</>}
      </Link>
    </li>;
  };
  return (
    <nav aria-label="Folders" className="flex min-h-full flex-col gap-0.5 py-2 pr-2">
      <div className="px-3 pb-3">
        <Button onClick={onCompose} className={cn("h-11 gap-2.5 rounded-full shadow-none", collapsed ? "w-11 px-0" : "px-6")} aria-label="Compose a LinkedIn post" data-testid="button-inbox-compose">
          <Pencil className="h-4 w-4" aria-hidden="true" />{!collapsed && <span>Compose</span>}
        </Button>
      </div>
      <ul className="space-y-0.5">{primary.map(folderLink)}</ul>
      {/* Folders you visit less often stay one click away (user testing: "too crowded"). */}
      <button type="button" onClick={toggleMore} aria-expanded={moreOpen} aria-controls={moreId} data-testid="nav-more"
        aria-label={collapsed ? "More folders" : undefined} title={collapsed ? "More folders" : undefined}
        className={cn(item, shape, "text-muted-foreground")}>
        {collapsed ? <MoreHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
          : <ChevronRight className={cn("h-4 w-4 shrink-0 transition-transform duration-normal ease-out motion-reduce:transition-none", moreOpen && "rotate-90")} aria-hidden="true" />}
        {!collapsed && <span className="flex-1 text-left">More</span>}
      </button>
      <ul id={moreId} hidden={!moreOpen} className="space-y-0.5">{more.map(folderLink)}</ul>
      <SavedSearchesNav collapsed={collapsed} currentSavedId={current?.saved ?? null} itemClassName={item} />
      {!collapsed && <div className="mt-3">
        <button type="button" onClick={toggleTopics} aria-expanded={topicsOpen} aria-controls={topicsId} className={quietToggle} data-testid="nav-topics">
          <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform duration-normal ease-out motion-reduce:transition-none", topicsOpen && "rotate-90")} aria-hidden="true" />
          <span className="flex-1 text-left">Topics</span>
        </button>
        <div id={topicsId} hidden={!topicsOpen}>
          {labels.length > 0 && <ul className="space-y-0.5" aria-label="Topics">{labels.map(label => {
            const selected = current?.label === label && !current.news;
            return <li key={label} className="group relative"><Link href={inboxHref({ folder: "inbox", tab: "stories", label })} className={cn(item, "rounded-r-full pl-6 pr-9", selected && SELECTED_NAV)} aria-current={selected ? "page" : undefined}>
              <Tag className={cn("h-3.5 w-3.5 shrink-0", selected ? "text-accent-foreground" : "text-muted-foreground")} aria-hidden="true" /><span className="truncate">{label}</span>
            </Link>
              {/* Write a post about this topic: Compose opens with related stories already looked up. */}
              <button type="button" onClick={() => onWriteAbout(label)} aria-label={`Write about ${label}`} title={`Write about ${label}`}
                className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                <PenLine className="h-3.5 w-3.5" aria-hidden="true" /></button></li>;
          })}</ul>}
          <Link href="/dashboard/settings?tab=content" className={cn(quietToggle, "font-normal")} data-testid="link-manage-topics">
            {labels.length ? "Manage topics" : "Add topics in Settings"}
          </Link>
        </div>
      </div>}
      {/* Phones have no side rail: its tools live here instead. */}
      {onOpenTool && <div className="mt-3 md:hidden">
        <p className="flex h-8 items-center pl-6 text-xs font-medium text-muted-foreground">Tools</p>
        <ul className="space-y-0.5">{RAIL.map(entry => <li key={entry.id}>
          <button type="button" onClick={() => onOpenTool(entry.id)} className={cn(item, "rounded-r-full pl-6")} data-testid={`nav-tool-${entry.id}`}>
            <entry.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{entry.label}</span>
          </button>
        </li>)}</ul>
      </div>}
    </nav>
  );
}

/**
 * Shown only when something needs you: posts waiting in Outbox (amber), or LinkedIn not connected.
 * A working connection needs no badge; it is in the account menu.
 */
function PostingStatusChip({ signedIn, onOpen }: Readonly<{ signedIn: boolean; onOpen: (event: ReactMouseEvent<HTMLButtonElement>) => void }>) {
  const status = useQuery<LinkedInConnectionStatus>({ queryKey: LINKEDIN_STATUS_KEY, enabled: signedIn, staleTime: 30_000 });
  const state = linkedInPostingState(status.data);
  const { rows: posts } = usePostRows(signedIn);
  const outbox = postCounts(posts).outbox;
  const [, navigate] = useLocation();
  // User testing: a post stuck for 11 days while this chip stayed green. Outbox wins over everything else.
  if (outbox > 0) return (
    <button type="button" onClick={() => navigate(inboxHref({ folder: "outbox" }))} className="hidden h-9 items-center gap-2 rounded-full border border-warning/40 bg-warning-subtle px-3 text-xs font-medium hover:bg-muted md:inline-flex" data-testid="button-linkedin-status">
      <span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />
      {outbox === 1 ? "1 post needs a look" : `${outbox} posts need a look`}
    </button>
  );
  if (state !== "disconnected" && state !== "attention") return null;
  return (
    <Button variant="outline" onClick={onOpen} className="hidden h-9 rounded-full border-border px-3 text-xs md:inline-flex" data-testid="button-linkedin-status">
      <Linkedin className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      {state === "attention" ? "Reconnect LinkedIn" : "Connect LinkedIn"}
    </Button>
  );
}

/** The side rail: one icon per panel, each named on hover and for screen readers. Calendar lives in the folders. */
const RAIL: Array<{ id: RailConnector; label: string; icon: typeof Inbox }> = [
  { id: "plan", label: "Plan", icon: ListTodo },
  { id: "watchlist", label: "Watchlist alerts", icon: Eye },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "sources", label: "Sources you follow", icon: Rss },
];

function ConnectorRail({ panel, onToggle }: Readonly<{ panel: Connector | null; onToggle: (panel: Connector, opener: HTMLElement) => void }>) {
  const signedIn = useIsSignedIn();
  const alerts = useQuery({ ...watchAlertsQuery(), enabled: signedIn, retry: false });
  const unseen = (alerts.data ?? []).filter(alert => !alert.seenAt).length;
  return (
    <aside aria-label="Side panels" className="hidden w-14 shrink-0 flex-col items-center gap-1 pt-1 md:flex">
      {RAIL.map(entry => {
        const badge = entry.id === "watchlist" && unseen > 0 ? unseen : 0;
        const label = badge ? `${entry.label}, ${badge} new` : entry.label;
        return <Button key={entry.id} variant="ghost" size="icon" aria-label={label} title={label} aria-pressed={panel === entry.id}
          className={cn("relative rounded-full text-muted-foreground hover:text-foreground", PRESS, panel === entry.id && "bg-accent text-accent-foreground")} onClick={event => onToggle(entry.id, event.currentTarget)} data-testid={`button-connector-${entry.id}`}>
          <entry.icon className="h-5 w-5" aria-hidden="true" />
          {badge > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-primary px-1 text-xs font-semibold leading-4 text-primary-foreground" aria-hidden="true">{badge > 9 ? "9+" : badge}</span>}
        </Button>;
      })}
    </aside>
  );
}

/** Stories that mention someone you watch; opening one shows it in For you. */
function WatchlistPanel({ onOpenStory }: Readonly<{ onOpenStory: (inboxItemId: string) => void }>) {
  const signedIn = useIsSignedIn();
  const alerts = useQuery({ ...watchAlertsQuery(), enabled: signedIn, retry: false });
  return <>
    <WatchAlertsList limit={20} onOpenStory={onOpenStory} />
    {alerts.isLoading ? <p className="text-xs text-muted-foreground">Loading alerts…</p>
      : alerts.isError ? <p role="alert" className="text-xs text-muted-foreground">Alerts could not be loaded.</p>
      : !alerts.data?.length && <p className="text-muted-foreground">No alerts yet. When a new story mentions a company, person or topic you watch, it shows up here.</p>}
    <Button asChild variant="outline" className="w-full rounded-full border-border"><Link href="/dashboard/settings?tab=notifications">Choose what to watch</Link></Button>
  </>;
}

function ConnectorPanel({ panel, leaving, onLeft, onClose }: Readonly<{ panel: Connector; leaving: boolean; onLeft: () => void; onClose: () => void }>) {
  const signedIn = useIsSignedIn();
  const [, navigate] = useLocation();
  const status = useQuery<LinkedInConnectionStatus>({ queryKey: LINKEDIN_STATUS_KEY, enabled: signedIn && panel === "linkedin", staleTime: 30_000 });
  const state = linkedInPostingState(status.data);
  const outbox = postCounts(usePostRows(signedIn && panel === "linkedin").rows).outbox;
  const title = { plan: "Plan", watchlist: "Watchlist alerts", settings: "Quick settings", linkedin: "LinkedIn connection", notes: "Notes", sources: "Sources you follow" }[panel];
  // The exit animation ends the panel; if it can't run (reduced motion, hidden tab), it goes after 200ms anyway.
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(onLeft, 200);
    return () => clearTimeout(timer);
  }, [leaving, onLeft]);
  return (
    // Focusable so the account menu and the phone folder menu can move focus into the panel they open.
    <aside aria-label={title} tabIndex={-1} aria-hidden={leaving || undefined} {...(leaving ? { inert: "" } : {})} onAnimationEnd={leaving ? event => { if (event.target === event.currentTarget) onLeft(); } : undefined}
      className={cn("mb-2 ml-2 flex w-80 shrink-0 flex-col overflow-hidden rounded-card border border-border/70 bg-card outline-none",
      // Beside the page it is a flat panel; on narrower windows it floats over the page, so it keeps an overlay's elevation.
      "max-xl:fixed max-xl:bottom-2 max-xl:right-14 max-xl:top-16 max-xl:z-30 max-xl:shadow-lg max-md:left-2 max-md:right-2 max-md:ml-0 max-md:w-auto",
      leaving ? PANEL_OUT : PANEL_IN)} data-testid={leaving ? undefined : `panel-connector-${panel}`}>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/70 pl-4 pr-1">
        <h2 className="font-heading text-sm font-semibold">{title}</h2>
        <Button variant="ghost" size="icon" aria-label={`Close ${title}`} onClick={onClose}><X className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        {panel === "linkedin" && <>
          <p className="font-semibold">{{ ready: "Posting is enabled.", attention: "Posting needs attention.", disconnected: "Posting is not connected.", unknown: "Checking your connection…" }[state]}</p>
          {outbox > 0 && <p className="rounded-card border border-warning/40 bg-warning-subtle px-3 py-2">
            {outbox === 1 ? "1 post" : `${outbox} posts`} in Outbox {outbox === 1 ? "needs" : "need"} a look. <Link href={inboxHref({ folder: "outbox" })} className="font-semibold text-primary hover:underline">Open Outbox</Link></p>}
          <p className="text-muted-foreground">{state === "ready"
            ? "Posts you publish from TheSocialPundit go to your connected LinkedIn profile. Nothing posts without your action."
            : status.data?.assessment?.reason || "Connect LinkedIn to post from TheSocialPundit. You can still read, save and write drafts without it."}</p>
          <Button asChild variant={state === "ready" ? "outline" : "default"} className={cn("w-full rounded-full", state === "ready" && "border-border")}><Link href="/dashboard/settings?tab=integrations">{state === "ready" ? "Manage connection" : "Connect LinkedIn"}</Link></Button>
          <p className="text-xs text-muted-foreground">Signing in with LinkedIn does not give permission to post. Reconnecting never posts automatically.</p>
        </>}
        {panel === "notes" && <NotesPanel />}
        {panel === "sources" && <>
          <SourcesManagerContent />
          {/* Newsletters and pages you save also add stories (this was the separate "More connectors" panel). */}
          <section aria-labelledby="sources-more-ways" className="space-y-3 border-t border-border/70 pt-4" data-testid="section-more-ways">
            <h3 id="sources-more-ways" className="font-heading font-semibold">More ways to add stories</h3>
            <InputsPanel />
          </section>
        </>}
        {panel === "plan" && <PlanPanel />}
        {panel === "watchlist" && <WatchlistPanel onOpenStory={id => navigate(`/dashboard?tab=stories&story=${encodeURIComponent(id)}`)} />}
        {panel === "settings" && <QuickSettingsPanel />}
      </div>
    </aside>
  );
}

const NOTES_KEY = ["/api/notes"] as const;
const NOTE_LIMIT = 1000;

/** Keep-style notes: your own experiences and results, inserted into a post or used for Help me write. */
function NotesPanel() {
  const signedIn = useIsSignedIn();
  const composer = useComposer();
  const { toast } = useToast();
  const notes = useQuery<UserNote[]>({ queryKey: NOTES_KEY, enabled: signedIn });
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const failed = (title: string) => (error: unknown) => toast({ title, description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
  const refresh = () => queryClient.invalidateQueries({ queryKey: NOTES_KEY });
  const create = useMutation({
    mutationFn: async (value: string) => (await apiRequest("POST", "/api/notes", { text: value })).json() as Promise<UserNote>,
    onSuccess: () => { void refresh(); }, onError: failed("Couldn't save the note"),
  });
  const update = useMutation({
    mutationFn: async (note: { id: string; text: string }) => (await apiRequest("PATCH", `/api/notes/${encodeURIComponent(note.id)}`, { text: note.text })).json(),
    onSuccess: () => { setEditing(null); void refresh(); }, onError: failed("Couldn't update the note"),
  });
  const remove = useMutation({
    mutationFn: async (note: UserNote) => { await apiRequest("DELETE", `/api/notes/${encodeURIComponent(note.id)}`); return note; },
    onSuccess: note => {
      void refresh();
      toast({ title: "Note deleted", action: <ToastAction altText="Undo" onClick={() => create.mutate(note.text)}>Undo</ToastAction> });
    },
    onError: failed("Couldn't delete the note"),
  });
  const insert = (note: UserNote, into: "body" | "take") => {
    const where = composer.insertNote(note.text, into);
    toast({ title: into === "take" ? (where === "existing" ? "Added to Your thought" : "Started a post from this note") : (where === "existing" ? "Added to your draft" : "Started a new post with this note"),
      description: into === "take" ? "Use Help me write to turn it into a post." : undefined });
  };
  const draftText = text.trim();
  // Clear only what was saved: Undo re-creates notes through the same mutation, and typing may continue meanwhile.
  const save = () => { if (draftText && !create.isPending) create.mutate(draftText, { onSuccess: () => setText(current => current.trim() === draftText ? "" : current) }); };

  return <div className="space-y-3">
    <p className="text-muted-foreground">Jot down experiences, results and opinions. Add one to a post, or use it for Help me write.</p>
    <div className="rounded-md border p-2 focus-within:border-input">
      <textarea value={text} onChange={event => setText(event.target.value)} maxLength={NOTE_LIMIT} rows={3} aria-label="New note" placeholder="Take a note…"
        onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); save(); } }}
        className="w-full resize-none bg-transparent text-sm outline-none" data-testid="input-new-note" />
      <div className="flex items-center justify-end gap-2">
        {text.length > NOTE_LIMIT - 100 && <span className="text-[11px] tabular-nums text-muted-foreground">{text.length}/{NOTE_LIMIT}</span>}
        <Button size="sm" disabled={!draftText || create.isPending} onClick={save} data-testid="button-save-note">{create.isPending ? "Saving…" : "Save note"}</Button>
      </div>
    </div>
    {notes.isLoading ? <p className="text-xs text-muted-foreground">Loading notes…</p>
      : notes.isError ? <div role="alert" className="text-xs"><p>Notes could not be loaded.</p><Button size="sm" variant="outline" className="mt-2" onClick={() => void notes.refetch()}>Try again</Button></div>
      : notes.data?.length ? <ul className="space-y-2" aria-label="Your notes">{notes.data.map(note => <li key={note.id} className="rounded-md border bg-card p-3" data-testid={`note-${note.id}`}>
          {editing?.id === note.id ? <>
            <textarea value={editing.text} onChange={event => setEditing({ id: note.id, text: event.target.value })} maxLength={NOTE_LIMIT} rows={4} aria-label="Edit note" autoFocus
              className="w-full resize-none rounded border bg-background p-2 text-sm outline-none focus:border-input" />
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button size="sm" disabled={!editing.text.trim() || update.isPending} onClick={() => update.mutate({ id: note.id, text: editing.text.trim() })}>Save</Button>
            </div>
          </> : <>
            <p className="whitespace-pre-wrap break-words text-sm">{note.text}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => insert(note, "body")} data-testid={`button-insert-note-${note.id}`}>Add to post</Button>
              <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => insert(note, "take")} title="Put this note in Your thought for Help me write"><Sparkles className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Use as thought</Button>
              <span className="ml-auto flex">
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Edit note" onClick={() => setEditing({ id: note.id, text: note.text })}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Delete note" disabled={remove.isPending} onClick={() => remove.mutate(note)}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></Button>
              </span>
            </div>
          </>}
        </li>)}</ul>
      : <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No notes yet. Try a recent win, a lesson learned or a number you can share.</p>}
  </div>;
}
