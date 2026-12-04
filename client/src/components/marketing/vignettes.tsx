import { useRef } from "react";
import { CalendarDays, Check, Clock3, Link2, Linkedin, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccents } from "@/components/motion/entrance";

/**
 * Simplified, coded product UI. Each vignette is one labelled image for assistive tech; the
 * stories in it are generic examples, not real headlines. Every vignette is rendered in its
 * final state. With `animate`, its accents (marked `data-motion-accent`) fade in once, 240ms
 * each with short delays, as it scrolls in from below the fold; reduced motion shows no motion.
 */

export const VIGNETTE = "rounded-card border border-border/70 bg-card";
const ROW = "flex items-center gap-2 px-5 py-3.5";
const PILL = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.8125rem] leading-5";
/** Attributes for an accent that fades in once as its vignette scrolls in. */
const accent = (delay = 0, from?: "pop") => ({ "data-motion-accent": "", "data-motion-delay": String(delay), ...(from ? { "data-motion-from": from } : {}) });

/** A vignette's root: its ref plays the accents once (when `animate` is on). */
function useVignette(animate?: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useAccents(ref, Boolean(animate));
  return ref;
}

/** Grey bars standing in for the rest of a draft. */
function DraftLines({ widths, animated = true }: { widths: string[]; animated?: boolean }) {
  return (
    <div className="mt-3 space-y-2.5">
      {widths.map((width, index) => (
        <div key={width + index} className={cn("h-2.5 rounded-full bg-muted", width)} {...(animated ? accent(index * 60) : {})} />
      ))}
    </div>
  );
}

const STORIES = [
  { outlet: "Business press · 3h", title: "Agencies rebuild teams around first-party data" },
  { outlet: "Trade press · 5h", title: "Regulator proposes new rules for instant payments" },
  { outlet: "Regional news · 1d", title: "Two hospitals pilot shared patient scheduling" },
];

