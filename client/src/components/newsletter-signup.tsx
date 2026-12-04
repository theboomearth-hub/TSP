import { useId, useState, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { newsletterSignup, type NEWSLETTER_SOURCES } from "@shared/newsletter";
import { track } from "@/lib/analytics-consent";
import { ENTER, PRESS } from "@/components/motion/tokens";

type Status = { kind: "idle" } | { kind: "sending" } | { kind: "sent"; message: string } | { kind: "error"; message: string };
const TRY_AGAIN = "We couldn't sign you up just now. Please try again in a few minutes.";

type NewsletterSignupProps = Readonly<{
  source: typeof NEWSLETTER_SOURCES[number];
  /** Legacy; always renders light. */
  tone?: "light" | "dark";
  /** "inline" is the quiet one-row field used in the site footer. */
  layout?: "stacked" | "inline";
  /** Visible line above the field, read out with it. */
  intro?: string;
}>;

/** Email sign-up for the monthly newsletter; the server emails a confirmation link (double opt-in). */
export function NewsletterSignup({ source, tone = "light", layout = "stacked", intro }: NewsletterSignupProps) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = newsletterSignup.safeParse({ email, source });
    if (!parsed.success) return setStatus({ kind: "error", message: "Enter a valid email address." });
    setStatus({ kind: "sending" });
    try {
      const response = await fetch("/api/public/newsletter", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
      });
      const body = await response.json().catch(() => ({})) as { message?: string };
      if (response.status === 202) {
        track("newsletter_signup_requested", { source });
        return setStatus({ kind: "sent", message: body.message ?? "Check your inbox and click the link to confirm your subscription." });
      }
      setStatus({ kind: "error", message: response.status === 400 ? "Enter a valid email address." : body.message ?? TRY_AGAIN });
    } catch {
      setStatus({ kind: "error", message: TRY_AGAIN });
    }
  }

  // The legacy tone prop maps to light for source compatibility, never dark UI.
  const surfaceTone = tone === "dark" ? "light" : tone;
  const inline = layout === "inline";
  const descriptionIds = [intro ? `${id}-intro` : undefined, `${id}-note`, status.kind === "error" ? `${id}-error` : undefined].filter(Boolean).join(" ");
  const introLine = intro && <p id={`${id}-intro`} className="text-sm font-medium text-foreground">{intro}</p>;
  if (status.kind === "sent") {
    return (
      <div className="space-y-3">
        {introLine}
        <p role="status" data-tone={surfaceTone} className={ENTER + " " + (inline
          ? "flex items-start gap-2 text-sm font-medium text-foreground"
          : "flex items-start gap-3 rounded-card border bg-card p-surface-standard text-sm font-medium text-foreground")}>
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />{status.message}
        </p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate data-tone={surfaceTone} data-layout={layout} className="space-y-3">
      {introLine}
      <div className={inline ? "flex items-center gap-2" : "flex flex-col flex-wrap gap-2 sm:flex-row sm:items-center"}>
        <label htmlFor={id} className="sr-only">Email address</label>
        <Input id={id} type="email" autoComplete="email" inputMode="email" placeholder="you@company.com" value={email}
          onChange={event => { setEmail(event.target.value); if (status.kind === "error") setStatus({ kind: "idle" }); }}
          aria-invalid={status.kind === "error"} aria-describedby={descriptionIds}
          className="min-w-0 w-full flex-1 rounded-full px-4 transition-[border-color,box-shadow] duration-fast ease-out" />
        <Button type="submit" size="lg" variant={inline ? "outline" : "default"} className={inline ? `min-h-11 rounded-full px-5 ${PRESS}` : `rounded-full px-5 ${PRESS}`} disabled={status.kind === "sending"}>
          {status.kind === "sending" ? "Subscribing…" : "Subscribe"}
        </Button>
      </div>
      {status.kind === "error" && <p id={`${id}-error`} role="alert" className="text-sm font-medium text-destructive">{status.message}</p>}
      <p id={`${id}-note`} className="text-[0.8125rem] leading-5 text-muted-foreground">
        We'll email you a link to confirm first. Unsubscribe any time. See our{" "}
        <a href="/privacy" className="underline underline-offset-2">Privacy Policy</a>.
      </p>
    </form>
  );
}
