import { Hash, Newspaper, PenLine, Type } from "lucide-react";
import { SEO } from "@/components/seo";
import { CallToAction, CalmPage, CardLinkGrid, Container, PageIntro, Section } from "@/components/marketing/calm-page";
import { FREE_TOOLS, FREE_TOOLS_HUB_PATH, FREE_TOOLS_HUB_SEO, freeToolsHubJsonLd } from "@shared/free-tools";

const ICONS = [Newspaper, PenLine, Hash, Type];

export default function FreeToolsPage() {
  return (
    <CalmPage>
      <SEO title={FREE_TOOLS_HUB_SEO.title} rawTitle canonical={FREE_TOOLS_HUB_PATH}
        description={FREE_TOOLS_HUB_SEO.description} jsonLd={freeToolsHubJsonLd()} />
      <PageIntro centered testId="text-tools-headline" title="Free LinkedIn tools" intro="Better posts, faster. Free, no sign-up." />

      <Section labelledBy="tools-list-title" tone="muted">
        <Container>
          <h2 id="tools-list-title" className="sr-only">The tools</h2>
          <CardLinkGrid columns={2} links={FREE_TOOLS.map((tool, index) => {
            const Icon = ICONS[index % ICONS.length];
            return {
              href: tool.path, label: tool.name, description: tool.summary, testId: `link-hub-${tool.path.split("/").pop()}`,
              meta: <span className="mb-5 grid h-11 w-11 place-items-center rounded-card bg-primary/10 text-primary" aria-hidden="true"><Icon className="h-5 w-5" /></span>,
            };
          })} />
        </Container>
      </Section>

      <Section>
        <Container>
          <CallToAction title="From one post to a habit." note="TheSocialPundit finds the news and drafts posts in your voice, every week." />
        </Container>
      </Section>
    </CalmPage>
  );
}
