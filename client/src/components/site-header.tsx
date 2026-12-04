import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsSignedIn } from "@/lib/dev-auth";
import { DROP_IN, PRESS } from "@/components/motion/tokens";

/** The whole public menu: three places to go, then one way in. */
const navLinks = [
  { href: "/how-it-works", label: "How it works", slug: "how-it-works" },
  { href: "/pricing", label: "Pricing", slug: "pricing" },
  { href: "/blog", label: "Blog", slug: "blog" },
] as const;

const isCurrent = (location: string, href: string) => location === href || location.startsWith(`${href}/`);
const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
/** Calls to action are pills; "Sign in" stays a quiet text link. */
const pill = `rounded-full px-5 ${PRESS}`;

/** True once the page has scrolled, so the header's hairline only shows over content. */
function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 0);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return scrolled;
}

export function SiteHeader() {
  const isSignedIn = useIsSignedIn();
  const [location] = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const scrolled = useScrolled();
  const menuId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);
  const close = () => setMenuOpen(false);

  // Close the phone menu on navigation and on Escape (focus goes back to the menu button).
  useEffect(close, [location]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const navLinkClass = (href: string) =>
    `rounded-md text-sm font-medium transition-colors duration-fast ease-out hover:text-foreground ${focusRing} ${isCurrent(location, href) ? "text-foreground" : "text-muted-foreground"}`;

  return (
    <>
      <a
        href="#main-content"
        className="sr-only rounded-md bg-foreground px-4 py-2 font-semibold text-background focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
      >
        Skip to main content
      </a>
      {/* The border is always there (transparent at the top), so showing it never shifts the layout. */}
      <header
        className={`sticky top-0 z-50 w-full border-b bg-background/80 text-foreground backdrop-blur-md transition-colors duration-normal ease-out ${scrolled || menuOpen ? "border-border/70" : "border-transparent"}`}
        data-scrolled={scrolled || undefined}
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-10">
              <Link href="/" className={`flex min-w-0 items-center gap-2 rounded-md ${focusRing}`} data-testid="link-logo">
                <img src="/logo-mark.png" alt="" className="h-8 w-8 shrink-0 rounded-lg" aria-hidden="true" />
                <span className="truncate text-lg font-bold tracking-tight text-foreground">TheSocialPundit</span>
              </Link>
              <nav aria-label="Main" className="hidden md:block">
                <ul className="flex items-center gap-7">
                  {navLinks.map(link => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className={`inline-flex min-h-10 items-center ${navLinkClass(link.href)}`}
                        aria-current={isCurrent(location, link.href) ? "page" : undefined}
                        data-testid={`link-nav-${link.slug}`}
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden items-center gap-5 md:flex">
                {isSignedIn ? (
                  <Button asChild className={pill}><Link href="/dashboard" data-testid="link-header-dashboard">Open your workspace</Link></Button>
                ) : (
                  <>
                    <Link href="/sign-in" className={`inline-flex min-h-10 items-center ${navLinkClass("/sign-in")}`} data-testid="link-header-login">Sign in</Link>
                    <Button asChild className={pill}><Link href="/sign-up" data-testid="link-header-register">Start free</Link></Button>
                  </>
                )}
              </div>
              <Button
                ref={menuButton}
                variant="ghost"
                size="icon"
                className={`rounded-full md:hidden ${PRESS}`}
                onClick={() => setMenuOpen(open => !open)}
                aria-expanded={menuOpen}
                aria-controls={menuId}
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                data-testid="button-mobile-menu"
              >
                {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
              </Button>
            </div>
          </div>

          {menuOpen && (
            <div id={menuId} className={`max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-border/70 pb-6 pt-2 md:hidden ${DROP_IN}`} data-testid="mobile-menu">
              <nav aria-label="Main">
                <ul>
                  {navLinks.map(link => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        onClick={close}
                        className={`flex min-h-12 items-center px-1 text-base ${navLinkClass(link.href)}`}
                        aria-current={isCurrent(location, link.href) ? "page" : undefined}
                        data-testid={`link-mobile-nav-${link.slug}`}
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              <div className="mt-4 flex flex-col gap-2">
                {isSignedIn ? (
                  <Button asChild size="lg" className={`w-full ${pill}`}>
                    <Link href="/dashboard" onClick={close} data-testid="link-mobile-dashboard">Open your workspace</Link>
                  </Button>
                ) : (
                  <>
                    <Button asChild size="lg" className={`w-full ${pill}`} data-testid="button-mobile-register">
                      <Link href="/sign-up" onClick={close}>Start free</Link>
                    </Button>
                    <Button asChild size="lg" variant="ghost" className={`w-full ${pill}`} data-testid="button-mobile-login">
                      <Link href="/sign-in" onClick={close}>Sign in</Link>
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </header>
      <span id="main-content" tabIndex={-1} className="sr-only">Main content</span>
    </>
  );
}
