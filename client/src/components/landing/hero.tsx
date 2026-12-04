import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsSignedIn } from "@/lib/dev-auth";
import { cleanFocus, PENDING_FOCUS_MAX, rememberPendingFocus } from "@/lib/pending-focus";
import { HERO, SIGN_UP_LABEL, WORKSPACE_LABEL } from "./landing-content";
import { PRESS } from "@/components/motion/tokens";
import { CONTAINER, CTA_PILL, H1, HERO_FOCUS_ID, SMALL, SUBLINE } from "./landing-ui";
import { ProductDemo } from "./product-demo";

const HINT_ID = `${HERO_FOCUS_ID}-hint`;

/** One line, like a search bar, with the button inside. Setup picks the sentence up after sign-up. */
function FocusForm() {
  const [, navigate] = useLocation();
  const [text, setText] = useState("");
  const [hint, setHint] = useState("");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cleanFocus(text)) {
      setHint(HERO.tooShort);
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    rememberPendingFocus(text);
    navigate("/sign-up");
  };

  return (
    <form onSubmit={submit} noValidate className="w-full max-w-2xl text-left" data-testid="form-hero-focus">
      <label htmlFor={HERO_FOCUS_ID} className="mb-2 block pl-5 text-[0.9375rem] font-medium text-muted-foreground">{HERO.focusLabel}</label>
      <div className="flex flex-col gap-2 rounded-card border border-border bg-card p-2 transition-colors duration-normal ease-out focus-within:border-primary/40 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2 sm:flex-row sm:items-center sm:rounded-full">
        <input
          id={HERO_FOCUS_ID}
          type="text"
          value={text}
          maxLength={PENDING_FOCUS_MAX}
          autoComplete="off"
          placeholder={HERO.focusPlaceholder}
          aria-describedby={HINT_ID}
          aria-invalid={hint ? true : undefined}
          onChange={event => { setText(event.target.value); if (hint && cleanFocus(event.target.value)) setHint(""); }}
          className="h-12 min-w-0 flex-1 rounded-full bg-transparent px-4 text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-[1.0625rem]"
        />
        <Button type="submit" size="lg" className={`h-12 shrink-0 rounded-full px-6 text-base ${PRESS}`} data-testid="button-hero-set-me-up">
          {HERO.submit}<ArrowRight aria-hidden="true" />
        </Button>
      </div>
      <p id={HINT_ID} aria-live="polite" className={hint ? "mt-3 pl-5 text-sm text-destructive" : "sr-only"}>{hint}</p>
    </form>
  );
}

/** The product demo with a soft cobalt glow behind it. */
export function HeroVisual() {
  return (
    <div className="relative isolate mx-auto w-full max-w-[68.75rem]">
      <div className="pointer-events-none absolute inset-x-0 -bottom-16 -top-24 -z-10 bg-[radial-gradient(55%_55%_at_50%_45%,hsl(var(--primary)/0.08),transparent_75%)]" aria-hidden="true" />
      <ProductDemo windowTestId="hero-visual" />
    </div>
  );
}

export function Hero() {
  const isSignedIn = useIsSignedIn();
  return (
    <section id="hero" aria-labelledby="hero-title" className="relative overflow-hidden bg-background pb-20 pt-12 md:pb-24 md:pt-16" data-testid="section-hero">
      <div className={`${CONTAINER} flex flex-col items-center text-center`}>
        <h1 id="hero-title" className={`${H1} max-w-4xl`} data-testid="text-hero-headline">{HERO.headline}</h1>
        <p className={`${SUBLINE} mt-6 max-w-xl text-balance md:text-xl`}>{HERO.subline}</p>
        <div className="mt-10 flex w-full flex-col items-center" id="hero-cta">
          {isSignedIn ? (
            <Button asChild size="lg" className={CTA_PILL} data-testid="button-dashboard">
              <Link href="/dashboard">{WORKSPACE_LABEL}<ArrowRight aria-hidden="true" /></Link>
            </Button>
          ) : (
            <>
              <FocusForm />
              <p className="mt-3 text-[0.9375rem] text-muted-foreground">
                {HERO.or}{" "}
                <Link href="/sign-up" className="inline-flex min-h-11 items-center rounded-full px-1 font-medium text-foreground underline decoration-border underline-offset-4 transition-[text-decoration-color] duration-fast ease-out hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="button-cta-primary">
                  {SIGN_UP_LABEL}
                </Link>
              </p>
              <p className={SMALL}>{HERO.trust}</p>
            </>
          )}
        </div>
      </div>
      <div className={`${CONTAINER} mt-14 md:mt-16`}>
        <HeroVisual />
      </div>
    </section>
  );
}
