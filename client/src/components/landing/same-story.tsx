import { useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Link2, Newspaper } from "lucide-react";
import { cn } from "@/lib/utils";
import { useReveal } from "@/components/motion/entrance";
import { PRESS, SWAP_IN } from "@/components/motion/tokens";
import { SAME_STORY } from "./landing-content";
import { CARD, CONTAINER, H2, SECTION, SMALL, UI_PILL } from "./landing-ui";

const ROUND_BUTTON = `grid h-11 w-11 place-items-center rounded-full border border-border bg-card text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${PRESS}`;

/**
 * The same story written two ways. A carousel moved only by Previous and Next (no autoplay),
 * with its position announced politely. Only the current slide is rendered.
 */
export function SameStory() {
  const examples = SAME_STORY.examples;
  const [index, setIndex] = useState(0);
  const [moved, setMoved] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const carousel = useRef<HTMLDivElement>(null);
  useReveal(title);
  useReveal(carousel);
  const example = examples[index];
  const position = `${index + 1} ${SAME_STORY.of} ${examples.length}`;
  const go = (step: number) => { setMoved(true); setIndex(current => (current + step + examples.length) % examples.length); };

  return (
    <section id="same-story" aria-labelledby="same-story-title" className={cn(SECTION, "scroll-mt-16 bg-background")} data-testid="section-same-story">
      <div className={CONTAINER}>
        <h2 ref={title} id="same-story-title" className={cn(H2, "mx-auto max-w-4xl text-center")}>{SAME_STORY.title}</h2>

        <div ref={carousel} role="region" aria-roledescription="carousel" aria-label={SAME_STORY.carouselLabel} className="mt-12 md:mt-14">
          <div role="group" aria-roledescription="slide" aria-label={`${position}: ${example.label}`} key={example.key}
            className={moved ? SWAP_IN : undefined} data-testid="same-story-slide">
            <p className="mx-auto flex w-fit max-w-full items-center gap-2 rounded-full border border-border/80 bg-card px-4 py-2 text-[0.8125rem] text-muted-foreground" data-product-ui="">
              <Newspaper className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0"><span className="font-medium text-foreground">{SAME_STORY.storyPrefix}</span> {example.story} · {example.source}</span>
            </p>

            <div className="mt-8 grid items-start gap-5 md:grid-cols-2 md:gap-6">
              <figure className="rounded-card border border-dashed border-border bg-muted/40 p-6 md:p-8" data-testid="post-generic">
                <figcaption className={cn(UI_PILL, "border border-border bg-card font-medium text-muted-foreground")}>{SAME_STORY.genericLabel}</figcaption>
                <div className="mt-5 flex items-center gap-3" aria-hidden="true">
                  <span className="h-9 w-9 rounded-full bg-border" />
                  <span className="space-y-1.5"><span className="block h-2 w-24 rounded-full bg-border" /><span className="block h-2 w-16 rounded-full bg-border" /></span>
                </div>
                <blockquote className="mt-4 whitespace-pre-line text-[0.9375rem] leading-relaxed text-muted-foreground" data-product-ui="">{example.generic}</blockquote>
              </figure>

              <figure className={cn(CARD, "p-6 md:p-8")} data-testid="post-take">
                <figcaption className={cn(UI_PILL, "bg-primary/10 font-medium text-primary")}>{SAME_STORY.takeLabel}</figcaption>
                <div className="mt-5 flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary" aria-hidden="true">Y</span>
                  <span className="text-sm font-semibold text-foreground" data-product-ui="">{SAME_STORY.you}</span>
                </div>
                <blockquote className="mt-4 text-base leading-relaxed text-foreground" data-product-ui="">{example.take}</blockquote>
                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2" data-product-ui="">
                  <span className={cn(UI_PILL, "bg-muted text-foreground")}><Link2 className="h-3.5 w-3.5" aria-hidden="true" />{SAME_STORY.sourcePrefix} {example.source}</span>
                  <span className={cn(SMALL, "inline-flex items-center gap-1.5")}><Check className="h-4 w-4 text-success" aria-hidden="true" />{SAME_STORY.checked}</span>
                </div>
              </figure>
            </div>
          </div>

          <div className="mt-8 flex items-center justify-center gap-4">
            <button type="button" onClick={() => go(-1)} aria-label={SAME_STORY.previous} className={ROUND_BUTTON} data-testid="button-same-story-previous">
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <p aria-live="polite" className="min-w-[4.5rem] text-center text-[0.9375rem] tabular-nums text-muted-foreground" data-testid="same-story-position">{position}</p>
            <button type="button" onClick={() => go(1)} aria-label={SAME_STORY.next} className={ROUND_BUTTON} data-testid="button-same-story-next">
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <p className="mx-auto mt-6 max-w-xl text-center text-[0.9375rem] text-muted-foreground">{SAME_STORY.caption}</p>
      </div>
    </section>
  );
}
