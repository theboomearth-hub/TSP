import { useParams } from "wouter";
import { SEO } from "@/components/seo";
import {
  BenefitList, CallToAction, CalmPage, Container, FaqSection, PageIntro, RelatedLinks, Section, SecondaryButton, SectionTitle, StartButton, firstSentence,
} from "@/components/marketing/calm-page";
import { ApproveVignette, DraftVignette } from "@/components/marketing/vignettes";
import NotFound from "@/pages/not-found";
import { getUseCase, USE_CASES } from "@shared/use-cases";

/** One illustrative draft opening per use case. Generic on purpose: no real people, firms or figures. */
const EXAMPLES: Record<string, { opening: string; source: string; approve?: boolean }> = {
  "thought-leadership": { opening: "Buyers now make up their minds before the first call.", source: "Business press" },
  "professional-content-creation": { opening: "Most onboarding emails are written for the company, not the customer.", source: "Your own idea" },
  "multi-platform-publishing": { opening: "New short-term rental rules aren't only a problem for hosts.", source: "Regional news", approve: true },
};

export default function UseCasePage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const useCase = getUseCase(slug);
  if (!useCase) return <NotFound />;

  const canonical = `https://www.thesocialpundit.com/use-cases/${useCase.slug}`;
  const related = USE_CASES.filter(candidate => candidate.slug !== useCase.slug);
  const example = EXAMPLES[useCase.slug] ?? EXAMPLES["thought-leadership"];
  const label = `An example draft for ${useCase.label.toLowerCase()}: ${example.opening}`;

  return (
    <CalmPage>
      <SEO
        title={useCase.seoTitle.replace(" | TheSocialPundit", "")}
        canonical={`/use-cases/${useCase.slug}`}
        description={useCase.metaDescription}
        jsonLd={[
          {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: "https://www.thesocialpundit.com/" },
              { "@type": "ListItem", position: 2, name: "Use cases", item: "https://www.thesocialpundit.com/use-cases" },
              { "@type": "ListItem", position: 3, name: useCase.label, item: canonical },
            ],
          },
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: useCase.faqs.map(faq => ({
              "@type": "Question",
              name: faq.question,
              acceptedAnswer: { "@type": "Answer", text: faq.answer },
            })),
          },
        ]}
      />
      <PageIntro
        breadcrumbs={[{ href: "/", label: "Home" }, { href: "/use-cases", label: "Use cases" }]}
        current={useCase.label}
        title={useCase.headline}
        intro={firstSentence(useCase.introduction)}
        actions={<><StartButton /><SecondaryButton href="/how-it-works">See how it works</SecondaryButton></>}
        visual={example.approve
          ? <ApproveVignette animate opening={example.opening} label={label} className="mx-auto max-w-xl" />
          : <DraftVignette animate opening={example.opening} source={example.source} label={label} className="mx-auto max-w-xl" />}
      />

      <Section labelledBy="outcomes-title" tone="muted">
        <Container>
          <SectionTitle id="outcomes-title" title="A better process creates better work." />
          <BenefitList items={useCase.outcomes} />
        </Container>
      </Section>

      <FaqSection id="faq-title" title="Questions before you begin" faqs={useCase.faqs} />

      <Section tone="muted" labelledBy="related-title">
        <Container>
          <RelatedLinks title="Explore another starting point" columns={2}
            links={related.map(candidate => ({ href: `/use-cases/${candidate.slug}`, label: candidate.label, description: firstSentence(candidate.metaDescription) }))} />
        </Container>
      </Section>

      <Section>
        <Container><CallToAction /></Container>
      </Section>
    </CalmPage>
  );
}
