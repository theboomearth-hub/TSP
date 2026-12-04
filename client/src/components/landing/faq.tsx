import { useRef } from "react";
import { Link } from "wouter";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useReveal } from "@/components/motion/entrance";
import { UNDERLINE_ON_HOVER } from "@/components/motion/tokens";
import { FAQ_COPY, FAQS, faqJsonLd } from "./landing-content";
import { CONTAINER, H2, SECTION } from "./landing-ui";

// "<" escaped so an answer can never close the script element early.
const structuredData = JSON.stringify(faqJsonLd()).replace(/</g, "\\u003c");

/**
 * Five collapsed questions. The FAQPage data is built from the same list, so the two can't drift.
 * Answers open and close with the accordion keyframes (180ms, ease-out); under reduced motion they
 * simply appear, and the chevron turns without animating.
 */
export function FAQ() {
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useReveal(title);
  useReveal(list);
  return (
    <section id="faq" aria-labelledby="faq-title" className={cn(SECTION, "scroll-mt-16 bg-muted/30")} data-testid="section-faq">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData }} />
      <div className={cn(CONTAINER, "max-w-3xl")}>
        <h2 ref={title} id="faq-title" className={cn(H2, "text-center")}>{FAQ_COPY.title}</h2>
        <AccordionPrimitive.Root ref={list} type="single" collapsible className="mt-10 rounded-card border border-border/70 bg-card px-6 sm:px-8">
          {FAQS.map((faq, index) => (
            <AccordionPrimitive.Item key={faq.question} value={`item-${index}`} className="border-b last:border-b-0" data-testid={`accordion-faq-${index}`}>
              <AccordionPrimitive.Header className="flex">
                <AccordionPrimitive.Trigger className="group flex min-h-14 flex-1 items-center justify-between gap-4 rounded-sm py-4 text-left text-[1.0625rem] font-semibold text-foreground transition-colors duration-fast ease-out hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {faq.question}
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-normal ease-out group-data-[state=open]:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
                </AccordionPrimitive.Trigger>
              </AccordionPrimitive.Header>
              <AccordionPrimitive.Content className="overflow-hidden motion-safe:data-[state=closed]:animate-accordion-up motion-safe:data-[state=open]:animate-accordion-down">
                <div className="pb-6 text-base leading-[1.6] text-muted-foreground">{faq.answer}</div>
              </AccordionPrimitive.Content>
            </AccordionPrimitive.Item>
          ))}
        </AccordionPrimitive.Root>
        <p className="mt-6 text-center text-[0.9375rem] text-muted-foreground">
          {FAQ_COPY.more}{" "}
          <Link href="/contact" className={cn("inline-flex min-h-11 items-center rounded-full px-1 font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", UNDERLINE_ON_HOVER)}>{FAQ_COPY.contact}</Link>
        </p>
      </div>
    </section>
  );
}
