import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CalendarCheck, Check, Compass, FileText, Link2, Linkedin, PenLine, RotateCcw, Settings, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { PRESS } from "@/components/motion/tokens";
import { HERO_DEMO } from "./landing-content";
import { CARD, SMALL, UI_PILL } from "./landing-ui";

/*
 * A three-second walkthrough of the product, played once when the window scrolls into view:
 *   0.0s  the first story highlights and "Fits you" appears
 *   0.8s  the draft fills in: tone pill, three lines, then the source chip
 *   2.0s  "Approve & post" is pressed, then checked
 *   2.6s  "Scheduled · 9:00 tomorrow" appears, and the final state holds
 * Everything is in the layout from the first frame; only opacity and transform change, so nothing
 * shifts. Under prefers-reduced-motion the final state shows at once. Under five seconds, so no
 * pause control is needed (WCAG 2.2.2).
 */
const MILESTONES = [0, 800, 1000, 1200, 1400, 1700, 2000, 2300, 2600];
const FINAL = MILESTONES.length;

const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
/** Set before first paint by client/index.html when the demo will play; see index.css. */
const PREP_ATTRIBUTE = "data-demo-prep";

function useWalkthrough(autoPlay: boolean) {
  const target = useRef<HTMLDivElement>(null);
  // Prerendered HTML shows the finished frame (for crawlers and visitors without JavaScript), and the first
  // client render matches it for hydration. When the demo will play, it switches to the opening frame before
  // the browser paints; until then index.html's pre-paint flag shows that frame with CSS, so it never flashes.
  const [step, setStep] = useState(FINAL);
  const [instant, setInstant] = useState(false);
  const timers = useRef<number[]>([]);

  useIsomorphicLayoutEffect(() => {
    if (autoPlay && !reducedMotion() && typeof IntersectionObserver !== "undefined") { setInstant(true); setStep(0); }
    document.documentElement.removeAttribute(PREP_ATTRIBUTE);
  }, [autoPlay]);

  const play = useCallback(() => {
    timers.current.forEach(clearTimeout);
    if (reducedMotion()) { setStep(FINAL); return; }
    // Snap back to the opening frame without animating backwards, then play forward.
    setInstant(true);
    setStep(0);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setInstant(false);
      timers.current = MILESTONES.map((at, index) => window.setTimeout(() => setStep(index + 1), at));
    }));
  }, []);

  useEffect(() => {
    const element = target.current;
    if (!autoPlay || reducedMotion() || !element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      play();
    }, { threshold: 0.35 });
    observer.observe(element);
    return () => { observer.disconnect(); timers.current.forEach(clearTimeout); };
  }, [autoPlay, play]);

  return { target, step, instant, replay: play };
}

/** Fades and lifts (at most 4px) into place once `on` is true: a 240ms entrance. */
const appear = (on: boolean, instant: boolean) => cn(
  "transition-[opacity,transform] duration-[240ms] ease-out motion-reduce:transition-none",
  instant && "transition-none",
  on ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0",
);

/** Grows in from slightly smaller (no overshoot), for chips: a 240ms entrance. */
const pop = (on: boolean, instant: boolean) => cn(
  "transition-[opacity,transform] duration-[240ms] ease-out motion-reduce:transition-none",
  instant && "transition-none",
  on ? "scale-100 opacity-100" : "scale-95 opacity-0",
);

