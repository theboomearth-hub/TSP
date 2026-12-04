import { useEffect, type RefObject } from "react";
import { NORMAL, prefersReducedMotion } from "./tokens";

// The accordion keyframes from tailwind.config (180ms, ease-out), driven by the same CSS variable Radix sets.
const OPENING = "animate-accordion-down";
const CLOSING = "animate-accordion-up";
const CLIP = "overflow-hidden";
const HEIGHT_VAR = "--radix-accordion-content-height";

/**
 * Smooth open and close for a native <details>, so its answer stays in the page (and in the
 * prerendered HTML) while closed. The details element needs a <summary> and one child marked
 * `data-details-content`. Under reduced motion, or before this runs, it simply toggles.
 */
export function useSmoothDetails(ref: RefObject<HTMLDetailsElement>) {
  useEffect(() => {
    const details = ref.current;
    const summary = details?.querySelector(":scope > summary");
    const content = details?.querySelector<HTMLElement>(":scope > [data-details-content]");
    if (!details || !summary || !content) return;
    let running: (() => void) | null = null;

    const play = (className: string, done: () => void) => {
      content.style.setProperty(HEIGHT_VAR, `${content.scrollHeight}px`);
      content.classList.add(CLIP, className);
      let timer = 0;
      const finish = () => {
        if (running !== finish) return;
        running = null;
        window.clearTimeout(timer);
        content.removeEventListener("animationend", finish);
        done();
        content.classList.remove(CLIP, className);
      };
      running = finish;
      content.addEventListener("animationend", finish);
      // If the animation never runs (hidden, or a browser without it), settle anyway.
      timer = window.setTimeout(finish, NORMAL + 80);
    };

    const onClick = (event: Event) => {
      if (prefersReducedMotion()) return;
      event.preventDefault();
      running?.();
      if (details.open) play(CLOSING, () => { details.open = false; });
      else { details.open = true; play(OPENING, () => {}); }
    };
    summary.addEventListener("click", onClick);
    return () => { summary.removeEventListener("click", onClick); running?.(); };
  }, [ref]);
}
