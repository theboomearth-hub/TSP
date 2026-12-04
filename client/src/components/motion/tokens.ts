import { invariant } from "@/design/tokens";

/*
 * The public site's motion system. Subtle, consistent, and never in the way:
 *   - FAST (120ms) for hovers and presses, NORMAL (180ms) for state changes (tabs, switches,
 *     menus, pages), ENTRANCE (240ms) for one-time entrances. Nothing runs longer than 280ms.
 *   - One easing, a quick ease-out. No bounce, no parallax, no loops: everything plays once.
 *   - Only transform and opacity move (colour may transition). Nothing shifts the layout.
 *   - Under prefers-reduced-motion nothing moves: the final state shows at once.
 *   - Content is never hidden while it waits for JavaScript or for a scroll.
 */

/** cubic-bezier(0.2, 0, 0, 1): starts quickly, settles gently. */
export const EASE_OUT = [0.2, 0, 0, 1] as const;
export const EASE_OUT_CSS = `cubic-bezier(${EASE_OUT.join(", ")})`;

/** Hovers and presses, in ms. */
export const FAST = Number.parseFloat(invariant["motion-fast"]);
/** State changes, in ms. */
export const NORMAL = Number.parseFloat(invariant["motion-normal"]);
/** One-time entrances (sections, cards, images), in ms. */
export const ENTRANCE = 240;
/** Delay between items of a grid, and how many items of one grid animate at most. */
export const STAGGER_STEP = 40;
export const STAGGER_LIMIT = 6;

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/*
 * Class recipes. Kept as whole strings so Tailwind sees every class.
 */

/** Pill buttons: colours ease on hover, and the pill presses in slightly (motion allowed only). */
export const PRESS = "transition-[background-color,border-color,color,transform] duration-fast ease-out motion-safe:active:scale-[0.98]";

/** Cards that are links: the border tints toward cobalt and the card lifts 2px. No shadow. */
export const CARD_HOVER = "transition-[transform,border-color] duration-fast ease-out hover:border-primary/40 motion-safe:hover:-translate-y-0.5";

/** Standalone text links: the underline fades in on hover. */
export const UNDERLINE_ON_HOVER = "underline decoration-transparent underline-offset-4 transition-[color,text-decoration-color] duration-fast ease-out hover:decoration-current";

/** Cobalt links inside prose stay underlined (never colour alone); the underline darkens on hover. */
export const UNDERLINE_PRIMARY = "underline decoration-primary/40 underline-offset-4 transition-[color,text-decoration-color] duration-fast ease-out hover:decoration-primary";

/** A panel that replaces another (tab, slide, price): a 180ms fade. Add it only after a change, never on first render. */
export const SWAP_IN = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-normal motion-safe:ease-out";

/** A one-time CSS entrance for something that mounts on screen after an action (a form card, a result). */
export const ENTER = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:[animation-duration:240ms] motion-safe:ease-out motion-safe:fill-mode-both";

/** A menu or popover opening downward: 180ms fade and a 4px slide. */
export const DROP_IN = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-normal motion-safe:ease-out";
