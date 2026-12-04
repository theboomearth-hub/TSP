import { useMemo, useState } from "react";
import { Link } from "wouter";
import { SEO } from "@/components/seo";
import {
  CallToAction, CalmPage, CardLinkGrid, Container, PageIntro, Section, SectionTitle, hoverLift, quietLink, softCard,
} from "@/components/marketing/calm-page";
import { BLOG_POSTS } from "@/lib/blog-posts";
import { cn } from "@/lib/utils";
import { FREE_TOOLS } from "@shared/free-tools";
import { ArrowRight, CalendarDays, Clock3 } from "lucide-react";
import { Stagger } from "@/components/motion/reveal";
import { PRESS, SWAP_IN } from "@/components/motion/tokens";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function StoryMeta({ post }: { post: (typeof BLOG_POSTS)[number] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted-foreground">
      <span>{post.author}</span>
      <span className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />{formatDate(post.date)}</span>
      <span className="flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{post.readTime}</span>
    </div>
  );
}

const CATEGORY_PILL = "inline-flex w-fit items-center rounded-full bg-primary/10 px-3 py-1 text-[0.8125rem] font-medium text-primary";

export default function BlogPage() {
  const [activeCategory, setActiveCategory] = useState("All stories");
  const [filtered, setFiltered] = useState(false);
  const categories = useMemo(() => ["All stories", ...new Set(BLOG_POSTS.map(post => post.category))], []);
  const featured = BLOG_POSTS[0];
  const archive = BLOG_POSTS.slice(1).filter(post => activeCategory === "All stories" || post.category === activeCategory);

  return (
    <CalmPage>
      <SEO
        title="TheSocialPundit Journal"
        canonical="/blog"
        description="TheSocialPundit Journal: clear thinking on professional authority, content strategy, AI-assisted writing, and showing up with a point of view."
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "TheSocialPundit Journal",
          url: "https://www.thesocialpundit.com/blog",
          description: "Clear thinking on professional authority, content strategy, AI-assisted writing, and showing up with a point of view.",
          mainEntity: {
            "@type": "ItemList",
            itemListElement: BLOG_POSTS.map((post, index) => ({
              "@type": "ListItem",
              position: index + 1,
              url: `https://www.thesocialpundit.com/blog/${post.slug}`,
              name: post.title,
            })),
          },
        }}
      />
      <div data-testid="section-blog-hero">
        <PageIntro centered testId="text-blog-title" title="Ideas for people with a view."
          intro="Clear thinking on authority, useful AI and the craft of a point of view." />
      </div>

      <section className="pb-20 md:pb-28" data-testid="section-blog-grid">
        <Container>
          <Link href={`/blog/${featured.slug}`} className={cn(softCard, hoverLift, "group block bg-primary/[0.04] p-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:p-12")} data-testid={`link-blog-post-${featured.slug}`}>
            <article className="grid gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-end">
              <div className="min-w-0">
                <span className={CATEGORY_PILL}>{featured.category}</span>
                <h2 className="mt-6 font-heading text-[clamp(2rem,3.5vw,3rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-foreground text-balance">{featured.title}</h2>
              </div>
              <div className="min-w-0">
                <p className="text-lg leading-[1.55] text-muted-foreground">{featured.excerpt}</p>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                  <StoryMeta post={featured} />
                  <span className="inline-flex items-center gap-1.5 text-[0.9375rem] font-semibold text-primary">Read the story<ArrowRight className="h-4 w-4 transition-transform duration-fast ease-out motion-safe:group-hover:translate-x-1" aria-hidden="true" /></span>
                </div>
              </div>
            </article>
          </Link>
        </Container>
      </section>

      <Section tone="muted" labelledBy="blog-archive-title">
        <Container>
          <div className="flex flex-wrap items-end justify-between gap-6">
            <SectionTitle id="blog-archive-title" title="More to read" />
            <div role="group" aria-label="Blog categories" className="flex flex-wrap gap-2">
              {categories.map(category => (
                <button
                  key={category}
                  type="button"
                  onClick={() => { setFiltered(true); setActiveCategory(category); }}
                  aria-pressed={activeCategory === category}
                  className={cn("inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border px-4 text-[0.9375rem] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", PRESS,
                    activeCategory === category ? "border-primary bg-accent text-accent-foreground" : "border-border/70 bg-card text-muted-foreground hover:text-foreground")}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>
          <Stagger key={activeCategory} className={cn("mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3", filtered && SWAP_IN)}>
            {archive.map(post => (
              <li key={post.slug} className="min-w-0">
                <Link href={`/blog/${post.slug}`} className={cn(softCard, hoverLift, "group flex h-full flex-col p-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2")} data-testid={`link-blog-post-${post.slug}`}>
                  <article className="flex h-full flex-col">
                    <span className={CATEGORY_PILL}>{post.category}</span>
                    <h3 className="mt-5 font-heading text-xl font-semibold leading-snug tracking-[-0.01em] text-foreground">{post.title}</h3>
                    <p className="mt-3 flex-1 leading-[1.6] text-muted-foreground">{post.excerpt}</p>
                    <div className="mt-6 flex items-center justify-between gap-3 border-t border-border/70 pt-4">
                      <StoryMeta post={post} />
                      <ArrowRight className="h-4 w-4 shrink-0 text-primary transition-transform duration-fast ease-out motion-safe:group-hover:translate-x-1" aria-hidden="true" />
                    </div>
                  </article>
                </Link>
              </li>
            ))}
          </Stagger>
          {archive.length === 0 && <p className={cn(softCard, "mt-10 p-10 text-center text-muted-foreground")}>No stories in this category yet.</p>}
        </Container>
      </Section>

      <Section labelledBy="blog-free-tools" testId="section-blog-tools">
        <Container>
          <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
            <SectionTitle id="blog-free-tools" title="Free LinkedIn tools" line="Free, no sign-up." />
            <Link href="/tools" className={quietLink}>See all tools<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
          </div>
          <CardLinkGrid columns={4} links={FREE_TOOLS.map(tool => ({ href: tool.path, label: tool.name, description: tool.summary }))} />
        </Container>
        <Container className="mt-20 md:mt-28">
          <div data-testid="section-blog-cta">
            <CallToAction title="Put your next opinion to work." note="Turn the ideas you notice into posts in your own voice." testId="link-blog-cta-signup" />
          </div>
        </Container>
      </Section>
    </CalmPage>
  );
}
