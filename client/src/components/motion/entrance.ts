import { useEffect, useRef, type RefObject } from "react";
import { EASE_OUT_CSS, ENTRANCE, prefersReducedMotion, STAGGER_LIMIT, STAGGER_STEP } from "./tokens";

/*
 * Entrances played with the Web Animations API. Nothing is written to inline styles or classes,
 * so the element's own (visible) style is what shows in prerendered HTML, without JavaScript, in
 * a full-page screenshot, under reduced motion and whenever an observer never fires. An entrance
 * only plays for something that mounted below the fold and is about to scroll into view.
 */

/** Marks an element that will play an entrance; anything inside it moves with it, not twice. */
const ARMED = "data-motion-armed";

export interface EntranceOptions {
  /** Rise in px (at most 8). */
  y?: number;
  x?: number;
  scale?: number;
  opacity?: number;
  delay?: number;
  duration?: number;
}

/** Fades (and lifts) an element from its start frame to its own resting style, then lets go. */
export function playEntrance(element: HTMLElement, { y = 8, x = 0, scale = 1, opacity = 0, delay = 0, duration = ENTRANCE }: EntranceOptions = {}) {
  if (typeof element.animate !== "function") return;
  const clamp = (value: number) => Math.max(-8, Math.min(8, value));
  const rest = getComputedStyle(element);
  const own = rest.transform === "none" ? "" : ` ${rest.transform}`;
  element.animate(
    [
      { opacity, transform: `translate(${clamp(x)}px, ${clamp(y)}px) scale(${scale})${own}` },
      { opacity: rest.opacity, transform: rest.transform },
    ],
    { duration, delay, easing: EASE_OUT_CSS, fill: "backwards" },
  );
}

/**
 * Calls `onEnter` once, when an element that mounted below the fold is about to scroll into view.
 * Never for content already on screen (or scrolled past), under reduced motion, or without
 * IntersectionObserver; and, unless `standalone`, never inside another element that is about to
 * play its own entrance (it moves with that one instead).
 */
export function useEnterFromBelow(ref: RefObject<HTMLElement>, onEnter: (element: HTMLElement) => void, { standalone = false } = {}) {
  const callback = useRef(onEnter);
  callback.current = onEnter;
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined" || typeof element.animate !== "function") return;
    if (prefersReducedMotion()) return;
    if (element.getBoundingClientRect().top < window.innerHeight) return;
    if (!standalone) element.setAttribute(ARMED, "");
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (!standalone && element.parentElement?.closest(`[${ARMED}]`)) return;
      callback.current(element);
    }, { rootMargin: "0px 0px 48px 0px" });
    observer.observe(element);
    return () => { observer.disconnect(); if (!standalone) element.removeAttribute(ARMED); };
  }, [ref, standalone]);
}

/** Fades the element up 8px as it scrolls in. */
export function useReveal(ref: RefObject<HTMLElement>, options?: EntranceOptions) {
  useEnterFromBelow(ref, element => playEntrance(element, options));
}

/** Staggers a grid's items in, 40ms apart; only the first six animate, the rest are simply there. */
export function useStagger(ref: RefObject<HTMLElement>, selector = ":scope > *") {
  useEnterFromBelow(ref, element => {
    Array.from(element.querySelectorAll<HTMLElement>(selector))
      .slice(0, STAGGER_LIMIT)
      .forEach((item, index) => playEntrance(item, { delay: index * STAGGER_STEP }));
  });
}

/**
 * Small accents inside a product picture (a "Fits you" chip, a scheduled badge) fade in once as
 * the picture scrolls in. Mark them with `data-motion-accent`, and optionally
 * `data-motion-delay="250"` and `data-motion-from="pop"` (a slight scale instead of a rise).
 */
export function useAccents(ref: RefObject<HTMLElement>, enabled = true) {
  useEnterFromBelow(ref, element => {
    if (!enabled) return;
    element.querySelectorAll<HTMLElement>("[data-motion-accent]").forEach(accent => {
      const delay = Number(accent.dataset.motionDelay ?? 0) || 0;
      playEntrance(accent, accent.dataset.motionFrom === "pop" ? { y: 0, scale: 0.94, delay } : { y: 6, delay });
    });
  }, { standalone: true });
}

/**
 * Photos and screenshots fade in (240ms) when they finish loading. Images that are already
 * there (cached, prerendered, or loaded within a frame or two) are left alone, and an image
 * that never loads is never hidden: nothing is applied until the load event.
 */
export function useFadeInOnLoad(ref: RefObject<HTMLImageElement>) {
  useEffect(() => {
    const image = ref.current;
    if (!image || image.complete || typeof image.animate !== "function" || prefersReducedMotion()) return;
    const mountedAt = performance.now();
    const onLoad = () => {
      if (performance.now() - mountedAt < 100) return;
      image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTRANCE, easing: EASE_OUT_CSS });
    };
    image.addEventListener("load", onLoad, { once: true });
    return () => image.removeEventListener("load", onLoad);
  }, [ref]);
}
