import { useRef, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight, Check } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { Button } from "@/components/ui/button";
import { useIsSignedIn } from "@/lib/dev-auth";
import { cn } from "@/lib/utils";
import { useReveal, useStagger } from "@/components/motion/entrance";
import { useSmoothDetails } from "@/components/motion/disclosure";
import { CARD_HOVER, PRESS, UNDERLINE_ON_HOVER, UNDERLINE_PRIMARY } from "@/components/motion/tokens";

/**
 * The inner marketing pages' visual language, matching the home page: big Poppins headings, one
 * short line under each, 6px cards with a hairline border and no shadow, pill buttons, alternating
 * light surfaces, product vignettes instead of paragraphs. Pricing, how-it-works, use-case, role,
 * industry, compare, hub, tool and blog pages compose these pieces.
 */

/** Page title. One per page. */
export const displayHeading = "font-heading text-[clamp(2.75rem,6vw,4.5rem)] font-semibold leading-[1.02] tracking-[-0.03em] text-foreground text-balance break-words";
/** Page title beside a visual (role, industry, use-case, compare heroes), where long headlines must stay within about three lines. */
export const heroHeading = "font-heading text-[clamp(2.25rem,3.6vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.025em] text-foreground text-balance break-words";
/** Section title: the only other heading size on a page. */
export const sectionHeading = "font-heading text-[clamp(2rem,3.5vw,3rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-foreground text-balance break-words";
/** The one line under a heading. */
export const leadLine = "text-lg leading-[1.55] text-muted-foreground";
/** Card titles and labels. */
export const cardLabel = "text-[0.9375rem] font-semibold leading-6 text-foreground";
/** Card surface: hairline border, 6px corners, no shadow. Never nest one inside another. */
export const softCard = "rounded-card border border-border/70 bg-card";
/** For cards that are links: the border tints toward cobalt and the card lifts 2px (motion allowed only). */
export const hoverLift = CARD_HOVER;
/** Pill call-to-action sizing for Button, with the shared press. */
export const pill = `min-h-12 rounded-full px-6 text-[0.9375rem] font-semibold ${PRESS}`;
/** Inline text link: always underlined; the underline darkens on hover. */
export const textLink = `font-medium text-primary ${UNDERLINE_PRIMARY} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded-sm`;
/** Standalone quiet link with a 44px target; the underline fades in on hover. */
export const quietLink = `inline-flex min-h-11 items-center gap-1.5 rounded-full text-[0.9375rem] font-medium text-primary ${UNDERLINE_ON_HOVER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`;
/** An arrow that nudges right when its card or link is hovered (motion allowed only). */
const nudge = "transition-transform duration-fast ease-out motion-safe:group-hover:translate-x-1";

/** "Start free" for visitors, "Open your workspace" once signed in. */
export function useStartAction() {
  const isSignedIn = useIsSignedIn();
  return isSignedIn
    ? { label: "Open your workspace", href: "/dashboard" }
    : { label: "Start free", href: "/sign-up" };
}

/** The page's primary pill. */
export function StartButton({ testId, className }: { testId?: string; className?: string }) {
  const start = useStartAction();
  return (
    <Button asChild className={cn(pill, className)}>
      <Link href={start.href} data-testid={testId}>{start.label}<ArrowRight aria-hidden="true" /></Link>
    </Button>
  );
}

/** A quiet outline pill for the secondary action. */
export function SecondaryButton({ href, children, testId }: { href: string; children: ReactNode; testId?: string }) {
  return (
    <Button asChild variant="outline" className={cn(pill, "font-medium")}>
      <Link href={href} data-testid={testId}>{children}</Link>
    </Button>
  );
}

export function CalmPage({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="flex-1" data-testid={testId}>{children}</main>
      <SiteFooter />
    </div>
  );
}

/** Content column, about 1200px. `reading` keeps the same left edge but limits the measure. */
export function Container({ children, className, width = "wide" }: { children: ReactNode; className?: string; width?: "wide" | "reading" }) {
  return (
    <div className={cn("mx-auto w-full min-w-0 max-w-[75rem] px-4 sm:px-6 lg:px-8", width === "wide" && className)}>
      {width === "reading" ? <div className={cn("min-w-0 max-w-3xl", className)}>{children}</div> : children}
    </div>
  );
}

export function Section({ children, className, labelledBy, tone = "plain", testId }: {
  children: ReactNode; className?: string; labelledBy?: string; tone?: "plain" | "muted"; testId?: string;
}) {
  return (
    <section aria-labelledby={labelledBy} data-testid={testId}
      className={cn("py-20 md:py-28", tone === "muted" && "bg-muted/30", className)}>
      {children}
    </section>
  );
}

