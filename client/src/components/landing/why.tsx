import { useRef } from "react";
import { cn } from "@/lib/utils";
import { useStagger } from "@/components/motion/entrance";
import { FACTS } from "./landing-content";
import { CONTAINER } from "./landing-ui";

/*
 * Honest facts in big type, where other sites put a stats band (this file used to hold the
 * "Why" section). Only things we can stand behind: no counts, ratings or customer claims.
 */
export function HonestFacts() {
  const facts = useRef<HTMLDListElement>(null);
  useStagger(facts);
  return (
    <section aria-labelledby="facts-title" className="border-y border-primary/10 bg-primary/5 py-16 md:py-20" data-testid="section-facts">
      <h2 id="facts-title" className="sr-only">{FACTS.title}</h2>
      <div className={CONTAINER}>
        <dl ref={facts} className="grid gap-10 text-center sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-primary/10">
          {FACTS.facts.map(fact => (
            <div key={fact.big} className="flex flex-col items-center px-6">
              {/* The caption is the term and the big word its value, so it reads "LinkedIn connection: Official". */}
              <dt className="order-2 mt-2 text-[0.9375rem] text-muted-foreground">{fact.caption}</dt>
              <dd className={cn("order-1 font-heading text-[clamp(2.5rem,4.5vw,3.75rem)] font-semibold leading-none tracking-[-0.03em] text-foreground")}>{fact.big}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
