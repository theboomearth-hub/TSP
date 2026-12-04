import type { ReactNode } from "react";
import { SEO } from "@/components/seo";
import {
  CallToAction, CalmPage, Container, PageIntro, Section, StartButton, leadLine, sectionHeading,
} from "@/components/marketing/calm-page";
import { ApproveVignette, DraftVignette, StoryVignette } from "@/components/marketing/vignettes";
import { ProductDemo } from "@/components/landing/product-demo";
import { cn } from "@/lib/utils";
import { Reveal } from "@/components/motion/reveal";

/** The home page's three steps. Each step: a name, one short line, one product vignette. */
const STEPS: ReadonlyArray<{ title: string; body: string; visual: ReactNode }> = [
  { title: "Pick a story", body: "Pundit reads your sources each morning. Choose the story worth your take.", visual: <StoryVignette animate /> },
  { title: "Get your take", body: "Pundit drafts your view in your tone and names the source.", visual: <DraftVignette animate /> },
  { title: "Approve and post", body: "Edit, then post or schedule to LinkedIn. Nothing goes out without you.", visual: <ApproveVignette animate /> },
];

export default function HowItWorks() {
  return (
    <CalmPage testId="section-how-it-works">
      <SEO
        title="How It Works: AI LinkedIn Posts From Industry News | TheSocialPundit"
        rawTitle
        canonical="/how-it-works"
        description="See how TheSocialPundit finds current news in your field, drafts thoughtful LinkedIn posts in your voice, and waits for your approval before publishing."
      />
      <PageIntro centered testId="text-how-it-works-headline"
        title="From industry news to your post."
        intro="Three steps. You approve every one."
        actions={<StartButton />}>
        <div className="mx-auto mt-14 max-w-4xl md:mt-16">
          <ProductDemo autoPlay windowTestId="how-it-works-demo" />
        </div>
      </PageIntro>

      <ol aria-label="The three steps">
        {STEPS.map((step, index) => (
          <li key={step.title} data-testid={`section-step-${index + 1}`}>
            <Section tone={index % 2 === 0 ? "muted" : "plain"} labelledBy={`step-${index + 1}-title`} className="overflow-hidden">
              <Container className="grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
                <Reveal className={cn("min-w-0", index % 2 === 1 && "lg:order-2")}>
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/10 font-heading text-lg font-semibold text-primary" aria-hidden="true">{index + 1}</span>
                  <h2 id={`step-${index + 1}-title`} className={cn(sectionHeading, "mt-6")}>
                    <span className="sr-only">Step {index + 1}: </span>{step.title}
                  </h2>
                  <p className={cn(leadLine, "mt-4 max-w-md")}>{step.body}</p>
                </Reveal>
                <Reveal delay={0.04} className={cn("relative mx-auto w-full min-w-0 max-w-xl", index % 2 === 1 && "lg:order-1")}>
                  <div className="pointer-events-none absolute -inset-16 rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.08),transparent)]" aria-hidden="true" />
                  <div className="relative">{step.visual}</div>
                </Reveal>
              </Container>
            </Section>
          </li>
        ))}
      </ol>

      <Section>
        <Container>
          <CallToAction title="Try it on today's news." testId="link-get-started-how-it-works" />
        </Container>
      </Section>
    </CalmPage>
  );
}
