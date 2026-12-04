import { FormEvent, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field as SharedField } from "@/components/ui/field";
import { useQuery } from "@tanstack/react-query";
import { FaLinkedin } from "react-icons/fa";
import { Check, Eye, EyeOff, Newspaper } from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
import { CARD, ENTER, H1, LABEL, LEAD, PILL, SMALL } from "@/components/calm-ui";
// Licensed Unsplash photo (credits in assets/landing/CREDITS.md); decorative, never captioned.
import morning540 from "@/assets/landing/hero-540.webp";
import morning810 from "@/assets/landing/hero-810.webp";
import morning1080 from "@/assets/landing/hero-1080.webp";
import { takeReturnTo } from "@/lib/return-to";
import { peekPendingFocus } from "@/lib/pending-focus";
import { track } from "@/lib/analytics-consent";
import { rememberAuthMethod } from "@/lib/analytics-events";
import { SEO } from "@/components/seo";
import { useFadeInOnLoad } from "@/components/motion/entrance";
import { useSmoothDetails } from "@/components/motion/disclosure";
import { UNDERLINE_ON_HOVER } from "@/components/motion/tokens";

type SocialProvider = "google" | "linkedin" | "twitter";
type ProviderAvailability = Record<SocialProvider, boolean>;

// X/Twitter OAuth redirect URIs were never registered, so it's left out of
// this list entirely rather than shown disabled — hidden from sign-in/sign-up.
const providerMeta: Array<{ id: SocialProvider; label: string; icon: ComponentType<{ className?: string }> }> = [
  { id: "linkedin", label: "LinkedIn", icon: FaLinkedin },
];

export function SignInPage() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [resetPending, setResetPending] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError("");
    rememberAuthMethod("email"); // the session effect in useAuth records the login
    const result = await authClient.signIn.email({ email, password });
    setPending(false);
    if (result.error) return setError(result.error.message || "Unable to sign in.");
    // The gate may already have moved on to the remembered page.
    if (window.location.pathname.startsWith("/sign-in")) setLocation(takeReturnTo() ?? "/dashboard");
  }
  async function requestReset() {
    if (resetPending) return;
    if (!email) return setError("Enter your email first, then try again.");
    setResetPending(true); setError(""); setResetSent(false);
    try {
      const result = await authClient.requestPasswordReset({ email, redirectTo: `${window.location.origin}/reset-password` });
      if (result.error) return setError("Unable to send the reset email. Please try again.");
      setResetSent(true);
    } catch {
      setError("Unable to send the reset email. Check your connection and try again.");
    } finally {
      setResetPending(false);
    }
  }
  return <AuthCard visual pageTitle="Sign in" title="Welcome back" description="Pick up where you left off." footer={<>New here? <Link className={FOOTER_LINK} href="/sign-up">Create an account</Link></>}>
    <PendingFocusLine />
    <SocialLogin />
    <EmailSection>
      <form className="space-y-4" onSubmit={submit}>
        <Field id="signin-email" label="Email" value={email} onChange={setEmail} type="email" autoComplete="email" />
        <Field id="signin-password" label="Password" value={password} onChange={setPassword} type="password" autoComplete="current-password" />
        <div className="-mt-2 flex justify-end"><button type="button" className="inline-flex min-h-11 items-center text-xs text-muted-foreground hover:text-foreground underline decoration-transparent underline-offset-4 transition-[color,text-decoration-color] duration-fast ease-out hover:decoration-current" onClick={requestReset} disabled={resetPending}>{resetPending ? "Sending reset link…" : "Forgot password?"}</button></div>
        <Message text={error} />
        {resetSent && <p className="text-sm text-success">If an account exists for that email, a reset link is on its way.</p>}
        <Button size="lg" variant="outline" className={cn(PILL, "w-full")} disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
      </form>
    </EmailSection>
  </AuthCard>;
}

