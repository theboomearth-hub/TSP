import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { useIsSignedIn } from "@/lib/dev-auth";
import { NO_CARD, SIGN_UP_LABEL } from "./landing-content";

/**
 * Phones only: a small pinned "Start free" once the whole hero has scrolled away, gone again
 * as the final call to action comes into view, so there is never more than one on screen.
 * It gives way to the cookie banner (body[data-cookie-banner=open]) instead of stacking on it.
 * Portalled into <body>: the page-transition wrapper animates a transform, and a transformed
 * ancestor would pin this "fixed" button to the page instead of the screen.
 */
export function StickyMobileCta() {
  const isSignedIn = useIsSignedIn();
  const [show, setShow] = useState(false);

  useEffect(() => {
    const hero = document.getElementById("hero");
    if (!hero || typeof IntersectionObserver === "undefined") return;
    let pastHero = false;
    let nearEnd = false;
    const update = () => setShow(pastHero && !nearEnd);
    // The top 64px sit under the sticky header, so hero hidden there (or just touching it) counts as gone.
    const heroWatch = new IntersectionObserver(([entry]) => {
      pastHero = !entry.isIntersecting && entry.boundingClientRect.top < 0;
      update();
    }, { rootMargin: "-72px 0px 0px 0px" });
    heroWatch.observe(hero);
    const end = document.getElementById("final-cta");
    // Hides a little before the final call to action arrives, and stays hidden past it.
    const endWatch = end && new IntersectionObserver(([entry]) => {
      nearEnd = entry.isIntersecting || entry.boundingClientRect.top < 0;
      update();
    }, { rootMargin: "0px 0px 30% 0px" });
    if (end) endWatch?.observe(end);
    return () => { heroWatch.disconnect(); endWatch?.disconnect(); };
  }, []);

  if (isSignedIn || typeof document === "undefined") return null;
  return createPortal(
    <div
      data-testid="sticky-mobile-cta"
      className={`fixed right-4 z-40 md:hidden [body[data-cookie-banner=open]_&]:hidden ${show ? "" : "hidden"}`}
      style={{ bottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
    >
      <Link href="/sign-up" className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-[background-color,transform] duration-fast ease-out hover:bg-primary-hover active:bg-primary-active motion-safe:active:scale-[0.98] ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-normal motion-safe:ease-out">
        {SIGN_UP_LABEL}<span className="ml-1.5 font-normal">· {NO_CARD}</span>
      </Link>
    </div>,
    document.body,
  );
}
