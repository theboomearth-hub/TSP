import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ChevronDown, CircleHelp, CreditCard, LayoutPanelLeft, LogOut, Settings } from "lucide-react";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { useQuery } from "@tanstack/react-query";
import { signOut, useAuth } from "@/lib/auth";
import { useIsSignedIn } from "@/lib/dev-auth";
import type { User as DbUser } from "@shared/models/auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAppTour } from "@/components/app-tour";
import { HelpButton } from "@/components/help-panel";
import { setClassicLayoutPreference, useClientFeatures } from "@/hooks/use-client-features";

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Home",
  "/dashboard/create": "Create post",
  "/dashboard/discover": "Discover",
  "/dashboard/inbox": "Discover",
  "/dashboard/content": "Content",
  "/dashboard/calendar": "Calendar",
  "/dashboard/drafts": "Drafts",
  "/dashboard/published": "Published",
  "/dashboard/connections": "Connections",
  "/dashboard/preferences": "Preferences",
  "/dashboard/plugins": "Preferences",
  "/dashboard/profile": "Content Preferences",
  "/dashboard/settings": "Settings",
  "/dashboard/billing": "Billing",
};

// Persistent top bar above every dashboard page — sidebar toggle, a
// location-derived breadcrumb, and account actions that were previously only
// reachable by opening the sidebar (useful once it's collapsed on mobile).
export function DashboardNavbar() {
  const [location] = useLocation();
  const { setOpenMobile, isMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [location, setOpenMobile]);
  const isSignedIn = useIsSignedIn();
  const features = useClientFeatures(isSignedIn);

  const pageTitle = PAGE_TITLES[location] ?? "Workspace";
  const headerRef = useRef<HTMLElement>(null);

  // Publish the navbar height so overlays (toasts) can clear the persistent navigation.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--app-navbar-height", `${header.getBoundingClientRect().height}px`);
    });
    observer.observe(header);
    return () => { observer.disconnect(); root.style.removeProperty("--app-navbar-height"); };
  }, []);

  return (
    <header ref={headerRef} className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-4 px-3 py-2.5 border-b bg-card text-card-foreground sticky top-0 z-10">
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
        <SidebarTrigger className="shrink-0" aria-label={isMobile ? "Open navigation" : "Expand or collapse sidebar"} data-testid="button-navbar-navigation" />
        <Link href="/dashboard" className="flex min-w-0 max-w-full items-center gap-1.5" aria-label="TheSocialPundit dashboard" data-testid="link-navbar-logo">
          <img src="/logo-mark.png" alt="" className="h-6 w-6 shrink-0 rounded-md" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere] font-bold text-base text-primary hidden sm:inline">TheSocialPundit</span>
        </Link>
        <span className="min-w-0 [overflow-wrap:anywhere] text-sm text-muted-foreground hidden md:inline" data-testid="text-navbar-title">
          / <span className="text-foreground font-medium">{pageTitle}</span>
        </span>
      </div>

      <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
      <HelpButton />
      <AccountMenu layoutSwitch={features.data?.linkedinInbox ? { label: "Try the new Inbox", onSelect: () => setClassicLayoutPreference(false) } : undefined} />
      </div>
    </header>
  );
}

/** Account actions shared by the classic navbar and the Inbox top bar. */
/**
 * The account menu for both layouts. The Inbox passes `extraItems` (Quick settings, LinkedIn connection) shown
 * first, and `onCloseAutoFocus` so choosing one of them can move focus into the panel it opens.
 */
export function AccountMenu({ layoutSwitch, extraItems, onCloseAutoFocus }: Readonly<{
  layoutSwitch?: { label: string; onSelect: () => void };
  extraItems?: ReactNode;
  onCloseAutoFocus?: (event: Event) => void;
}>) {
  const { openTour } = useAppTour();
  const { user } = useAuth();
  const isSignedIn = useIsSignedIn();
  const { data: dbUser } = useQuery<DbUser>({
    queryKey: ["/api/me"],
    enabled: isSignedIn,
  });

  const firstName = user?.firstName ?? dbUser?.firstName ?? "";
  const lastName = user?.lastName ?? dbUser?.lastName ?? "";
  const primaryEmail = user?.email ?? dbUser?.email;
  const initials = firstName && lastName
    ? `${firstName[0]}${lastName[0]}`
    : primaryEmail?.[0]?.toUpperCase() || "U";

  return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted ring-offset-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            // WCAG 2.5.3: the visible initials are part of the name.
            aria-label={`Account menu, ${initials}`}
            title="Account and settings"
            data-testid="button-navbar-account"
          >
            <Avatar className="h-[max(1.75rem,1.5em)] w-[max(1.75rem,1.5em)] text-xs">
              <AvatarImage src={user?.imageUrl || undefined} alt={firstName || "User"} />
              <AvatarFallback className="text-xs">{initials}</AvatarFallback>
            </Avatar>
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60" onCloseAutoFocus={onCloseAutoFocus}>
          <div className="px-2 py-1.5">
            <p className="text-sm font-medium truncate">{firstName} {lastName}</p>
            <p className="text-xs text-muted-foreground truncate">{primaryEmail}</p>
          </div>
          <DropdownMenuSeparator />
          {extraItems}
          <DropdownMenuItem asChild>
            <Link href="/dashboard/settings" data-testid="link-navbar-settings">
              <Settings className="w-4 h-4 mr-2" />
              Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/dashboard/settings?tab=billing" data-testid="link-navbar-billing">
              <CreditCard className="w-4 h-4 mr-2" />
              Billing
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={openTour} data-testid="button-navbar-app-tour">
            <CircleHelp className="w-4 h-4 mr-2" />
            App tour
          </DropdownMenuItem>
          {layoutSwitch && <DropdownMenuItem onSelect={layoutSwitch.onSelect} data-testid="button-navbar-layout-switch">
            <LayoutPanelLeft className="w-4 h-4 mr-2" />
            {layoutSwitch.label}
          </DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => signOut("/")} data-testid="button-navbar-logout">
            <LogOut className="w-4 h-4 mr-2" />
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
  );
}
