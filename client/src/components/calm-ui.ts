import { ENTER as MOTION_ENTER, PRESS, UNDERLINE_ON_HOVER } from "@/components/motion/tokens";
/**
 * The shared visual language for sign-up, sign-in and setup (December 2026 redesign): Poppins
 * headings, pill buttons, and subtle cards: the 6px card radius, a light hairline border, no shadow.
 * Kept apart from the home page's own constants so these pages don't move when it does.
 */

/** The page's one heading: at most six words. */
export const H1 = "font-heading text-[clamp(2.25rem,4vw,3.25rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-foreground text-balance";
/** One supporting line under the heading: 16px, muted, at most fifteen words. */
export const LEAD = "text-base leading-relaxed text-muted-foreground";
/** Labels inside cards and lists. */
export const LABEL = "text-[0.9375rem] font-semibold leading-6 text-foreground";
export const SMALL = "text-[0.8125rem] leading-5 text-muted-foreground";

/** A card, panel or photo frame: the 6px card radius and a light hairline border. Never a shadow. */
export const CARD = "rounded-card border border-border/70 bg-card";

/** A call to action: a 48px pill (use with Button size="lg"). One primary per view. Colours ease and it presses in slightly. */
export const PILL = `h-12 rounded-full px-6 text-base ${PRESS}`;
/** A smaller pill for secondary actions inside cards (44px tall). */
export const PILL_SM = `min-h-11 rounded-full px-5 ${PRESS}`;
/** A quiet text link with a 44px target; its underline fades in on hover. */
export const QUIET_LINK = `inline-flex min-h-11 items-center rounded-full text-[0.9375rem] text-muted-foreground hover:text-foreground ${UNDERLINE_ON_HOVER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`;

/** One-time entrance (240ms fade and 8px rise), skipped entirely under reduced motion. See components/motion/tokens.ts. */
export const ENTER = MOTION_ENTER;
