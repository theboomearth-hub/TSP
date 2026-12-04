import { SEO } from "@/components/seo";
import { CallToAction, CalmPage, CardLinkGrid, Container, PageIntro, Section, SectionTitle, firstSentence } from "@/components/marketing/calm-page";
import { AUDIENCE_SECTIONS, audienceHubJsonLd, audiencePagePath, type AudienceKind } from "@shared/audience-pages";

/** The /roles and /industries index pages. */
export default function AudienceHubPage({ kind }: { kind: AudienceKind }) {
  const section = AUDIENCE_SECTIONS[kind];
  const other = AUDIENCE_SECTIONS[kind === "roles" ? "industries" : "roles"];

  return (
    <CalmPage>
      <SEO
        title={section.seoTitle.replace(" | TheSocialPundit", "")}
        canonical={section.path}
        description={section.metaDescription}
        jsonLd={audienceHubJsonLd(kind)}
      />
      <PageIntro centered title={section.headline} intro={firstSentence(section.introduction)} />

      <Section labelledBy="hub-grid-title" tone="muted">
        <Container>
          <SectionTitle id="hub-grid-title" title="Choose yours" />
          <div className="mt-10">
            <CardLinkGrid testId="audience-list"
              links={section.pages.map(page => ({ href: audiencePagePath(kind, page), label: page.label, description: page.headline }))} />
          </div>
        </Container>
      </Section>

      <Section labelledBy="hub-other-title">
        <Container>
          <SectionTitle id="hub-other-title" title={`Browse by ${other.singular} instead`} />
          <div className="mt-10 max-w-md">
            <CardLinkGrid columns={2} links={[{ href: other.path, label: `All ${other.plural}`, description: other.headline }]} />
          </div>
          <div className="mt-20 md:mt-28"><CallToAction /></div>
        </Container>
      </Section>
    </CalmPage>
  );
}
