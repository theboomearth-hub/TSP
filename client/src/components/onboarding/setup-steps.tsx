import { Check, Minus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { LABEL } from "@/components/calm-ui";

export type SetupStepState = "waiting" | "running" | "done" | "error";
export interface SetupStep {
  key: string;
  label: string;
  icon: LucideIcon;
  state: SetupStepState;
  /** What happened, from the real progress events: never a guess or a timer. */
  detail: string;
}

const SPOKEN: Record<SetupStepState, string> = { waiting: "waiting", running: "in progress", done: "done", error: "didn't finish" };

function Tile({ icon: Icon, state }: Readonly<{ icon: LucideIcon; state: SetupStepState }>) {
  return (
    <span aria-hidden="true" className={cn(
      "relative grid h-12 w-12 shrink-0 place-items-center rounded-card transition-colors duration-normal ease-out",
      state === "done" ? "bg-primary/10 text-primary"
        : state === "running" ? "bg-card text-primary ring-2 ring-primary/40"
          : "bg-muted text-muted-foreground",
    )}>
      <Icon className="h-5 w-5" />
      {/* Mounts when the real event arrives, so the tick plays once, then stays. */}
      {state === "done" && (
        <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-success text-success-foreground ring-2 ring-card motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:fade-in-0 motion-safe:duration-normal motion-safe:ease-out">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      )}
      {state === "error" && (
        <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-muted-foreground text-card ring-2 ring-card">
          <Minus className="h-3 w-3" strokeWidth={3} />
        </span>
      )}
    </span>
  );
}

/**
 * Setup as a short list of what Pundit is really doing. Each step ticks when its event arrives;
 * the line between steps fills as one finishes. No looping motion: the latest real progress
 * message (shown by the caller) is what moves while Pundit works.
 */
export function SetupSteps({ steps }: Readonly<{ steps: SetupStep[] }>) {
  return (
    <ol aria-label="Pundit's progress" className="space-y-0">
      {steps.map((step, index) => (
        <li key={step.key} aria-current={step.state === "running" ? "step" : undefined} className="relative flex gap-4 pb-6 last:pb-0">
          {index < steps.length - 1 && (
            <span aria-hidden="true" className="absolute bottom-1 left-6 top-[3.25rem] w-0.5 -translate-x-1/2 overflow-hidden rounded-full bg-border">
              <span className={cn("block h-full w-full origin-top bg-primary/60 transition-transform duration-[240ms] ease-out motion-reduce:transition-none",
                step.state === "done" ? "scale-y-100" : "scale-y-0")} />
            </span>
          )}
          <Tile icon={step.icon} state={step.state} />
          <div className="min-w-0 pt-1">
            <p className={cn(LABEL, step.state === "waiting" && "text-muted-foreground")}>
              {step.label}<span className="sr-only">, {SPOKEN[step.state]}</span>
            </p>
            <p className="text-[0.9375rem] leading-6 text-muted-foreground [overflow-wrap:anywhere]">{step.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
