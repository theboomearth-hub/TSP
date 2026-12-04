import { SEO } from "@/components/seo";
import { CallToAction, CalmPage, Container, PageIntro, Section, cardLabel, sectionHeading, softCard } from "@/components/marketing/calm-page";
import { cn } from "@/lib/utils";
import { Reveal, Stagger } from "@/components/motion/reveal";

const values = [
  {
    title: "Opinions, not summaries",
    description:
      "Generic AI content summarizes the news. We believe the only content worth posting takes a stance — so every draft is built to have a point of view.",
  },
  {
    title: "Your voice stays yours",
    description:
      "We draft, you decide. Nothing publishes without you reviewing it first — the AI is a starting point, never the final word.",
  },
  {
    title: "Built for the busy, not the marketer",
    description:
      "You're an expert in your field, not a content creator. TheSocialPundit exists so your expertise doesn't stay invisible just because you don't have time to write.",
  },
];

export default function AboutPage() {
  return (
    <CalmPage testId="section-about">
      <SEO
        title="About"
        canonical="/about"
        description="Why we built TheSocialPundit — and what we believe about AI-assisted professional content."
      />
      <div data-testid="section-about-hero">
        <PageIntro testId="text-about-title" title="Why we built TheSocialPundit"
          intro="The best professionals we know are terrible at self-promotion — not because they lack opinions, but because they don't have time to write them down." />
      </div>

      <Section className="pt-0 md:pt-0" testId="section-about-story">
        <Container width="reading">
          <Reveal className="space-y-5 text-lg leading-[1.6] text-muted-foreground">
            <p className="max-w-[65ch]">
              We kept meeting genuinely sharp people — founders, engineers, consultants, doctors — who
              had real, specific opinions about where their industry was headed, but hadn't posted
              anything in months. Not because they didn't care, but because turning a busy day into a
              well-formed, publish-ready take takes time most people don't have.
            </p>
            <p className="max-w-[65ch]">
              Meanwhile, the people who did post consistently were often the least informed — because
              consistency, not expertise, is what social platforms actually reward. That felt backwards.
            </p>
            <p className="max-w-[65ch]">
              TheSocialPundit is our attempt to fix that gap: read the news in your industry, draft an
              opinionated take in your voice, and hand it to you ready to review — so the people who
              actually know what they're talking about are the ones building an audience, not just the
              ones with the most spare time.
            </p>
          </Reveal>
        </Container>

        <Container className="mt-20 md:mt-28">
          <Reveal><h2 id="about-values-title" className={sectionHeading} data-testid="section-about-values">What we believe</h2></Reveal>
          <Stagger className="mt-10 grid gap-6 md:grid-cols-3">
            {values.map(value => (
              <li key={value.title} className={cn(softCard, "min-w-0 p-7")}>
                <h3 className={cn(cardLabel, "text-lg")}>{value.title}</h3>
                <p className="mt-2 leading-[1.6] text-muted-foreground">{value.description}</p>
              </li>
            ))}
          </Stagger>
        </Container>
      </Section>

      <Section testId="section-about-cta">
        <Container>
          <CallToAction title="We're just getting started." note="Start on the free plan today, with no card needed, and help us shape what comes next." testId="link-about-signup" />
        </Container>
      </Section>
    </CalmPage>
  );
}
