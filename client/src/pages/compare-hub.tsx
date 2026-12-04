import { SEO } from "@/components/seo";
import { CalmPage, CardLinkGrid, Container, PageIntro, Section, SectionTitle, firstSentence } from "@/components/marketing/calm-page";
import { COMPARE_HUB, COMPARISONS, compareHubJsonLd, comparisonPath } from "@shared/comparisons";

/** /compare — index of every comparison page. */
export default function CompareHubPage() {
  return (
    <CalmPage>
      <SEO title={COMPARE_HUB.seoTitle} canonical={COMPARE_HUB.path} description={COMPARE_HUB.metaDescription} jsonLd={compareHubJsonLd()} />
      <PageIntro centered title={COMPARE_HUB.headline} intro={firstSentence(COMPARE_HUB.introduction)} />
      <Section labelledBy="compare-grid-title" tone="muted">
        <Container>
          <SectionTitle id="compare-grid-title" title="Choose a comparison" line="Each page says when the other tool is the better fit." />
          <div className="mt-10">
            <CardLinkGrid testId="compare-list"
              links={COMPARISONS.map(page => ({ href: comparisonPath(page), label: page.headline, description: firstSentence(page.verdict) }))} />
          </div>
        </Container>
      </Section>
    </CalmPage>
  );
}
