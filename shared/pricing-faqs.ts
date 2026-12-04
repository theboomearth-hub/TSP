/**
 * Pricing questions answered without live prices, which load per request. Shown on /pricing and
 * marked up as an FAQ, so search and AI answers about pricing can be correct before the plan
 * catalogue loads. Keep in step with the pricing page and the billing policies. At most four:
 * the real objections people raise before paying.
 */
export const PRICING_FAQS = [
  { question: "What does Pro add over Free?", answer: "Free lets you find stories and write drafts, with no card needed. Pro adds posting and scheduling to LinkedIn. The plan cards on this page list everything each plan includes." },
  { question: "Can I cancel any time?", answer: "Yes, from Billing. Pro stays on until the end of the period you paid for, and one-time purchases never renew. Refunds are covered by the refund policy." },
  { question: "Will my posts sound like AI?", answer: "Drafts use the tone you choose, and can learn your voice from your own writing samples if you add them. Each draft takes a position on a real story, names its source and doesn't claim experiences you haven't had. You edit every draft before it goes anywhere." },
  { question: "Is my LinkedIn account safe?", answer: "We post through LinkedIn's official connection. No browser extension, scraping or automatic engagement on LinkedIn, and nothing posts without your approval." },
] as const;

export function pricingFaqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: PRICING_FAQS.map(faq => ({ "@type": "Question", name: faq.question, acceptedAnswer: { "@type": "Answer", text: faq.answer } })),
  };
}