/** A section heading with its one supporting line. */
export function SectionTitle({ id, title, line, centered }: { id?: string; title: ReactNode; line?: ReactNode; centered?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useReveal(ref);
  return (
    <div ref={ref} className={cn("max-w-3xl", centered && "mx-auto text-center")}>
      <h2 id={id} className={sectionHeading}>{title}</h2>
      {line && <p className={cn(leadLine, "mt-4")}>{line}</p>}
    </div>
  );
}

export interface Crumb { href: string; label: string }

/**
 * H1, one short line, actions, and an optional visual beside it. With `visual`, the hero splits
 * into two columns on large screens; without it, the text is centred.
 */
export function PageIntro({ title, intro, breadcrumbs, current, children, actions, visual, testId, centered }: {
  title: ReactNode; intro?: ReactNode; breadcrumbs?: Crumb[]; current?: string; children?: ReactNode;
  actions?: ReactNode; visual?: ReactNode; testId?: string; centered?: boolean;
}) {
  const center = centered && !visual;
  return (
    <section className={cn("relative overflow-hidden pb-16 pt-14 md:pb-24 md:pt-20")}>
      {visual && <div className="pointer-events-none absolute right-[-10%] top-[-20%] h-[36rem] w-[36rem] rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.08),transparent)]" aria-hidden="true" />}
      <Container className={cn("relative", visual && "grid items-center gap-12 lg:grid-cols-[7fr_5fr] lg:gap-16", center && "text-center")}>
        <div className="min-w-0">
          {breadcrumbs && current && (
            <nav aria-label="Breadcrumb" className="mb-6 text-sm text-muted-foreground">
              <ol className={cn("flex flex-wrap items-center gap-x-2", center && "justify-center")}>
                {breadcrumbs.map(crumb => (
                  <li key={crumb.href} className="flex items-center gap-2">
                    <Link href={crumb.href} className={cn("inline-flex min-h-11 items-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", UNDERLINE_ON_HOVER)}>{crumb.label}</Link>
                    <span aria-hidden="true">/</span>
                  </li>
                ))}
                <li aria-current="page" className="inline-flex min-h-11 items-center text-foreground">{current}</li>
              </ol>
            </nav>
          )}
          <h1 className={cn(visual ? heroHeading : displayHeading, "max-w-4xl", center && "mx-auto")} data-testid={testId}>{title}</h1>
          {intro && <p className={cn(leadLine, "mt-6 max-w-[40rem]", center && "mx-auto")}>{intro}</p>}
          {actions && <div className={cn("mt-8 flex flex-wrap items-center gap-3", center && "justify-center")}>{actions}</div>}
          {children}
        </div>
        {visual && <div className="min-w-0">{visual}</div>}
      </Container>
    </section>
  );
}

/** Three short benefit cards. */
export function BenefitList({ items, className }: { items: ReadonlyArray<{ title: string; description: string }>; className?: string }) {
  const ref = useRef<HTMLUListElement>(null);
  useStagger(ref);
  return (
    <ul ref={ref} className={cn("mt-12 grid gap-6 md:grid-cols-3", className)}>
      {items.map(item => (
        <li key={item.title} className={cn(softCard, "min-w-0 p-7")}>
          <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
            <Check className="h-5 w-5" />
          </span>
          <h3 className={cn(cardLabel, "mt-5 text-lg")}>{item.title}</h3>
          <p className="mt-2 leading-[1.6] text-muted-foreground">{item.description}</p>
        </li>
      ))}
    </ul>
  );
}

/** The closing call to action: a soft cobalt tint, a short heading and one pill. */
export function CallToAction({ title = "Your next post starts here.", note = "Free plan, no card needed. Nothing posts without your approval.", testId }: {
  title?: string; note?: string; testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useReveal(ref);
  return (
    <div ref={ref} className="rounded-card bg-primary/5 px-6 py-14 text-center sm:px-10 md:py-20">
      <h2 className={cn(sectionHeading, "mx-auto max-w-2xl")}>{title}</h2>
      <p className={cn(leadLine, "mx-auto mt-4 max-w-xl")}>{note}</p>
      <div className="mt-8 flex justify-center"><StartButton testId={testId} /></div>
    </div>
  );
}

/** Questions as quiet disclosure rows. Kept on the page so FAQ structured data matches it. */
export function FaqList({ faqs, renderAnswer }: {
  faqs: ReadonlyArray<{ question: string; answer: string }>;
  renderAnswer?: (faq: { question: string; answer: string }) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useReveal(ref);
  return (
    <div ref={ref} className="divide-y border-y">
      {faqs.map(faq => <FaqItem key={faq.question} question={faq.question}>{renderAnswer ? renderAnswer(faq) : faq.answer}</FaqItem>)}
    </div>
  );
}

/** One question: a native disclosure (the answer stays in the page) that opens and closes smoothly. */
function FaqItem({ question, children }: { question: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useSmoothDetails(ref);
  return (
    <details ref={ref} className="group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-3 text-[0.9375rem] font-semibold text-foreground transition-colors duration-fast hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{question}</span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-lg leading-none text-muted-foreground transition-transform duration-normal ease-out group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
      </summary>
      <div data-details-content="">
        <p className="max-w-[65ch] pb-5 pr-10 leading-[1.6] text-muted-foreground">{children}</p>
      </div>
    </details>
  );
}

/** A FAQ block: heading on the left, questions on the right. */
export function FaqSection({ id = "faq-title", title = "Questions", faqs, renderAnswer, tone, aside }: {
  id?: string; title?: string; tone?: "plain" | "muted"; aside?: ReactNode;
  faqs: ReadonlyArray<{ question: string; answer: string }>;
  renderAnswer?: (faq: { question: string; answer: string }) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useReveal(ref);
  return (
    <Section labelledBy={id} tone={tone}>
      <Container className="grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
        <div ref={ref}>
          <h2 id={id} className={sectionHeading}>{title}</h2>
          {aside}
        </div>
        <FaqList faqs={faqs} renderAnswer={renderAnswer} />
      </Container>
    </Section>
  );
}

export interface CardLink { href: string; label: string; description?: string; testId?: string; meta?: ReactNode }

/** Link cards in a grid: label, one short line, an arrow. */
export function CardLinkGrid({ links, columns = 3, testId }: { links: ReadonlyArray<CardLink>; columns?: 2 | 3 | 4; testId?: string }) {
  const ref = useRef<HTMLUListElement>(null);
  useStagger(ref);
  return (
    <ul ref={ref} data-testid={testId} className={cn("grid gap-5 sm:grid-cols-2", columns === 3 && "lg:grid-cols-3", columns === 4 && "lg:grid-cols-4")}>
      {links.map(link => (
        <li key={link.href} className="min-w-0">
          <Link href={link.href} data-testid={link.testId}
            className={cn(softCard, hoverLift, "group flex h-full min-h-11 flex-col p-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2")}>
            {link.meta}
            {link.description ? (
              <>
                <span className={cn(cardLabel, "text-lg")}>{link.label}</span>
                <span className="mt-2 flex-1 leading-[1.6] text-muted-foreground">{link.description}</span>
                <ArrowRight className={cn("mt-5 h-5 w-5 text-primary", nudge)} aria-hidden="true" />
              </>
            ) : (
              <span className="flex items-center justify-between gap-3">
                <span className={cn(cardLabel, "text-lg")}>{link.label}</span>
                <ArrowRight className={cn("h-5 w-5 shrink-0 text-primary", nudge)} aria-hidden="true" />
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Compact list of links, used where a grid of cards would be too much. */
export function LinkList({ links, columns = 1, testId }: {
  links: ReadonlyArray<{ href: string; label: string; description?: string; testId?: string }>;
  columns?: 1 | 2 | 3;
  testId?: string;
}) {
  const ref = useRef<HTMLUListElement>(null);
  useStagger(ref);
  return (
    <ul ref={ref} data-testid={testId} className={cn("grid gap-x-12 border-b", columns === 2 && "md:grid-cols-2", columns === 3 && "md:grid-cols-2 lg:grid-cols-3")}>
      {links.map(link => (
        <li key={link.href} className="min-w-0 border-t">
          <Link href={link.href} data-testid={link.testId}
            className="group flex min-h-11 items-start justify-between gap-4 rounded-sm py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="min-w-0">
              <span className="block font-medium text-foreground underline decoration-transparent underline-offset-4 transition-[color,text-decoration-color] duration-fast ease-out group-hover:text-primary group-hover:decoration-current">{link.label}</span>
              {link.description && <span className="mt-1 block text-[0.9375rem] leading-[1.6] text-muted-foreground">{link.description}</span>}
            </span>
            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-[transform,color] duration-fast ease-out group-hover:text-primary motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** "Related" block: a heading and a few link cards. */
export function RelatedLinks({ title, links, id = "related-title", columns = 3 }: {
  title: string; id?: string; columns?: 2 | 3 | 4;
  links: ReadonlyArray<CardLink>;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useReveal(ref);
  if (!links.length) return null;
  return (
    <div>
      <h2 ref={ref} id={id} className={sectionHeading}>{title}</h2>
      <div className="mt-10"><CardLinkGrid links={links} columns={columns} /></div>
    </div>
  );
}

/** First sentence of a longer text, for single-line leads drawn from existing content. */
export function firstSentence(text: string) {
  const match = text.match(/^.+?[.!?](?=\s|$)/);
  return match ? match[0] : text;
}
