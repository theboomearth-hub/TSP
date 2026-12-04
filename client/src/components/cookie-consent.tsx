import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { PRESS } from "@/components/motion/tokens";
import { COOKIE_SETTINGS_EVENT, readAnalyticsConsent, saveAnalyticsConsent, type AnalyticsConsent } from "@/lib/analytics-consent";

/** Asks once for analytics consent; "Cookie settings" in the footers reopens it. */
export function CookieConsent() {
  const [open, setOpen] = useState(() => readAnalyticsConsent() === null);
  const banner = useRef<HTMLElement>(null);

  useEffect(() => {
    const reopen = () => setOpen(true);
    window.addEventListener(COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  // While open, pad the page by the banner's height so the last buttons on any page can
  // scroll clear of it (on phones it otherwise covered "Create account" and "Save draft").
  // The data attribute lets pinned bars give way to the banner.
  useEffect(() => {
    const element = banner.current;
    if (!open || !element) return;
    const { body } = document;
    const fit = () => { body.style.paddingBottom = `${element.getBoundingClientRect().height}px`; };
    body.dataset.cookieBanner = "open";
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => { observer.disconnect(); body.style.paddingBottom = ""; delete body.dataset.cookieBanner; };
  }, [open]);

  if (!open) return null;
  const choose = (value: AnalyticsConsent) => { saveAnalyticsConsent(value); setOpen(false); };
  // One short line beside two equal buttons, so on a phone it stays a thin bar (about 60px)
  // and rejecting is exactly as easy as accepting.
  return (
    <section
      ref={banner}
      aria-label="Cookie consent"
      className="fixed inset-x-0 bottom-0 z-[60] border-t bg-card pt-2"
      style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom, 0px))" }}
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 sm:gap-3 sm:px-6 lg:px-8">
        <p className="min-w-0 flex-1 text-[0.8125rem] leading-5 text-foreground">
          Can we use analytics cookies to improve the site?{" "}
          <a href="/cookies" className="whitespace-nowrap rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">Cookie policy</a>
        </p>
        <div className="flex shrink-0 gap-2">
          <Button type="button" size="sm" variant="outline" className={`rounded-full px-3 ${PRESS}`} onClick={() => choose("denied")}>Reject</Button>
          <Button type="button" size="sm" variant="outline" className={`rounded-full px-3 ${PRESS}`} onClick={() => choose("granted")}>Accept</Button>
        </div>
      </div>
    </section>
  );
}