export function SignUpPage() {
  const [, setLocation] = useLocation();
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState(""); const [pending, setPending] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError("");
    const result = await authClient.signUp.email({ name, email, password, callbackURL: `${window.location.origin}/complete-registration` });
    setPending(false);
    if (result.error) return setError(result.error.message || "Unable to create your account.");
    track("sign_up", { method: "email" });
    setLocation("/verify-email");
  }
  return <AuthCard visual pageTitle="Sign up" title="Start free" description="Pundit finds news worth posting about and drafts your take." footer={<>Already have an account? <Link className={FOOTER_LINK} href="/sign-in">Sign in</Link></>}>
    <PendingFocusLine />
    <SocialLogin />
    <EmailSection>
      <form className="space-y-4" onSubmit={submit}>
        <Field id="signup-name" label="Full name" value={name} onChange={setName} autoComplete="name" />
        <Field id="signup-email" label="Email" value={email} onChange={setEmail} type="email" autoComplete="email" />
        <Field id="signup-password" label="Password" value={password} onChange={setPassword} type="password" autoComplete="new-password" hint="At least 8 characters" />
        <Message text={error} />
        <Button size="lg" variant="outline" className={cn(PILL, "w-full")} disabled={pending}>{pending ? "Creating account…" : "Create account"}</Button>
      </form>
    </EmailSection>
  </AuthCard>;
}

export function VerifyEmailPage() {
  return <AuthCard pageTitle="Check your inbox" title="Check your inbox" description="Open the link we sent you, in this browser, to carry on.">
    <PendingFocusLine />
    <Button asChild size="lg" variant="outline" className={cn(PILL, "w-full")}><Link href="/sign-in">Go to sign in</Link></Button>
  </AuthCard>;
}