export function StoryVignette({ animate, compact, className, label = "Today's stories from your field, with the best fit tagged Fits you" }: {
  animate?: boolean; compact?: boolean; className?: string; label?: string;
}) {
  const ref = useVignette(animate);
  const stories = compact ? STORIES.slice(0, 2) : STORIES;
  return (
    <div ref={ref} role="img" aria-label={label} className={cn(VIGNETTE, "overflow-hidden", className)}>
      <div className={cn(ROW, "justify-between border-b")}>
        <p className="text-sm font-semibold text-foreground">Today in your field</p>
        <span className="text-[0.8125rem] text-muted-foreground">Discover</span>
      </div>
      <ul className="divide-y">
        {stories.map((story, index) => (
          <li key={story.title} className="relative px-5 py-4">
            {index === 0 && <span className="absolute inset-0 bg-primary/5" {...accent(0)} />}
            <div className="relative">
              <p className="text-[0.8125rem] text-muted-foreground">{story.outlet}</p>
              <p className="mt-0.5 text-[0.9375rem] font-medium leading-6 text-foreground">{story.title}</p>
              {index === 0 && (
                <p className={cn(PILL, "mt-2 bg-info-subtle text-info")} {...accent(200, "pop")}>
                  <Sparkles className="h-3.5 w-3.5" />Fits you
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DraftVignette({ animate, compact, className, opening = "First-party data is a hiring problem before it's a tech one.", source = "Business press",
  label = "A draft of your take in the Thought Leader tone, with its source named" }: {
  animate?: boolean; compact?: boolean; className?: string; opening?: string; source?: string; label?: string;
}) {
  const ref = useVignette(animate);
  return (
    <div ref={ref} role="img" aria-label={label} className={cn(VIGNETTE, "overflow-hidden", className)}>
      <div className={cn(ROW, "flex-wrap border-b")}>
        {["Thought Leader", "Storyteller", "Witty"].slice(0, compact ? 2 : 3).map((tone, index) => (
          <span key={tone} className={cn(PILL, "border", index === 0 ? "border-primary bg-accent font-medium text-accent-foreground" : "border-border text-muted-foreground")}>{tone}</span>
        ))}
      </div>
      <div className="px-5 py-5">
        <p className="text-[0.9375rem] leading-[1.6] text-foreground">{opening}</p>
        <DraftLines widths={compact ? ["w-full", "w-3/4"] : ["w-full", "w-11/12", "w-4/5", "w-3/5"]} />
      </div>
      <div className={cn(ROW, "border-t bg-muted/40")}>
        <span className={cn(PILL, "border border-border bg-card text-foreground")} {...accent(300)}>
          <Link2 className="h-3.5 w-3.5 text-muted-foreground" />Source: {source}
        </span>
      </div>
    </div>
  );
}

export function ApproveVignette({ animate, compact, className, opening = "First-party data is a hiring problem before it's a tech one.",
  label = "A finished draft with an Approve and post button and LinkedIn's official connection" }: {
  animate?: boolean; compact?: boolean; className?: string; opening?: string; label?: string;
}) {
  const ref = useVignette(animate);
  return (
    <div ref={ref} role="img" aria-label={label} className={cn(VIGNETTE, "overflow-hidden", className)}>
      <div className={cn(ROW, "justify-between border-b")}>
        <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
          <Linkedin className="h-4 w-4 text-brand-linkedin" />Official LinkedIn connection
        </span>
        <span className={cn(PILL, "bg-success-subtle text-success")}>Connected</span>
      </div>
      {!compact && (
        <div className="px-5 py-5">
          <p className="text-[0.9375rem] leading-[1.6] text-foreground">{opening}</p>
          <DraftLines widths={["w-full", "w-2/3"]} animated={false} />
        </div>
      )}
      <div className={cn(ROW, "flex-wrap justify-between gap-3", !compact && "border-t")}>
        <span className="rounded-full border border-input px-4 py-1.5 text-sm text-foreground">Edit</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
          <Check className="h-4 w-4" />Approve &amp; post
        </span>
      </div>
      <div className={cn(ROW, "border-t bg-muted/40")}>
        <span className={cn(PILL, "bg-info-subtle text-info")} {...accent(300)}>
          <Clock3 className="h-3.5 w-3.5" />Scheduled · Tue 9:00
        </span>
      </div>
    </div>
  );
}

export function CalendarVignette({ animate, className, label = "A week calendar with one post scheduled for Tuesday morning" }: {
  animate?: boolean; className?: string; label?: string;
}) {
  const ref = useVignette(animate);
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  return (
    <div ref={ref} role="img" aria-label={label} className={cn(VIGNETTE, "overflow-hidden", className)}>
      <div className={cn(ROW, "justify-between border-b")}>
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-foreground"><CalendarDays className="h-4 w-4 text-muted-foreground" />This week</span>
      </div>
      <div className="grid grid-cols-5 gap-1.5 p-4">
        {days.map(day => (
          <div key={day} className="min-w-0">
            <p className="text-center text-[0.8125rem] text-muted-foreground">{day}</p>
            <div className="mt-2 h-16 rounded-card bg-muted/50 p-1">
              {day === "Tue" && (
                <div className="h-full rounded-lg bg-primary/10 px-1.5 py-1" {...accent(150, "pop")}>
                  <Linkedin className="h-3.5 w-3.5 text-brand-linkedin" />
                  <p className="mt-1 truncate text-[0.8125rem] font-medium leading-4 text-foreground">9:00</p>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The small white card that floats over a field photo: one post idea, tagged for the field. */
export function IdeaCard({ idea, field, animate }: { idea: string; field: string; animate?: boolean }) {
  const ref = useVignette(animate);
  return (
    <div ref={ref} role="img" aria-label={`A post idea for ${field}: ${idea}`} className={cn(VIGNETTE, "p-5")}>
      <p className="text-[0.8125rem] text-muted-foreground">Post idea · {field}</p>
      <p className="mt-1 text-[0.9375rem] font-medium leading-6 text-foreground">{idea}</p>
      <p className={cn(PILL, "mt-3 bg-info-subtle text-info")} {...accent(200, "pop")}>
        <Sparkles className="h-3.5 w-3.5" />Fits you
      </p>
    </div>
  );
}

/** For role and industry pages without a photo: one post idea for the field, being drafted. */
export function IdeaDraftVignette({ idea, field, animate, className }: { idea: string; field: string; animate?: boolean; className?: string }) {
  const ref = useVignette(animate);
  return (
    <div ref={ref} role="img" aria-label={`A post idea for ${field}, ready to draft: ${idea}`} className={cn(VIGNETTE, "overflow-hidden", className)}>
      <div className={cn(ROW, "justify-between border-b")}>
        <p className="text-sm font-semibold text-foreground">Post idea · {field}</p>
        <p className={cn(PILL, "bg-info-subtle text-info")} {...accent(200, "pop")}>
          <Sparkles className="h-3.5 w-3.5" />Fits you
        </p>
      </div>
      <div className="px-5 py-5">
        <p className="text-[1.0625rem] font-medium leading-[1.5] text-foreground">{idea}</p>
        <DraftLines widths={["w-full", "w-11/12", "w-3/4"]} />
      </div>
      <div className={cn(ROW, "flex-wrap border-t")}>
        {["Thought Leader", "Storyteller", "Witty"].map((tone, index) => (
          <span key={tone} className={cn(PILL, "border", index === 0 ? "border-primary bg-accent font-medium text-accent-foreground" : "border-border text-muted-foreground")}>{tone}</span>
        ))}
      </div>
    </div>
  );
}
