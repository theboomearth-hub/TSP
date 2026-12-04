import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowRight, Check, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SEO } from "@/components/seo";
import {
  CalmPage, Container, FaqSection, Section, SectionTitle, cardLabel, displayHeading, leadLine, pill, softCard, textLink, useStartAction,
} from "@/components/marketing/calm-page";
import { ApproveVignette, DraftVignette } from "@/components/marketing/vignettes";
import { useIsSignedIn } from "@/lib/dev-auth";
import { formatPrice, intervalUnit, plansForCurrency, yearlySaving, type PublicBillingPlan } from "@/lib/billing";
import { cn } from "@/lib/utils";
import { useStagger } from "@/components/motion/entrance";
import { SWAP_IN } from "@/components/motion/tokens";
import { PRICING_FAQS, pricingFaqJsonLd } from "@shared/pricing-faqs";
import { pricingOffersJsonLd } from "@shared/public-billing";

const GLOBAL_CURRENCY = "USD";
type Period = "monthly" | "annual";

interface PlanCardProps {
  plan: PublicBillingPlan;
  name: string;
  summary: string;
  price: string;
  unit: string;
  detail?: string;
  highlight?: boolean;
  unavailableNote?: string;
  footnote?: string;
  action: { label: string; href: string };
  /** Cross-fade the price and its detail line when the billing period changes (never on first render). */
  swapped?: boolean;
}

function PlanCard({ plan, name, summary, price, unit, detail, highlight, unavailableNote, footnote, action, swapped }: PlanCardProps) {
  return (
    <article
      className={cn(softCard, "flex h-full min-w-0 flex-col p-7 sm:p-9", highlight && "border-primary/40 bg-primary/[0.04]")}
      data-testid={`plan-${plan.key}`}
      aria-labelledby={`plan-name-${plan.key}`}
    >
      <h2 id={`plan-name-${plan.key}`} className={cn(cardLabel, "text-xl")}>{name}</h2>
      <p className="mt-1 text-muted-foreground">{summary}</p>
      <p key={`price-${unit}`} className={cn("mt-6 font-heading text-[3.25rem] font-semibold leading-none tracking-[-0.03em] text-foreground", swapped && SWAP_IN)}>
        {price}<span className="ml-1 text-base font-normal tracking-normal text-muted-foreground">/ {unit}</span>
      </p>
      <p key={`detail-${unit}`} className={cn("mt-3 min-h-6 text-[0.9375rem] text-muted-foreground", swapped && SWAP_IN)}>{detail}</p>
      <ul className="mt-6 flex-1 space-y-3 border-t border-border/70 pt-6">
        {plan.features.map(feature => (
          <li key={feature} className="flex gap-3 leading-6 text-foreground">
            <Check className="mt-1 h-4 w-4 shrink-0 text-success" aria-hidden="true" />{feature}
          </li>
        ))}
      </ul>
      {unavailableNote && <p className="mt-6 text-[0.9375rem] text-muted-foreground">{unavailableNote}</p>}
      <Button asChild className={cn(pill, "mt-7 w-full")} variant={highlight ? "default" : "outline"}>
        <Link href={action.href}>{action.label}<ArrowRight aria-hidden="true" /></Link>
      </Button>
      {footnote && <p className="mt-3 text-center text-sm text-muted-foreground">{footnote}</p>}
    </article>
  );
}

