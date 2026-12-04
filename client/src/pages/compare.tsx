import { Link } from "wouter";
import { Check, ExternalLink } from "lucide-react";
import { SEO } from "@/components/seo";
import {
  BenefitList, CalmPage, Container, FaqSection, PageIntro, RelatedLinks, Section, SectionTitle, StartButton,
  cardLabel, firstSentence, softCard, textLink,
} from "@/components/marketing/calm-page";
import { cn } from "@/lib/utils";
import NotFound from "@/pages/not-found";
import {
  COMPARE_HUB, COMPARISONS, COMPARISONS_CHECKED, comparisonJsonLd, comparisonPath, getComparison,
} from "@shared/comparisons";
import { Reveal, Stagger } from "@/components/motion/reveal";

function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** What TheSocialPundit does, stated the same way on every comparison. Claims about us only, never about the other product. */
const OUR_STRENGTHS = [
  { title: "Starts from today's news", description: "Discover brings current stories from your field, each with a reason it fits." },
  { title: "Names its sources", description: "Drafts name their source and don't claim experiences you haven't had." },
  { title: "Official LinkedIn connection", description: "Posts go out only after you approve. No scraping or automatic liking or commenting." },
] as const;

/** /compare/:slug — a fair, sourced comparison with one competitor. */
export default function ComparePage({ slug }: { slug: string }) {
  const page = getComparison(slug);
  if (!page) return <NotFound />;
  const others = COMPARISONS.filter(candidate => candidate.slug !== page.slug).slice(0, 3);

  return (
    <CalmPage>
      <SEO title={page.seoTitle} rawTitle canonical={comparisonPath(page)} description={page.metaDescription} jsonLd={comparisonJsonLd(page)} />
      <PageIntro
        breadcrumbs={[{ href: "/", label: "Home" }, { href: COMPARE_HUB.path, label: "Compare" }]}
        current={page.competitor}
        title={page.headline}
        intro={firstSentence(page.introduction)}
        visual={
          <div className={cn(softCard, "p-7 sm:p-9")} data-testid="compare-verdict">
            <p className={cardLabel}>The short answer</p>
            <p className="mt-3 text-lg leading-[1.55] text-foreground">{page.verdict}</p>
            <p className="mt-5 text-sm text-muted-foreground">Last checked <time dateTime={COMPARISONS_CHECKED}>{formatDate(COMPARISONS_CHECKED)}</time> against {page.competitor}'s own website.</p>
          </div>
        }
      />

      <Section labelledBy="table-title" tone="muted">
        <Container>
          <SectionTitle id="table-title" title="At a glance" />
          <Reveal className="mt-10">
          <div tabIndex={0} role="region" aria-labelledby="table-title" className={cn(softCard, "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
            <table className="w-full min-w-[40rem] text-left">
              <caption className="sr-only">Feature comparison of TheSocialPundit and {page.competitor}</caption>
              <thead className="border-b border-border/70 text-foreground">
                <tr>
                  <th scope="col" className="w-1/4 px-6 py-4 text-[0.9375rem] font-semibold">Feature</th>
                  <th scope="col" className="px-6 py-4 text-[0.9375rem] font-semibold">TheSocialPundit</th>
                  <th scope="col" className="px-6 py-4 text-[0.9375rem] font-semibold">{page.competitor}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {page.rows.map(row => (
                  <tr key={row.feature} className="align-top">
                    <th scope="row" className="px-6 py-4 font-medium text-foreground">{row.feature}</th>
                    <td className="px-6 py-4 leading-[1.6] text-muted-foreground">{row.theSocialPundit}</td>
                    <td className="px-6 py-4 leading-[1.6] text-muted-foreground">{row.competitor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </Reveal>
        </Container>
      </Section>

      <Section labelledBy="choose-title">
        <Container>
          <SectionTitle id="choose-title" title="Which should you choose?" />
          <Stagger as="div" className="mt-12 grid gap-6 md:grid-cols-2">
            <div className={cn(softCard, "min-w-0 p-7 sm:p-9")}>
              <h3 className={cn(cardLabel, "text-lg")}>Choose {page.competitor} if</h3>
              <ul className="mt-5 space-y-3">
                {page.chooseCompetitorIf.map(item => <li key={item} className="flex gap-3 leading-[1.6] text-muted-foreground"><Check className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />{item}</li>)}
              </ul>
            </div>
            <div className={cn(softCard, "min-w-0 border-primary/40 bg-primary/[0.04] p-7 sm:p-9")}>
              <h3 className={cn(cardLabel, "text-lg")}>Choose TheSocialPundit if</h3>
              <ul className="mt-5 space-y-3">
                {page.chooseUsIf.map(item => <li key={item} className="flex gap-3 leading-[1.6] text-muted-foreground"><Check className="mt-1 h-4 w-4 shrink-0 text-success" aria-hidden="true" />{item}</li>)}
              </ul>
              <div className="mt-8"><StartButton /></div>
            </div>
          </Stagger>
        </Container>
      </Section>

      <Section labelledBy="us-title" tone="muted">
        <Container>
          <SectionTitle id="us-title" title="What TheSocialPundit does" />
          <BenefitList items={OUR_STRENGTHS} />
          <Reveal className={cn(softCard, "mt-6 p-7 sm:p-9")}>
            <h3 id="competitor-title" className={cn(cardLabel, "text-lg")}>What is {page.competitor}?</h3>
            <p className="mt-2 max-w-[65ch] leading-[1.6] text-muted-foreground">{page.competitorSummary}</p>
          </Reveal>
        </Container>
      </Section>

      <FaqSection id="compare-faq-title" title="Common questions" faqs={page.faqs}
        aside={
          <div className="mt-6" aria-labelledby="sources-title">
            <h3 id="sources-title" className={cardLabel}>Sources and method</h3>
            <p className="mt-2 max-w-[40ch] text-[0.9375rem] leading-[1.6] text-muted-foreground">
              Facts about {page.competitor} come from its website, checked {formatDate(COMPARISONS_CHECKED)}. Products change, so check each vendor's site. {page.competitor} is a trademark of its owner; we aren't affiliated. Out of date? <Link href="/contact" className={textLink}>Tell us</Link>.
            </p>
            <ul className="mt-2">
              {page.sources.map(source => (
                <li key={source}>
                  <a href={source} rel="nofollow noopener noreferrer" target="_blank" className="inline-flex min-h-11 max-w-full items-center gap-1.5 break-all rounded-sm text-[0.9375rem] text-primary underline decoration-transparent underline-offset-4 transition-[text-decoration-color] duration-fast ease-out hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {source.replace(/^https?:\/\/(www\.)?/, "")}<ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        } />

      <Section labelledBy="more-comparisons" tone="muted">
        <Container>
          <RelatedLinks id="more-comparisons" title="More comparisons" columns={4}
            links={[...others.map(candidate => ({ href: comparisonPath(candidate), label: `vs ${candidate.competitor}`, description: firstSentence(candidate.verdict) })), { href: COMPARE_HUB.path, label: "All comparisons" }]} />
        </Container>
      </Section>
    </CalmPage>
  );
}
