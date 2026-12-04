import { Link, useParams, useLocation } from "wouter";
import { useEffect } from "react";
import { SEO } from "@/components/seo";
import { LoadingScreen } from "@/components/loading-screen";
import {
  CallToAction, CalmPage, CardLinkGrid, Container, Section, cardLabel, displayHeading, leadLine, quietLink, sectionHeading, softCard,
} from "@/components/marketing/calm-page";
import { blogPostJsonLd, blogPostTools, getBlogPost, getRelatedPosts, headingAnchor, HEADING_PREFIX, isHeading } from "@/lib/blog-posts";
import { cn } from "@/lib/utils";
import { relatedPageLabel } from "@shared/audience-pages";
import { ArrowLeft, ArrowRight, CalendarDays, Clock } from "lucide-react";
import { Reveal, Stagger } from "@/components/motion/reveal";
import { CARD_HOVER, PRESS, UNDERLINE_ON_HOVER } from "@/components/motion/tokens";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

/** Article headings: Poppins, smaller than a marketing section title so long guides stay readable. */
const ARTICLE_H2 = "font-heading text-[1.75rem] font-semibold leading-[1.2] tracking-[-0.015em] text-foreground sm:text-[2rem]";

export default function BlogPostPage() {
  const { slug } = useParams<{ slug: string }>();
  const [, setLocation] = useLocation();
  const post = slug ? getBlogPost(slug) : undefined;

  useEffect(() => {
    if (slug && !post) {
      setLocation("/blog");
    }
  }, [slug, post, setLocation]);

  if (!post) {
    return <LoadingScreen />;
  }

  const related = getRelatedPosts(post.slug);
  const headings = post.content.filter(isHeading);
  const relatedPages = (post.relatedPages ?? []).flatMap(path => {
    const label = relatedPageLabel(path);
    return label ? [{ path, label }] : [];
  });

  return (
    <CalmPage>
      <SEO
        title={post.seoTitle ?? post.title}
        canonical={`/blog/${post.slug}`}
        description={post.excerpt}
        type="article"
        jsonLd={blogPostJsonLd(post)}
      />
      <article data-testid="section-blog-post">
        <header className="pb-12 pt-14 md:pb-16 md:pt-20">
          <Container width="reading" className="mx-auto max-w-4xl">
            <nav aria-label="Breadcrumb" className="mb-6">
              <ol className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                <li><Link href="/" className={cn("inline-flex min-h-11 items-center rounded-sm hover:text-foreground", UNDERLINE_ON_HOVER)}>Home</Link></li>
                <li aria-hidden="true">/</li>
                <li>
                  <Link href="/blog" className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-sm hover:text-foreground", UNDERLINE_ON_HOVER)} data-testid="link-back-to-blog">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />Journal
                  </Link>
                </li>
                <li aria-hidden="true">/</li>
                <li className="inline-flex min-h-11 items-center text-foreground" aria-current="page">{post.category}</li>
              </ol>
            </nav>
            <h1 className={displayHeading} data-testid="text-blog-post-title">{post.title}</h1>
            <p className={cn(leadLine, "mt-6 max-w-[65ch]")}>{post.excerpt}</p>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/70 pt-6 text-[0.9375rem] text-muted-foreground">
              <span><span className="font-semibold text-foreground">{post.author}</span>{post.authorRole && <>, {post.authorRole}</>}</span>
              <span className="flex items-center gap-1.5"><CalendarDays className="h-4 w-4" aria-hidden="true" /><time dateTime={post.date}>{formatDate(post.date)}</time></span>
              {post.updated && post.updated !== post.date && <span>Updated <time dateTime={post.updated}>{formatDate(post.updated)}</time></span>}
              <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden="true" />{post.readTime}</span>
            </div>
          </Container>
        </header>

        <Container width="reading" className="mx-auto max-w-4xl pb-20 md:pb-28">
          <div className="max-w-[65ch]">
          {post.summary && (
            <section aria-labelledby="short-answer" className="mb-12 rounded-card bg-primary/5 p-7" data-testid="blog-post-summary">
              <h2 id="short-answer" className={cardLabel}>The short answer</h2>
              <p className="mt-3 text-lg leading-[1.6] text-foreground">{post.summary}</p>
            </section>
          )}
          {headings.length > 2 && (
            <nav aria-labelledby="contents-title" className="mb-12 border-l-2 border-primary/30 pl-5">
              <h2 id="contents-title" className={cardLabel}>In this guide</h2>
              <ol className="mt-2">
                {headings.map(heading => (
                  <li key={heading}><a href={`#${headingAnchor(heading)}`} className={cn("inline-flex min-h-11 items-center rounded-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", UNDERLINE_ON_HOVER)}>{heading.slice(HEADING_PREFIX.length)}</a></li>
                ))}
              </ol>
            </nav>
          )}
          <div className="space-y-6">
            {post.content.map((block, index) => isHeading(block) ? (
              <h2 key={index} id={headingAnchor(block)} className={cn(ARTICLE_H2, "scroll-mt-24 pt-6")}>{block.slice(HEADING_PREFIX.length)}</h2>
            ) : (
              <p key={index} className="text-lg leading-[1.75] text-foreground/90">{block}</p>
            ))}
          </div>
          {post.faqs && post.faqs.length > 0 && (
            <section aria-labelledby="post-faq-title" className="mt-16">
              <h2 id="post-faq-title" className={ARTICLE_H2}>Frequently asked questions</h2>
              <Reveal className="mt-6 divide-y divide-border/70 border-y border-border/70">
                {post.faqs.map(faq => (
                  <div key={faq.question} className="py-5">
                    <h3 className={cardLabel}>{faq.question}</h3>
                    <p className="mt-2 leading-[1.7] text-muted-foreground">{faq.answer}</p>
                  </div>
                ))}
              </Reveal>
            </section>
          )}
          {relatedPages.length > 0 && (
            <section aria-labelledby="post-related-pages" className="mt-16">
              <h2 id="post-related-pages" className={ARTICLE_H2}>Put it into practice</h2>
              <ul className="mt-5 flex flex-wrap gap-2">
                {relatedPages.map(link => (
                  <li key={link.path}>
                    <Link href={link.path} className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border/70 bg-card px-4 text-[0.9375rem] font-medium hover:border-primary/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", PRESS)}>
                      {link.label}<ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="post-free-tools" className="mt-16" data-testid="blog-post-tools">
            <h2 id="post-free-tools" className={ARTICLE_H2}>Free tools for your next post</h2>
            <Stagger className="mt-6 grid gap-4 sm:grid-cols-2">
              {blogPostTools(post).map(tool => (
                <li key={tool.path}>
                  <Link href={tool.path} className={cn(softCard, CARD_HOVER, "flex h-full flex-col p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
                    <span className={cardLabel}>{tool.name}</span>
                    <span className="mt-1 text-[0.9375rem] leading-[1.6] text-muted-foreground">{tool.summary}</span>
                  </Link>
                </li>
              ))}
            </Stagger>
            <Link href="/tools" className={cn(quietLink, "mt-2")}>All free tools<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
          </section>
          </div>
        </Container>
      </article>

      <Section tone="muted" testId="section-related-posts">
        {related.length > 0 && (
          <Container className="mb-20 md:mb-28">
            <Reveal><h2 className={cn(sectionHeading, "mb-10")}>More from the blog</h2></Reveal>
            <CardLinkGrid links={related.map(relatedPost => ({
              href: `/blog/${relatedPost.slug}`, label: relatedPost.title, description: relatedPost.excerpt, testId: `link-related-post-${relatedPost.slug}`,
              meta: <span className="mb-4 inline-flex w-fit items-center rounded-full bg-primary/10 px-3 py-1 text-[0.8125rem] font-medium text-primary">{relatedPost.category}</span>,
            }))} />
          </Container>
        )}
        <Container>
          <div>
            <CallToAction title="Ready to put this into practice?" note="Turn your next strong opinion into a post worth remembering." testId="link-blog-post-signup" />
          </div>
        </Container>
      </Section>
    </CalmPage>
  );
}