/** The plan cards; on a phone the second one fades up as it scrolls in. */
function PlanGrid({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useStagger(ref);
  return <div ref={ref} className="mx-auto mt-10 grid max-w-4xl gap-6 text-left md:grid-cols-2">{children}</div>;
}

/** A labelled radio group: native radios keep arrow-key and screen-reader behaviour. */
function PeriodSwitch({ value, onChange, saving }: { value: Period; onChange: (period: Period) => void; saving: number }) {
  const options: Array<{ value: Period; label: string; note?: string }> = [
    { value: "monthly", label: "Monthly" },
    { value: "annual", label: "Yearly", note: saving > 0 ? `Save ${saving}%` : undefined },
  ];
  return (
    <fieldset className="mx-auto mt-8 w-fit max-w-full">
      <legend className="sr-only">Billing period</legend>
      <div className="flex flex-wrap justify-center gap-1 rounded-full border border-border/70 bg-muted/60 p-1">
        {options.map(option => (
          <label key={option.value} className="relative">
            <input type="radio" name="billing-period" value={option.value} checked={value === option.value}
              onChange={() => onChange(option.value)} className="peer sr-only" />
            <span className="flex min-h-12 cursor-pointer items-center gap-2 rounded-full px-6 text-[0.9375rem] font-semibold text-muted-foreground transition-[background-color,color,transform] duration-normal ease-out hover:text-foreground motion-safe:active:scale-[0.98] peer-checked:bg-card peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
              {option.label}
              {option.note && <span className="text-sm font-semibold text-success">{option.note}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function Pricing() {
  const isSignedIn = useIsSignedIn();
  const startFree = useStartAction();
  const [period, setPeriod] = useState<Period>("annual");
  const [switched, setSwitched] = useState(false);
  const { data, isPending, isError, refetch } = useQuery<{ plans: PublicBillingPlan[] }>({ queryKey: ["/api/public/billing/plans"], staleTime: 0, refetchOnMount: true });

  const free = data?.plans.find(plan => plan.amount === 0);
  const paid = data ? plansForCurrency(data.plans, GLOBAL_CURRENCY) : [];
  const monthly = paid.find(plan => plan.interval === "monthly");
  const yearly = paid.find(plan => plan.interval === "annual");
  const saving = monthly && yearly ? yearlySaving(monthly.amount, yearly.amount) : 0;
  const pro = (period === "annual" ? yearly : monthly) ?? yearly ?? monthly;
  const notYet = "Global checkout opens soon.";
  // Signed-out visitors would hit a sign-in wall at the billing page; account creation comes first.
  const buy = (plan: PublicBillingPlan) => plan.available === false ? startFree
    : { label: `Choose ${plan.name}`, href: isSignedIn ? "/dashboard/settings?tab=billing" : "/sign-up" };
  const renewal = (plan: PublicBillingPlan) => plan.recurringAvailable ? "Pay once or subscribe." : "Pay once. No automatic renewal.";
  const proDetail = (plan: PublicBillingPlan) => plan.interval === "annual"
    ? `About ${formatPrice(Math.round(plan.amount / 1200) * 100, plan.currency)} a month${saving > 0 ? `, ${saving}% less than monthly` : ""}. ${renewal(plan)}`
    : `Billed monthly. ${renewal(plan)}`;
  const loaded = !isError && data && data.plans.length > 0;

  return (
    <CalmPage testId="section-pricing">
      <SEO
        title="Pricing: Plans for AI LinkedIn Posts"
        canonical="/pricing"
        description="Start building professional authority for free, then upgrade when you need the complete creation, scheduling, publishing, and performance workflow."
        jsonLd={[
          {
            "@context": "https://schema.org",
            "@type": "WebPage",
            name: "Pricing",
            url: "https://www.thesocialpundit.com/pricing",
            isPartOf: { "@type": "WebSite", "@id": "https://www.thesocialpundit.com/#website", name: "TheSocialPundit", url: "https://www.thesocialpundit.com/" },
            inLanguage: "en",
          },
          pricingFaqJsonLd(),
          ...(data ? [pricingOffersJsonLd(data.plans, GLOBAL_CURRENCY)] : []),
        ]}
      />
      <section className="relative overflow-hidden pb-20 pt-14 md:pb-28 md:pt-20">
        <div className="pointer-events-none absolute left-1/2 top-40 h-[40rem] w-[60rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.07),transparent)]" aria-hidden="true" />
        <Container className="relative max-w-5xl text-center">
          <h1 className={cn(displayHeading, "mx-auto")}>Simple pricing</h1>
          <p className={cn(leadLine, "mx-auto mt-6 max-w-xl")}>Start free, no card. Upgrade when you want to post and schedule.</p>

          {isPending && <p role="status" className="mt-12 text-muted-foreground">Loading current plans…</p>}
          {(isError || (!isPending && !data?.plans.length)) && (
            <div className={cn(softCard, "mx-auto mt-12 max-w-2xl p-7 text-left sm:p-9")}>
              <h2 className={cn(cardLabel, "text-lg")}>Current pricing is temporarily unavailable.</h2>
              <p role="alert" className="mt-2 leading-[1.6] text-muted-foreground">We could not confirm the live plan catalog, so we are not showing stale prices. You can retry now or start free and choose a paid plan later.</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Button className={pill} onClick={() => refetch()}><RefreshCw aria-hidden="true" />Retry pricing</Button>
                <Button asChild variant="outline" className={cn(pill, "font-medium")}><Link href={startFree.href}>{startFree.label}<ArrowRight aria-hidden="true" /></Link></Button>
              </div>
            </div>
          )}
          {loaded && (
            <div data-testid="pricing-plans">
              {monthly && yearly && <PeriodSwitch value={period} onChange={next => { setSwitched(true); setPeriod(next); }} saving={saving} />}
              <PlanGrid>
                {free && <PlanCard plan={free} name={free.name} summary="Find stories and write drafts." price={formatPrice(0, GLOBAL_CURRENCY)} unit="month" detail="Free plan, no card needed" action={startFree} />}
                {pro && <PlanCard plan={pro} name={pro.name.replace(/\s+(monthly|yearly|annual)$/i, "")} summary="Everything in Free, plus post and schedule to LinkedIn." highlight
                  price={formatPrice(pro.amount, pro.currency)} unit={intervalUnit(pro.interval)} detail={proDetail(pro)}
                  unavailableNote={pro.available === false ? notYet : undefined} action={buy(pro)} swapped={switched}
                  footnote={pro.available === false ? undefined : "Prices in US dollars. Secure checkout by Razorpay."} />}
              </PlanGrid>
            </div>
          )}
          <p className="mt-10 text-[0.9375rem] text-muted-foreground">
            No card needed for Free · Nothing posts without your approval · Cancel any time
          </p>
        </Container>
      </section>

      <Section tone="muted" labelledBy="plans-compared-title">
        <Container>
          <SectionTitle id="plans-compared-title" title="What each plan does" centered />
          <div className="mx-auto mt-14 grid max-w-4xl gap-10 md:grid-cols-2 md:gap-8">
            <figure className="min-w-0">
              <figcaption className={cn(cardLabel, "mb-4 text-center")}>Free: find stories and draft</figcaption>
              <DraftVignette compact animate label="Free plan: a draft of your take, with its source named" />
            </figure>
            <figure className="min-w-0">
              <figcaption className={cn(cardLabel, "mb-4 text-center")}>Pro: post and schedule</figcaption>
              <ApproveVignette compact animate label="Pro plan: approve and post to LinkedIn through the official connection, or schedule it" />
            </figure>
          </div>
        </Container>
      </Section>

      <FaqSection id="pricing-faq-title" faqs={PRICING_FAQS}
        aside={<p className="mt-4 text-muted-foreground">Still unsure? <Link href="/contact" className={textLink}>Ask us</Link>.</p>}
        renderAnswer={faq => (
          <>
            {faq.answer}
            {faq.question === "Can I cancel any time?" && <> <Link href="/refund-policy" className={textLink}>Read the refund policy</Link>.</>}
          </>
        )} />
    </CalmPage>
  );
}
