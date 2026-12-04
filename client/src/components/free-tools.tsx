import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { CardLinkGrid, FaqList, cardLabel, pill, quietLink, sectionHeading, useStartAction } from "@/components/marketing/calm-page";
import { track } from "@/lib/analytics-consent";
import { cn } from "@/lib/utils";
import { FREE_TOOLS, FREE_TOOLS_HUB_PATH } from "@shared/free-tools";
import type { FreeToolFaq } from "@shared/free-tool-schema";
import { Reveal } from "@/components/motion/reveal";

export function ToolFaqSection({ faqs }: { faqs: readonly FreeToolFaq[] }) {
  return (
    <section className="py-20 md:py-28" aria-labelledby="tool-faq-title">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <Reveal><h2 id="tool-faq-title" className={cn(sectionHeading, "mb-8")}>Frequently asked questions</h2></Reveal>
        <FaqList faqs={faqs} />
      </div>
    </section>
  );
}

/** The sign-up pitch shown under a tool's result. `tool` labels the analytics event. */
export function ToolSignupCta({ tool, placement = "result" }: { tool: string; placement?: string }) {
  const start = useStartAction();
  return (
    <div className="rounded-card bg-primary/5 p-6">
      <p className={cardLabel}>Want ready-to-post drafts every week, in your own voice?</p>
      <p className="mt-1 text-[0.9375rem] leading-[1.6] text-muted-foreground">TheSocialPundit finds the news that matters in your field, drafts posts the way you write, and schedules them after you approve.</p>
      <Button asChild className={cn(pill, "mt-5")}>
        <Link href={start.href} onClick={() => track("tool_signup_click", { tool, placement })} data-testid={`link-${tool}-signup`}>{start.label}</Link>
      </Button>
    </div>
  );
}

/** Links every other free tool, so each tool page passes visitors and link equity to the rest. */
export function MoreFreeTools({ current }: { current: string }) {
  const others = FREE_TOOLS.filter(tool => tool.path !== current);
  return (
    <section className="bg-muted/30 py-20 md:py-28" aria-labelledby="more-free-tools">
      <div className="mx-auto w-full max-w-[75rem] px-4 sm:px-6 lg:px-8">
        <Reveal className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <h2 id="more-free-tools" className={sectionHeading}>More free LinkedIn tools</h2>
          <Link href={FREE_TOOLS_HUB_PATH} className={quietLink}>See all free tools</Link>
        </Reveal>
        <CardLinkGrid links={others.map(tool => ({ href: tool.path, label: tool.name, description: tool.summary, testId: `link-tool-${tool.path.split("/").pop()}` }))} />
      </div>
    </section>
  );
}
