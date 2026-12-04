import { useRef } from "react";
import { Link } from "wouter";
import { ArrowRight, Newspaper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsSignedIn } from "@/lib/dev-auth";
import { cn } from "@/lib/utils";
import { FINAL_CTA, SIGN_UP_LABEL, WORKSPACE_LABEL } from "./landing-content";
import { useReveal } from "@/components/motion/entrance";
import { PRESS } from "@/components/motion/tokens";
import { CARD, CONTAINER, CTA_PILL, H2, Photo, SECTION, SMALL } from "./landing-ui";

/** A split panel on a soft tint: one line and one button, beside the morning photo. No dark band. */
export function FinalCTA() {
  const isSignedIn = useIsSignedIn();
  const panel = useRef<HTMLDivElement>(null);
  useReveal(panel);
  return (
    <section id="final-cta" aria-labelledby="final-cta-title" className={cn(SECTION, "bg-background")} data-testid="section-final-cta">
      <div className={CONTAINER}>
        <div ref={panel} className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 overflow-hidden rounded-card border border-primary/10 bg-primary/5 p-6 sm:p-10 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] md:gap-12 lg:px-16 lg:py-12">
          <div className="flex flex-col items-center text-center md:items-start md:text-left">
            <h2 id="final-cta-title" className={cn(H2, "max-w-xl")}>{FINAL_CTA.title}</h2>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3 md:justify-start">
              {isSignedIn ? (
                <Button asChild size="lg" className={CTA_PILL} data-testid="link-final-cta-dashboard">
                  <Link href="/dashboard">{WORKSPACE_LABEL}<ArrowRight aria-hidden="true" /></Link>
                </Button>
              ) : (
                <Button asChild size="lg" className={CTA_PILL} data-testid="link-final-cta-signup">
                  <Link href="/sign-up">{SIGN_UP_LABEL}<ArrowRight aria-hidden="true" /></Link>
                </Button>
              )}
              <Button asChild variant="ghost" size="lg" className={`h-12 rounded-full px-5 text-base ${PRESS}`}>
                <Link href="/pricing">{FINAL_CTA.pricing}</Link>
              </Button>
            </div>
            {!isSignedIn && <p className={cn(SMALL, "mt-4")}>{FINAL_CTA.trust}</p>}
          </div>

          <div className="relative mx-auto w-full max-w-sm md:mr-0 md:max-w-xs">
            <Photo name="hero" sizes="(min-width: 768px) 384px, 90vw" className="aspect-[4/3] object-[50%_30%] md:aspect-square" />
            <div className={cn(CARD, "absolute -left-2 bottom-6 flex items-center gap-3 py-3 pl-3 pr-5 sm:-left-8")} data-product-ui="">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-primary/10 text-primary" aria-hidden="true"><Newspaper className="h-5 w-5" /></span>
              <span>
                <span className="block text-sm font-semibold text-foreground">{FINAL_CTA.notification.title}</span>
                <span className={cn(SMALL, "block")}>{FINAL_CTA.notification.meta}</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