export function ResetPasswordPage() {
  const [token, setToken] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const tokens = query.getAll("token");
    // Treat ambiguous/error links as invalid; never render an untrusted value.
    return !query.has("error") && tokens.length === 1 && /^[A-Za-z0-9_-]{1,512}$/.test(tokens[0]) ? tokens[0] : null;
  });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const submitting = useRef(false);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const successRef = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    // Keep the token only in component memory, not browser history, storage,
    // subsequent referrers, or callback URLs. Reload requires reopening the email.
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
  useEffect(() => {
    if (success) successRef.current?.focus();
    else if (error || !token) messageRef.current?.focus();
  }, [error, success, token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || !token || success) return;
    setError("");
    if (password.length < 8 || password.length > 128) return setError("Use a password between 8 and 128 characters.");
    if (password !== confirmation) return setError("Passwords do not match.");
    submitting.current = true;
    setPending(true);
    try {
      // Deliberately ignore callbackURL/redirectTo/next supplied in the URL.
      const result = await authClient.resetPassword({ token, newPassword: password });
      if (result.error) {
        if (result.error.code === "INVALID_TOKEN") setToken(null);
        else setError("Unable to reset your password. Please try again or request a new link.");
        return;
      }
      if (!result.data?.status) {
        setError("Unable to confirm the password reset. Please try again or request a new link.");
        return;
      }
      setSuccess(true);
      setToken(null);
      setPassword("");
      setConfirmation("");
    } catch {
      // SDK/network errors may contain request details. Never log or display them.
      setError("Unable to reset your password. Check your connection and try again.");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  let content: React.ReactNode;
  if (success) {
    content = <div className="space-y-4">
      <output ref={successRef} tabIndex={-1} className="block text-sm text-success">Your password has been reset. You can now sign in with your new password.</output>
      <Button asChild size="lg" className={cn(PILL, "w-full")}><Link href="/sign-in">Go to sign in</Link></Button>
    </div>;
  } else if (!token) {
    content = <div className="space-y-4">
      <p ref={messageRef} tabIndex={-1} role="alert" className="text-sm text-destructive">This reset link is invalid or has expired. Request a new link from the sign-in page.</p>
      <Button asChild size="lg" className={cn(PILL, "w-full")}><Link href="/sign-in">Request a new reset link</Link></Button>
    </div>;
  } else {
    content = <form className="space-y-4" onSubmit={submit} noValidate aria-busy={pending} aria-label="Reset password">
      <fieldset disabled={pending} className="space-y-4">
        <legend className="sr-only">New password</legend>
        <SharedField id="reset-password" label="New password" controlProps={{ "aria-describedby": "reset-password-hint reset-password-error" }} render={(controlProps) => <>
          <Input {...controlProps} type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          <p id="reset-password-hint" className="text-xs text-muted-foreground">Use 8–128 characters. Reopen the email link if you reload this page.</p>
        </>} />
        <SharedField id="reset-confirmation" label="Confirm new password" controlProps={{ "aria-describedby": "reset-password-error" }} render={(controlProps) => (
          <Input {...controlProps} type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
        )} />
        <Button type="submit" size="lg" className={cn(PILL, "w-full")}>{pending ? "Resetting password…" : "Reset password"}</Button>
      </fieldset>
      <p id="reset-password-error" ref={messageRef} tabIndex={-1} role="alert" className="text-sm text-destructive">{error}</p>
      <Link className="block text-center text-[0.9375rem] text-muted-foreground underline underline-offset-4 hover:text-foreground" href="/sign-in">Back to sign in</Link>
    </form>;
  }
  return <AuthCard pageTitle="Reset your password" title="Reset your password" description="Choose a new password for your account.">{content}</AuthCard>;
}

const FOOTER_LINK = "text-foreground underline underline-offset-4 transition-colors duration-fast ease-out hover:text-primary";

/**
 * The account pages: one card with one heading and one main action. Sign-up and sign-in add the
 * morning photo with a small piece of product UI beside it on wide screens.
 */
function AuthCard({ pageTitle, title, description, footer, visual = false, children }: Readonly<{ pageTitle: string; title: string; description: string; footer?: ReactNode; visual?: boolean; children: ReactNode }>) {
  return <div className="flex min-h-[100dvh] flex-col bg-muted/30">
    <SEO title={pageTitle} canonical={null} robots="noindex, nofollow" description={description} />
    <header className="px-4 py-3 sm:px-8 sm:py-5">
      <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-full font-heading text-base font-semibold tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        <img src="/logo-mark.png" alt="" aria-hidden="true" className="h-7 w-7 rounded-md" />TheSocialPundit
      </Link>
    </header>
    <main className={cn("flex flex-1 justify-center px-4 pb-16 pt-2 sm:px-8", visual ? "lg:items-center lg:pt-0" : "sm:items-center sm:pt-0")}>
      <div className={cn("w-full", visual ? "grid max-w-6xl content-start items-center gap-8 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-16 xl:gap-24" : "max-w-md")}>
        <div className="w-full">
          <div className={cn(CARD, ENTER, "p-6 sm:p-10")}>
            <h1 className={H1}>{title}</h1>
            <p className={cn(LEAD, "mt-3")}>{description}</p>
            <div className="mt-8 space-y-4">{children}</div>
          </div>
          {footer && <p className="mt-6 text-center text-[0.9375rem] text-muted-foreground">{footer}</p>}
        </div>
        {visual && <div className="lg:space-y-8">
          <div className="hidden lg:block"><MorningVisual /></div>
          <Promises />
        </div>}
      </div>
    </main>
  </div>;
}

const PROMISES = ["Free plan · No card", "Nothing posts without you", "Official LinkedIn connection"];

function Promises() {
  return <ul aria-label="Before you start" className="flex flex-col items-center gap-2 lg:ml-10 lg:items-start">
    {PROMISES.map(line => <li key={line} className="flex items-center gap-2 text-[0.9375rem] text-muted-foreground">
      <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />{line}
    </li>)}
  </ul>;
}

// Phones (where this is hidden) fetch nothing: the photo only has a source for wide screens.
const MORNING_SRCSET = `${morning540} 540w, ${morning810} 810w, ${morning1080} 1080w`;
const BLANK_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const EXAMPLE_STORIES = [
  { title: "AI pricing reshapes SaaS sales", meta: "Trade press · 2h ago" },
  { title: "New payment rules for fintechs", meta: "Business news · 4h ago" },
  { title: "B2B buyers trust peers first", meta: "Research note · 6h ago" },
];
// The card enters after the form (120ms), then its three rows 40ms apart.
const ROW_DELAYS = ["motion-safe:[animation-delay:160ms]", "motion-safe:[animation-delay:200ms]", "motion-safe:[animation-delay:240ms]"];

/** A morning with coffee, and the three stories Pundit picked overnight (an illustration, not real data). */
function MorningVisual() {
  const photo = useRef<HTMLImageElement>(null);
  useFadeInOnLoad(photo);
  return <div role="img" aria-label="Illustration: each morning Pundit picks three stories for you" className="relative ml-10 max-w-[30rem]">
    <picture>
      <source media="(min-width: 1024px)" srcSet={MORNING_SRCSET} sizes="(min-width: 1280px) 30rem, 38vw" />
      <img ref={photo} src={BLANK_PIXEL} alt="" width={1080} height={1350} decoding="async" className="block aspect-[4/5] h-auto max-h-[calc(100dvh-12rem)] w-full rounded-card bg-muted object-cover" />
    </picture>
    <div className={cn("absolute -left-10 bottom-8 w-[19.5rem] p-4", CARD, ENTER, "motion-safe:[animation-delay:120ms]")}>
      <div className="flex items-center justify-between gap-3">
        <p className={LABEL}>3 stories for you today</p>
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">7:30</span>
      </div>
      <ul className="mt-3 space-y-3">
        {EXAMPLE_STORIES.map((story, index) => <li key={story.title} className={cn("flex items-start gap-3", ENTER, ROW_DELAYS[index])}>
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-card bg-muted text-muted-foreground"><Newspaper className="h-4 w-4" /></span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{story.title}</span>
            <span className={cn("block", SMALL)}>{story.meta}</span>
          </span>
        </li>)}
      </ul>
    </div>
  </div>;
}

/** The "What do you do?" sentence from the home page, so the visitor knows it was kept. */
function PendingFocusLine() {
  const [focus] = useState(() => peekPendingFocus());
  if (!focus) return null;
  return <div className="rounded-card bg-primary/5 px-4 py-3">
    <p data-testid="text-pending-focus" className="line-clamp-3 text-[0.9375rem] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
      Next, we'll set up your feed for: <span className="text-foreground">“{focus}”</span>
    </p>
  </div>;
}

/** Email is the quiet alternative, folded away under one link. */
function EmailSection({ children }: Readonly<{ children: ReactNode }>) {
  const ref = useRef<HTMLDetailsElement>(null);
  useSmoothDetails(ref);
  return <details ref={ref}>
    <summary className={cn("mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center rounded-full px-2 text-[0.9375rem] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden", UNDERLINE_ON_HOVER)}>Use email instead</summary>
    <div data-details-content=""><div className="pt-4">{children}</div></div>
  </details>;
}

function Field({ id, label, value, onChange, type = "text", hint, autoComplete }: Readonly<{ id: string; label: string; value: string; onChange: (value: string) => void; type?: string; hint?: string; autoComplete?: string }>) {
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const inputType = isPassword && visible ? "text" : type;
  return <SharedField id={id} label={label} help={hint} render={(controlProps) => (
    <div className="relative">
      <Input {...controlProps} required type={inputType} value={value} autoComplete={autoComplete} onChange={(e) => onChange(e.target.value)} className={isPassword ? "pr-10" : undefined} />
      {isPassword && <button type="button" className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground" onClick={() => setVisible((current) => !current)} aria-label={visible ? "Hide password" : "Show password"}>{visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>}
    </div>
  )} />;
}
function Message({ text }: { text: string }) { return text ? <p role="alert" className="text-sm text-destructive">{text}</p> : null; }

function SocialLogin() {
  const { data: providers } = useQuery<ProviderAvailability>({ queryKey: ["/api/auth-providers"] });
  const loaded = providers !== undefined;
  const anyEnabled = loaded && providerMeta.some(({ id }) => providers[id] === true);
  return <div className="space-y-3">{providerMeta.map(({ id, label, icon: Icon }) => {
    const enabled = providers?.[id] === true;
    const status = getProviderStatus(loaded, enabled);
    return <Button key={id} type="button" size="lg" className={cn(PILL, "w-full gap-2 border-brand-linkedin bg-brand-linkedin font-semibold text-primary-foreground no-default-hover-elevate no-default-active-elevate hover:bg-brand-linkedin/90 active:bg-brand-linkedin", !enabled && "cursor-not-allowed opacity-60")}
      disabled={!enabled} aria-label={enabled ? `Continue with ${label}` : `${label} login is ${status.toLowerCase()}`}
      onClick={() => { if (enabled) { rememberAuthMethod(id); authClient.signIn.social({ provider: id, callbackURL: `${window.location.origin}${takeReturnTo() ?? "/dashboard"}` }); } }}
      data-testid={`button-social-${id}`}><Icon className="h-5 w-5" /><span>Continue with {label}</span></Button>;
  })}{loaded && !anyEnabled && <p className="text-center text-xs text-muted-foreground">LinkedIn sign-in isn't set up yet. Use your email for now.</p>}</div>;
}

function getProviderStatus(loaded: boolean, enabled: boolean): string {
  if (!loaded) return "Checking availability…";
  return enabled ? "Available now" : "Coming soon";
}
