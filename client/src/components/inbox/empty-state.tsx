import type { ReactNode } from "react";
import { Archive, CalendarClock, Check, Clock, Lightbulb, Pencil, Search, Send, Star, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Empty states in the marketing site's language: a small product vignette on a soft tint, one Poppins headline
 * (six words at most), one line (fifteen words at most) and one action. The vignette is decorative.
 */
export type Vignette = "caught-up" | "search" | "shortlist" | "snoozed" | "dismissed" | "signals" | "ideas" | "drafts" | "scheduled" | "posted" | "outbox" | "calendar" | "reading";

const BADGES: Record<Exclude<Vignette, "calendar" | "ideas" | "reading">, { icon: typeof Check; tone: string }> = {
  "caught-up": { icon: Check, tone: "bg-success text-success-foreground" },
  search: { icon: Search, tone: "bg-card text-foreground ring-1 ring-border" },
  shortlist: { icon: Star, tone: "bg-card text-warning ring-1 ring-border [&_svg]:fill-current" },
  snoozed: { icon: Clock, tone: "bg-card text-foreground ring-1 ring-border" },
  dismissed: { icon: Archive, tone: "bg-card text-foreground ring-1 ring-border" },
  signals: { icon: TrendingUp, tone: "bg-primary text-primary-foreground" },
  drafts: { icon: Pencil, tone: "bg-primary text-primary-foreground" },
  scheduled: { icon: CalendarClock, tone: "bg-primary text-primary-foreground" },
  posted: { icon: Send, tone: "bg-primary text-primary-foreground" },
  outbox: { icon: Check, tone: "bg-success text-success-foreground" },
};

const MINI_CARD = "rounded-card border border-border/70 bg-card";

function Lines({ widths }: Readonly<{ widths: string[] }>) {
  return <div className="space-y-1.5">{widths.map((width, index) => <div key={index} className={cn("h-1.5 rounded-full bg-muted-foreground/15", width)} />)}</div>;
}

function VignetteArt({ kind }: Readonly<{ kind: Vignette }>) {
  if (kind === "calendar") return (
    <div className={cn(MINI_CARD, "w-32 p-2.5")}>
      <div className="mb-2 h-1.5 w-12 rounded-full bg-muted-foreground/25" />
      <div className="grid grid-cols-7 gap-1">{Array.from({ length: 21 }, (_, index) =>
        <div key={index} className={cn("h-2.5 rounded-sm", index === 10 ? "bg-primary" : "bg-muted")} />)}</div>
    </div>
  );
  if (kind === "ideas") return (
    <div className={cn(MINI_CARD, "w-36 p-3")}>
      <div className="flex items-center gap-1.5"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-warning-subtle text-warning"><Lightbulb className="h-3.5 w-3.5" /></span><div className="h-1.5 w-14 rounded-full bg-muted-foreground/25" /></div>
      <div className="mt-2.5 flex gap-1"><span className="h-3 w-12 rounded-full border border-border" /><span className="h-3 w-9 rounded-full border border-border" /></div>
    </div>
  );
  if (kind === "reading") return (
    <div className={cn(MINI_CARD, "w-40 p-3")}>
      <div className="h-2 w-24 rounded-full bg-muted-foreground/30" />
      <div className="mt-2"><Lines widths={["w-full", "w-11/12", "w-2/3"]} /></div>
      <div className="mt-3 h-4 w-16 rounded-full bg-primary" />
    </div>
  );
  const badge = BADGES[kind];
  return (
    <div className="relative h-[4.5rem] w-40">
      <div className={cn(MINI_CARD, "absolute left-4 right-0 top-0 h-12 p-2.5 opacity-70")}><Lines widths={["w-1/2", "w-4/5"]} /></div>
      <div className={cn(MINI_CARD, "absolute bottom-0 left-0 right-4 h-12 p-2.5")}><Lines widths={["w-1/3", "w-full"]} /></div>
      <span className={cn("absolute -right-1 -top-2 flex h-7 w-7 items-center justify-center rounded-full", badge.tone)}><badge.icon className="h-3.5 w-3.5" /></span>
    </div>
  );
}

export function WorkspaceEmptyState({ vignette, title, body, action, secondary, heading: Heading = "h2", className, testId }: Readonly<{
  vignette: Vignette; title: string; body: string; action?: ReactNode; secondary?: ReactNode; heading?: "h2" | "h3"; className?: string; testId?: string;
}>) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-12 text-center motion-safe:animate-in motion-safe:fade-in-0 duration-normal ease-out", className)} data-testid={testId}>
      <div aria-hidden="true" className="flex h-32 w-52 items-center justify-center rounded-card border border-border/70 bg-accent/60">
        <VignetteArt kind={vignette} />
      </div>
      <Heading className="mt-5 font-heading text-lg font-semibold tracking-tight text-foreground">{title}</Heading>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">{body}</p>
      {(action || secondary) && <div className="mt-5 flex flex-col items-center gap-1">{action}{secondary}</div>}
    </div>
  );
}

/** The one action of an empty state or pane: a pill. */
export const PILL_ACTION = "rounded-full px-5";
/** A quieter second action under it. */
export const QUIET_ACTION = "min-h-11 rounded-full px-4 text-muted-foreground hover:text-foreground";
