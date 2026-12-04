import { Link, useLocation } from "wouter";
import { NewsletterSignup } from "@/components/newsletter-signup";
import { openCookieSettings } from "@/lib/analytics-consent";
import { UNDERLINE_ON_HOVER } from "@/components/motion/tokens";

type FooterLink = { href: string; label: string; testId?: string };

// Every target here is crawled from every public page; keep them all when reshuffling.
const columns: { title: string; links: FooterLink[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/how-it-works", label: "How it works", testId: "link-footer-how-it-works" },
      { href: "/pricing", label: "Pricing", testId: "link-footer-pricing" },
      { href: "/compare", label: "Compare", testId: "link-footer-compare" },
      { href: "/tools", label: "Free LinkedIn tools", testId: "link-footer-tools" },
      { href: "/tools/linkedin-post-generator", label: "Free post generator", testId: "link-footer-post-generator" },
    ],
  },
  {
    title: "Explore",
    links: [
      { href: "/use-cases", label: "Use cases", testId: "link-footer-use-cases" },
      { href: "/roles", label: "By role", testId: "link-footer-roles" },
      { href: "/industries", label: "By industry", testId: "link-footer-industries" },
      { href: "/blog", label: "Blog", testId: "link-footer-blog" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/about", label: "About", testId: "link-footer-about" },
      { href: "/contact", label: "Contact", testId: "link-footer-contact" },
      { href: "/sitemap", label: "Sitemap" },
    ],
  },
];

const legalLinks: FooterLink[] = [
  { href: "/privacy", label: "Privacy", testId: "link-footer-privacy" },
  { href: "/terms", label: "Terms", testId: "link-footer-terms" },
  { href: "/refund-policy", label: "Refund" },
  { href: "/subscription-cancellation", label: "Cancellation" },
  { href: "/cookies", label: "Cookie policy" },
  { href: "/data-retention", label: "Data retention" },
  { href: "/ai-data-processing", label: "AI data processing" },
];

const focusRing = "rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const linkClass = `${focusRing} hover:text-foreground ${UNDERLINE_ON_HOVER}`;

export function SiteFooter() {
  // The newsletter page has its own sign-up form; don't repeat it underneath.
  const [location] = useLocation();
  return (
    <footer className="border-t border-border/70 bg-card text-muted-foreground">
      <div className="mx-auto max-w-7xl px-4 pb-8 pt-14 sm:px-6 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div className="max-w-sm space-y-6">
            <div className="space-y-3">
              <Link href="/" className={`inline-flex items-center gap-2 ${focusRing}`} data-testid="link-footer-logo">
                <img src="/logo-mark.png" alt="" className="h-7 w-7 rounded-md" aria-hidden="true" />
                <span className="text-lg font-bold text-foreground">TheSocialPundit</span>
              </Link>
              <p className="text-sm">Your take on today's industry news.</p>
            </div>
            {location !== "/newsletter" && <NewsletterSignup source="footer" layout="inline" intro="One email a month. Posting ideas, no spam." />}
          </div>

          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-3">
            {columns.map(column => (
              <div key={column.title}>
                <h2 className="font-heading text-[0.9375rem] font-semibold leading-6 text-foreground">{column.title}</h2>
                <ul className="mt-3 text-sm">
                  {column.links.map(link => (
                    <li key={link.href}>
                      <Link href={link.href} className={`inline-flex min-h-10 items-center ${linkClass}`} data-testid={link.testId}>{link.label}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-border/70 pt-6 text-[0.8125rem] leading-5 lg:flex-row lg:items-center lg:justify-between">
          <nav aria-label="Legal">
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {legalLinks.map(link => (
                <li key={link.href}>
                  <Link href={link.href} className={`inline-flex min-h-10 items-center lg:min-h-8 ${linkClass}`} data-testid={link.testId}>{link.label}</Link>
                </li>
              ))}
              <li>
                <button type="button" onClick={openCookieSettings} className={`inline-flex min-h-10 items-center lg:min-h-8 ${linkClass}`} data-testid="button-footer-cookie-settings">Cookie settings</button>
              </li>
            </ul>
          </nav>
          <p data-testid="text-copyright">&copy; 2026 TheSocialPundit</p>
        </div>
      </div>
    </footer>
  );
}
