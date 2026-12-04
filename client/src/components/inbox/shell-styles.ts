/** Shared calm styles for Inbox lists and panes, so every folder selects and labels rows the same way. */

/** The current folder or topic in the side menu: a soft tint, not a solid block. */
export const SELECTED_NAV = "bg-accent font-medium text-foreground hover:bg-accent";

/**
 * Every list row: its tint and its 2px left bar change colour over 120ms (the bar is always there, transparent
 * until the row is selected, so it can fade rather than pop).
 */
export const ROW_BASE = "relative transition-colors duration-fast ease-out before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-transparent before:transition-colors before:duration-fast before:ease-out before:content-['']";

/** A selected list row: a soft tint and a thin left edge (a 2px bar, no shadow), not a solid block. Use with ROW_BASE. */
export const SELECTED_ROW = "bg-accent/60 before:bg-primary/70";

/** The one quiet chip a row may show (a topic, pillar or state). */
export const ROW_CHIP = "inline-block max-w-[12rem] shrink-0 truncate rounded border border-border px-1.5 align-middle text-xs font-medium leading-5 text-muted-foreground";

/** Pane toolbars share one height across folders, Ideas and search results. */
export const PANE_HEADER = "flex h-12 shrink-0 items-center gap-1 border-b border-border/70 px-2";

/*
 * Motion, shared with the public site: 120ms (duration-fast) for hovers and presses, 180ms (duration-normal) for
 * state changes, 200ms for panels opening and 150ms for them closing. Ease-out, transform and opacity only, never
 * looping. Every entrance is `motion-safe:`, so reduced motion shows the final state at once.
 */

/** Small icon buttons (star, dismiss, snooze…): a 0.95 press. */
export const PRESS = "transition duration-fast ease-out motion-safe:active:scale-95";

/** Content that replaces other content in place (a folder's list, a newly opened story): a 120ms fade. */
export const FADE_IN = "motion-safe:animate-in motion-safe:fade-in-0 duration-fast ease-out";

/** A side panel opening: 200ms fade and an 8px slide from the right. */
export const PANEL_IN = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2 duration-200 ease-out";

/** A side panel closing: 150ms, the same way out. */
export const PANEL_OUT = "pointer-events-none motion-safe:animate-out motion-safe:fade-out-0 motion-safe:slide-out-to-right-2 duration-150 ease-out fill-mode-forwards";

export const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/**
 * Fades a list row out and collapses its height (180ms), so the rows below slide up instead of jumping.
 * Resolves at once under reduced motion or when the row isn't on screen. Leaves the element collapsed;
 * the caller removes it from the list right after.
 */
export function collapseRows(elements: readonly HTMLElement[]): Promise<void> {
  if (prefersReducedMotion() || !elements.length || typeof elements[0].animate !== "function") return Promise.resolve();
  return Promise.all(elements.map(element => {
    const { height, paddingTop, paddingBottom, borderBottomWidth } = getComputedStyle(element);
    element.style.overflow = "hidden";
    const animation = element.animate([
      { height, paddingTop, paddingBottom, borderBottomWidth, opacity: 1 },
      { height: "0px", paddingTop: "0px", paddingBottom: "0px", borderBottomWidth: "0px", opacity: 0 },
    ], { duration: 180, easing: "ease-out", fill: "forwards" });
    return animation.finished.then(() => undefined, () => undefined);
  })).then(() => undefined);
}
