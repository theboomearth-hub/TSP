import type { ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useLocation } from "wouter";
import { EASE_OUT, FAST, NORMAL } from "@/components/motion/tokens";

interface RouteTransitionProps {
  /** Pages with the same key stay mounted across navigation (e.g. /sign-in/*). */
  transitionKey: (location: string) => string;
  className?: string;
  /**
   * Show the first page in its final state, without entrance animations. Used when the page is
   * already on screen as prerendered HTML: replaying its entrance would make it flicker.
   */
  skipInitialAnimation?: boolean;
  /** Render the routes for this location; pass it to <Switch location>. */
  children: (location: string) => ReactNode;
}

// Pages fade in over 180ms with a 4px rise; the page leaving fades out over 120ms without moving.
const enter = { opacity: 1, y: 0, transition: { duration: NORMAL / 1000, ease: EASE_OUT } };
const exit = { opacity: 0, transition: { duration: FAST / 1000, ease: EASE_OUT } };

/**
 * The shared page enter/exit fade. The routes are rendered for the location they were
 * opened with, so the page fading out keeps showing itself: otherwise it would briefly
 * render the NEXT page, which then mounts a second time and loses anything typed or
 * autofilled in the meantime.
 */
export function RouteTransition({ transitionKey, className, skipInitialAnimation = false, children }: Readonly<RouteTransitionProps>) {
  const [location] = useLocation();
  const shouldReduceMotion = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={!skipInitialAnimation}>
      <motion.div
        key={transitionKey(location)}
        className={className}
        initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
        animate={shouldReduceMotion ? { opacity: 1, y: 0, transition: { duration: 0 } } : enter}
        exit={shouldReduceMotion ? undefined : exit}
      >
        {children(location)}
      </motion.div>
    </AnimatePresence>
  );
}
