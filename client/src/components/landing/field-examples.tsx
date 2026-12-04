import { useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Check, Link2, PenLine, Sparkles } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useReveal } from "@/components/motion/entrance";
import { SWAP_IN } from "@/components/motion/tokens";
import { FIELD_TABS } from "./landing-content";
import { CARD, CONTAINER, H2, Photo, QUIET_LINK, SECTION, SMALL, TINY_LINK, UI_PILL } from "./landing-ui";

/**
 * Five fields as pill tabs (arrow keys move between them). Each panel pairs a decorative photo
 * with a floating card of real product UI, and three short bullets. The first field is the
 * default, so it is in the prerendered HTML.
 */
export function FieldTabs() {
  const [field, setField] = useState(FIELD_TABS.fields[0].key);
  const [chosen, setChosen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  useReveal(title);
  useReveal(tabs);

  return (
    <section id="fields" aria-labelledby="fields-title" className={cn(SECTION, "scroll-mt-16 bg-background")} data-testid="section-fields">
      <div className={CONTAINER}>
        <h2 ref={title} id="fields-title" className={cn(H2, "mx-auto max-w-3xl text-center")}>{FIELD_TABS.title}</h2>

        <Tabs ref={tabs} value={field} onValueChange={value => { setField(value); setChosen(true); }} className="mt-10 flex flex-col items-center">
          <TabsList aria-label={FIELD_TABS.pickerLabel} className="h-auto max-w-full gap-1 rounded-card bg-muted/70 p-1.5 sm:rounded-full">
            {FIELD_TABS.fields.map(item => (
              <TabsTrigger
                key={item.key}
                value={item.key}
                className="min-h-11 rounded-full border border-transparent px-4 text-[0.9375rem] font-medium text-muted-foreground transition-[background-color,border-color,color,transform] duration-normal ease-out hover:bg-transparent hover:text-foreground motion-safe:active:scale-[0.98] data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:text-foreground sm:px-5"
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {/* Only the newly chosen panel fades in (180ms). The leaving panel must not carry the
              animation, or Radix keeps it mounted until the animation ends and both panels stack. */}
          {FIELD_TABS.fields.map(item => (
            <TabsContent key={item.key} value={item.key} data-testid={`field-panel-${item.key}`}
              className={cn("mt-10 w-full rounded-card md:mt-12", chosen && item.key === field && SWAP_IN)}>
              <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-12 lg:grid-cols-12 lg:gap-16">
                <div className="relative min-w-0 lg:col-span-7">
                  <Photo name={item.photo} sizes="(min-width: 1280px) 700px, (min-width: 1024px) 56vw, 100vw" className="aspect-[4/3] lg:aspect-[3/2]" />
                  {/* Real product UI over the photo's corner; on phones it tucks under the photo instead. */}
                  <div className={cn(CARD, "relative mx-4 -mt-20 p-5 sm:mx-auto sm:max-w-sm lg:absolute lg:-bottom-10 lg:-right-10 lg:mx-0 lg:mt-0 lg:w-[22rem]")} data-product-ui="">
                    <p className="flex items-center gap-1.5 text-[0.8125rem] font-medium text-primary">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{FIELD_TABS.cardTitle}
                    </p>
                    <p className="mt-1.5 text-[0.9375rem] font-semibold leading-snug text-foreground">{item.story}</p>
                    <div className="my-4 h-px bg-border" />
                    <p className={cn(SMALL, "flex items-center gap-1.5")}><PenLine className="h-3.5 w-3.5" aria-hidden="true" />{FIELD_TABS.draftTitle}</p>
                    <p className="mt-1 text-[0.9375rem] leading-relaxed text-foreground">{item.excerpt}</p>
                    <span className={cn(UI_PILL, "mt-3 bg-muted text-foreground")}><Link2 className="h-3.5 w-3.5" aria-hidden="true" />{FIELD_TABS.sourcePrefix} {item.source}</span>
                  </div>
                </div>
                <div className="min-w-0 lg:col-span-5">
                  <h3 className="font-heading text-[1.625rem] font-semibold leading-tight tracking-[-0.01em] text-foreground">{item.label}</h3>
                  <ul className="mt-6 space-y-4">
                    {item.bullets.map(bullet => (
                      <li key={bullet} className="flex gap-3 text-lg leading-[1.5] text-foreground">
                        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/10 text-primary" aria-hidden="true"><Check className="h-3.5 w-3.5" /></span>
                        {bullet}
                      </li>
                    ))}
                  </ul>
                  <Link href={item.href} className={cn(QUIET_LINK, "mt-6")}>{item.more}<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
                </div>
              </div>
            </TabsContent>
          ))}
        </Tabs>

        <nav aria-label="Browse by role or industry" className="mt-10 flex justify-center gap-4 lg:mt-14">
          <Link href="/roles" className={TINY_LINK}>{FIELD_TABS.allRoles}</Link>
          <Link href="/industries" className={TINY_LINK}>{FIELD_TABS.allIndustries}</Link>
        </nav>
      </div>
    </section>
  );
}
