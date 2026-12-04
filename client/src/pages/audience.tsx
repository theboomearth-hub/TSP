import { SEO } from "@/components/seo";
import {
  BenefitList, CallToAction, CalmPage, Container, FaqSection, PageIntro, RelatedLinks, Section, SecondaryButton, SectionTitle, StartButton,
  firstSentence, softCard,
} from "@/components/marketing/calm-page";
import { photoForPage } from "@/components/marketing/photos";
import { PhotoWithCard } from "@/components/marketing/field-photo";
import { IdeaCard, IdeaDraftVignette } from "@/components/marketing/vignettes";
import { cn } from "@/lib/utils";
import NotFound from "@/pages/not-found";
import {
  AUDIENCE_SECTIONS, audiencePageJsonLd, audiencePagePath, getAudiencePage, relatedPageLabel,
  type AudienceKind,
} from "@shared/audience-pages";
import { Stagger } from "@/components/motion/reveal";

/** A role or industry landing page: /roles/:slug and /industries/:slug. */
export default function AudiencePage({ kind, slug }: { kind: AudienceKind; slug: string }) {
  const page = getAudiencePage(kind, slug);
  if (!page) return <NotFound />;
  const section = AUDIENCE_SECTIONS[kind];
  const related = page.related.flatMap(path => {
    const label = relatedPageLabel(path);
    return label ? [{ href: path, label }] : [];
  });
  const photo = photoForPage(kind, page.slug);
  const idea = page.postIdeas[0];

  return (
    <CalmPage>
      <SEO
        title={page.seoTitle.replace(" | TheSocialPundit", "")}
        canonical={audiencePagePath(kind, page)}
        description={page.metaDescription}
        jsonLd={audiencePageJsonLd(kind, page)}
      />
      <PageIntro
        breadcrumbs={[{ href: "/", label: "Home" }, { href: section.path, label: section.label }]}
        current={page.label}
        title={page.headline}
        intro={firstSentence(page.introduction)}
        actions={<><StartButton /><SecondaryButton href="/how-it-works">See how it works</SecondaryButton></>}
        visual={photo
          ? <div data-testid="audience-photo"><PhotoWithCard photo={photo} eager card={<IdeaCard idea={idea} field={page.label} animate />} /></div>
          : <IdeaDraftVignette idea={idea} field={page.label} animate className="mx-auto max-w-xl" />}
      />

      <Section labelledBy="challenge-title" tone="muted">
        <Container>
          <SectionTitle id="challenge-title" title={page.challengeTitle} line={firstSentence(page.challenge[0] ?? "")} />
          <BenefitList items={page.outcomes} />
        </Container>
      </Section>

      <Section labelledBy="ideas-title">
        <Container className="grid items-start gap-10 lg:grid-cols-[1fr_1.4fr] lg:gap-16">
          <SectionTitle id="ideas-title" title="What you could post this week" line="Each idea becomes a draft you shape and approve." />
          <Stagger className={cn(softCard, "min-w-0 divide-y divide-border/70 px-7")}>
            {page.postIdeas.map(item => (
              <li key={item} className="py-4 text-[0.9375rem] font-medium leading-6 text-foreground">{item}</li>
            ))}
          </Stagger>
        </Container>
      </Section>

      <FaqSection id="faq-title" title="Questions before you begin" faqs={page.faqs} tone="muted" />

      <Section labelledBy="related-title">
        <Container>
          <RelatedLinks title="Related pages" columns={3}
            links={[...related, { href: section.path, label: `All ${section.plural}` }]} />
        </Container>
        <Container className="mt-20 md:mt-28"><CallToAction /></Container>
      </Section>
    </CalmPage>
  );
}
