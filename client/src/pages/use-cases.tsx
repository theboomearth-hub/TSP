import { SEO } from "@/components/seo";
import { CallToAction, CalmPage, CardLinkGrid, Container, PageIntro, Section, SectionTitle } from "@/components/marketing/calm-page";
import { AUDIENCE_SECTIONS } from "@shared/audience-pages";
import { USE_CASES } from "@shared/use-cases";

export default function UseCasesPage() {
  return (
    <CalmPage>
      <SEO
        title="Use Cases"
        canonical="/use-cases"
        description="Explore how TheSocialPundit helps professionals turn industry news into thoughtful LinkedIn posts, in their voice and under their control."
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "TheSocialPundit use cases",
          url: "https://www.thesocialpundit.com/use-cases",
          hasPart: USE_CASES.map(useCase => ({
            "@type": "WebPage",
            name: useCase.label,
            url: `https://www.thesocialpundit.com/use-cases/${useCase.slug}`,
          })),
        }}
      />
      <PageIntro centered title="Start with the outcome." intro="Pick the goal that feels hardest today." />

      <Section labelledBy="use-case-grid-title" tone="muted">
        <Container>
          <SectionTitle id="use-case-grid-title" title="Choose your goal" />
          <div className="mt-10">
            <CardLinkGrid testId="use-case-list" links={USE_CASES.map(useCase => ({ href: `/use-cases/${useCase.slug}`, label: useCase.label, description: useCase.headline }))} />
          </div>
        </Container>
      </Section>

      <Section labelledBy="use-case-browse-title">
        <Container>
          <SectionTitle id="use-case-browse-title" title="Or start from who you are" />
          <div className="mt-10">
            <CardLinkGrid columns={2} links={(["roles", "industries"] as const).map(kind => ({ href: AUDIENCE_SECTIONS[kind].path, label: `By ${AUDIENCE_SECTIONS[kind].singular}`, description: AUDIENCE_SECTIONS[kind].headline }))} />
          </div>
          <div className="mt-20 md:mt-28"><CallToAction /></div>
        </Container>
      </Section>
    </CalmPage>
  );
}
