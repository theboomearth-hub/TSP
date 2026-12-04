import { useRef, type ImgHTMLAttributes } from "react";
import { Link } from "wouter";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { PRODUCT_CARDS, type ProductCardKey } from "./landing-content";
import { PRODUCT_SHOTS } from "./product-shots";
import { useFadeInOnLoad, useReveal, useStagger } from "@/components/motion/entrance";
import { CARD_HOVER } from "@/components/motion/tokens";
import { CONTAINER, H2, LABEL, SECTION } from "./landing-ui";

/*
 * The product grid (this file used to hold the How it works steps): six cards, each a real
 * screenshot of the app on a soft tint, peeking past the card's edge, then a label. Flat: no
 * shadows, hairline borders, 6px corners.
 */

/** How wide each screenshot sits, as a share of its card, so the useful part shows and the rest bleeds off. */
const SHOT_WIDTH: Record<ProductCardKey, string> = {
  feed: "w-[150%]",
  draft: "w-[112%]",
  plan: "w-[140%]",
  calendar: "w-[125%]",
  samples: "w-[175%]",
  sources: "w-[68%]",
};

/** A product screenshot that fades in (240ms) if it finishes loading late. */
function Shot(props: ImgHTMLAttributes<HTMLImageElement>) {
  const ref = useRef<HTMLImageElement>(null);
  useFadeInOnLoad(ref);
  return <img ref={ref} {...props} />;
}

export function ProductCards() {
  const title = useRef<HTMLHeadingElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  useReveal(title);
  useStagger(grid);
  return (
    <section id="product" aria-labelledby="product-title" className={cn(SECTION, "scroll-mt-16 bg-muted/30")} data-testid="section-product">
      <div className={CONTAINER}>
        <h2 ref={title} id="product-title" className={cn(H2, "mx-auto max-w-3xl text-center")}>{PRODUCT_CARDS.title}</h2>
        <ul ref={grid} className="mt-12 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 lg:gap-6">
          {PRODUCT_CARDS.cards.map(card => {
            const shot = PRODUCT_SHOTS[card.key];
            return (
              <li key={card.key} data-testid={`product-card-${card.key}`}
                className={cn("group relative flex min-w-0 flex-col overflow-hidden rounded-card border border-border/70 bg-card has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2", CARD_HOVER)}>
                <div className="relative aspect-[4/3] overflow-hidden bg-primary/5 lg:aspect-[16/10]">
                  <Shot
                    src={shot.src}
                    srcSet={shot.srcSet}
                    sizes="(min-width: 1024px) 640px, 70vw"
                    width={shot.width}
                    height={shot.height}
                    alt={card.alt}
                    loading="lazy"
                    decoding="async"
                    className={cn("absolute left-4 top-4 h-auto max-w-none rounded-card border border-border/70 bg-card sm:left-7 sm:top-7", SHOT_WIDTH[card.key])}
                  />
                </div>
                <div className="flex min-h-14 items-center justify-between gap-2 border-t border-border/70 px-4 py-3 sm:px-6 sm:py-4">
                  {/* The label is the link; its ::after stretches over the card so the whole card is clickable. */}
                  <Link href={PRODUCT_CARDS.href} className={cn(LABEL, "after:absolute after:inset-0 focus-visible:outline-none")}>{card.label}</Link>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-colors duration-fast group-hover:text-primary" aria-hidden="true" />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