function StepIndicator({ step }: { step: number }) {
  // Which of the three steps is playing; after the end all three read as a plain legend.
  const active = step === 0 || step >= FINAL ? -1 : step < 2 ? 0 : step < 7 ? 1 : 2;
  return (
    <ol aria-label={HERO_DEMO.stepsLabel} className="flex flex-wrap items-center justify-center gap-1.5">
      {HERO_DEMO.steps.map((label, index) => (
        <li key={label} aria-current={index === active ? "step" : undefined}
          className={cn("inline-flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-[0.8125rem] font-medium transition-colors duration-normal ease-out",
            index === active ? "bg-primary/10 text-primary" : "text-muted-foreground")}>
          <span className={cn("grid h-5 w-5 place-items-center rounded-full text-[0.8125rem] font-semibold transition-colors duration-normal ease-out",
            index === active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")} aria-hidden="true">{index + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

/**
 * The product window with its step indicator and Replay button. Reusable on any page:
 * `autoPlay={false}` shows the final state until someone presses Replay.
 */
export function ProductDemo({ autoPlay = true, windowTestId = "product-demo", className }: { autoPlay?: boolean; windowTestId?: string; className?: string }) {
  const { target, step, instant, replay } = useWalkthrough(autoPlay);
  const show = (from: number) => appear(step >= from, instant);
  const popIn = (from: number) => pop(step >= from, instant);
  const pressed = step === 7;
  const approved = step >= 8;
  const demo = HERO_DEMO;

  return (
    <div className={cn("w-full", className)} data-demo-step={step}>
      <div className="relative mb-5 flex flex-col items-center gap-1 sm:mb-6">
        <StepIndicator step={step} />
        <button type="button" onClick={replay} aria-label={demo.replayLabel}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium text-muted-foreground hover:bg-muted hover:text-foreground ${PRESS} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hidden sm:absolute sm:right-0 sm:top-1/2 sm:-translate-y-1/2`}
          data-testid="button-demo-replay">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />{demo.replay}
        </button>
      </div>

      <div ref={target} role="img" aria-label={demo.label} data-testid={windowTestId} data-product-ui=""
        className={cn(CARD, "overflow-hidden text-left")}>
        {/* Title bar */}
        <div className="flex h-11 items-center gap-2 border-b bg-muted/40 px-4" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-border" />
          <span className="h-2.5 w-2.5 rounded-full bg-border" />
          <span className="h-2.5 w-2.5 rounded-full bg-border" />
          <span className="mx-auto pr-10 text-[0.8125rem] font-medium text-muted-foreground">{demo.window}</span>
        </div>

        <div className="grid md:grid-cols-[3.75rem_minmax(0,0.95fr)_minmax(0,1.3fr)]">
          {/* App rail */}
          <div className="hidden flex-col items-center gap-2 border-r bg-muted/20 py-4 md:flex">
            <span className="mb-2 grid h-8 w-8 place-items-center rounded-lg bg-primary text-[0.8125rem] font-bold text-primary-foreground">P</span>
            {[Compass, PenLine, FileText, Settings].map((Icon, index) => (
              <span key={index} className={cn("grid h-9 w-9 place-items-center rounded-lg", index === 0 ? "bg-primary/10 text-primary" : "text-muted-foreground")}>
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
            ))}
          </div>

          {/* For you */}
          <div className="border-b bg-muted/20 p-4 md:border-b-0 md:border-r md:p-5">
            <div className="mb-3 flex items-center justify-between px-1">
              <p className="text-sm font-semibold text-foreground">{demo.feedTitle}</p>
              <span className={SMALL}>{demo.feedCount}</span>
            </div>
            <ul className="space-y-1.5">
              {demo.stories.map((story, index) => {
                const lit = index === 0 && step >= 1;
                return (
                  <li key={story.title} className={cn("relative rounded-md px-4 py-3", index === 2 && "hidden sm:block")}>
                    {/* The highlight is its own layer, so only its opacity animates. */}
                    {index === 0 && (
                      <span data-demo-later="" className={cn("absolute inset-0 rounded-md border border-primary/20 bg-card", appear(lit, instant))} aria-hidden="true">
                        <span className="absolute inset-y-3 left-0 w-[3px] rounded-full bg-primary" />
                      </span>
                    )}
                    <div className="relative">
                      <p className={SMALL}>{story.outlet} · {story.time}</p>
                      <p className="mt-0.5 text-[0.9375rem] font-medium leading-snug text-foreground">{story.title}</p>
                      {index === 0 && (
                        <p data-demo-later="" className={cn(UI_PILL, "mt-2 bg-info-subtle text-info", appear(lit, instant))}>
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{demo.fits}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Draft */}
          <div className="flex flex-col p-5 md:p-7">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary" aria-hidden="true">Y</span>
              <p className="text-sm font-semibold text-foreground">{demo.draftTitle}</p>
              <span data-demo-later="" className={cn(UI_PILL, "border border-primary/30 bg-accent font-medium text-accent-foreground", show(2))}>{demo.tone}</span>
              <Linkedin className="ml-auto h-5 w-5 shrink-0 text-brand-linkedin" aria-hidden="true" />
            </div>

            {/* Lines and their placeholders share one cell, so filling in never moves anything. */}
            <div className="mt-5 grid">
              <div data-demo-early="" className={cn("col-start-1 row-start-1 space-y-3 pt-1.5 transition-opacity duration-[240ms] ease-out motion-reduce:transition-none", instant && "transition-none", step >= 3 ? "opacity-0" : "opacity-100")} aria-hidden="true">
                {["w-full", "w-11/12", "w-full", "w-3/4", "w-5/6"].map((width, index) => <div key={index} className={cn("h-2.5 rounded-full bg-muted", width)} />)}
              </div>
              <div className="col-start-1 row-start-1 space-y-3">
                {demo.draft.map((line, index) => (
                  <p key={line} data-demo-later="" className={cn("text-[0.9375rem] leading-relaxed text-foreground", show(3 + index))}>{line}</p>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 md:mb-6">
              <span data-demo-later="" className={cn(UI_PILL, "bg-muted text-foreground", popIn(6))}>
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />{demo.source}
              </span>
              <span data-demo-later="" className={cn("inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground", show(6))}>
                <Check className="h-4 w-4 text-success" aria-hidden="true" />{demo.checked}
              </span>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3 border-t pt-4 md:mt-auto">
              {/* On phones the chip takes its own row and the buttons stay together on the right. */}
              <span className="basis-full sm:basis-auto">
                <span data-demo-later="" className={cn(UI_PILL, "bg-success-subtle py-1 text-success", popIn(9))}>
                  <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />{demo.scheduled}
                </span>
              </span>
              <span className="ml-auto rounded-full border border-input px-4 py-2 text-sm font-medium text-foreground">{demo.edit}</span>
              {/* Both labels share one cell so the button keeps its width when it turns into "Approved". */}
              <span data-demo-approve="" className={cn("grid rounded-full px-5 py-2 text-sm font-medium transition-[transform,background-color,color] duration-normal ease-out motion-reduce:transition-none",
                instant && "transition-none",
                approved ? "bg-success-subtle text-success" : "bg-primary text-primary-foreground",
                pressed && "scale-[0.97] bg-primary-active")}>
                <span data-demo-early="" className={cn("col-start-1 row-start-1 text-center", approved && "invisible")}>{demo.approve}</span>
                <span data-demo-later="" className={cn("col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5", !approved && "invisible")}>
                  <Check className="h-4 w-4" aria-hidden="true" />{demo.approved}
                </span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
