import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { Hero } from "@/components/landing/hero";
import { ProductCards } from "@/components/landing/how-it-works";
import { FieldTabs } from "@/components/landing/field-examples";
import { HonestFacts } from "@/components/landing/why";
import { SameStory } from "@/components/landing/same-story";
import { FAQ } from "@/components/landing/faq";
import { FinalCTA } from "@/components/landing/final-cta";
import { StickyMobileCta } from "@/components/landing/sticky-mobile-cta";
import { SEO } from "@/components/seo";

/**
 * Visual first: show the product, don't describe it. The hero demo, the product grid, your field,
 * honest facts, the same story written two ways, common questions and one last call to action.
 * Copy lives in components/landing/landing-content.ts.
 */
export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SEO
        canonical="/"
        description="TheSocialPundit turns current industry news into thoughtful LinkedIn posts in your voice. Review and approve every draft before it publishes."
      />
      <SiteHeader />
      <main className="flex-1">
        <Hero />
        <ProductCards />
        <FieldTabs />
        <HonestFacts />
        <SameStory />
        <FAQ />
        <FinalCTA />
      </main>
      <SiteFooter />
      <StickyMobileCta />
    </div>
  );
}
