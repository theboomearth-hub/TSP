import type { PhotoKey } from "./landing-photos";

/**
 * Every word on the home page lives here, so copy can change without touching layout.
 *
 * Show the product, don't describe it: marketing copy stays short (headings of at most six
 * words, supporting lines of at most fifteen, no paragraphs). The longer text below is product
 * UI inside the demos. We sell your take on today's news, grounded and safe: never promise reach,
 * growth or numbers, and never add customer quotes, logos, user counts or ratings (we have none).
 * marketing-claims.test.ts guards these rules.
 */

export const SIGN_UP_LABEL = "Start free";
export const NO_CARD = "No card needed";
export const WORKSPACE_LABEL = "Open your workspace";

export const HERO = {
  headline: "Your take on today’s industry news.",
  subline: "Pundit finds the stories in your field and drafts your post. You approve, it posts.",
  focusLabel: "What do you do?",
  focusPlaceholder: "e.g. Growth lead at a B2B fintech",
  tooShort: "Add a few more words, like your role and field.",
  submit: "Set up my feed",
  or: "or",
  trust: "Free plan · No card · Official LinkedIn connection",
};

/** Product UI in the hero demo (not marketing copy). */
export const HERO_DEMO = {
  label: "Example: Pundit picks a story, drafts your take with the source named, and you approve it for 9:00 tomorrow.",
  steps: ["Pick a story", "Get your take", "Approve"],
  stepsLabel: "The demo in three steps",
  replay: "Replay",
  replayLabel: "Replay the demo",
  window: "Pundit",
  feedTitle: "For you",
  feedCount: "3 new",
  fits: "Fits you",
  stories: [
    { outlet: "Marketing trade press", time: "2h", title: "Brands shift more budget into retail media" },
    { outlet: "Business press", time: "4h", title: "Agencies rebuild teams around first-party data" },
    { outlet: "Media news", time: "6h", title: "Streaming services add cheaper ad-supported plans" },
  ],
  draftTitle: "Your draft",
  tone: "Thought Leader",
  draft: [
    "Retail media keeps growing for one reason: it shows what sold, not just what was seen.",
    "That's a high bar for every other channel in your plan.",
    "Before you move budget, ask which of your channels can offer the same proof.",
  ],
  source: "Source: Marketing trade press",
  checked: "Checked against the story",
  edit: "Edit",
  approve: "Approve & post",
  approved: "Approved",
  scheduled: "Scheduled · 9:00 tomorrow",
};

export type ProductCardKey = "feed" | "draft" | "plan" | "calendar" | "samples" | "sources";

/** Zoom-style product grid: a real screenshot of the app and a label, no body text. */
export const PRODUCT_CARDS = {
  title: "Everything from idea to post.",
  href: "/how-it-works",
  cards: [
    { key: "feed" as ProductCardKey, label: "For you feed",
      alt: "The For you feed listing four industry stories, with the first one open beside the list" },
    { key: "draft" as ProductCardKey, label: "Draft my take",
      alt: "The composer with a draft of your take, the Thought Leader tone and a Source: Marketing trade press chip" },
    { key: "plan" as ProductCardKey, label: "Your 30-day plan",
      alt: "The 30-day plan suggesting a post idea for Monday, Wednesday and Friday" },
    { key: "calendar" as ProductCardKey, label: "Calendar",
      alt: "The December calendar with three scheduled LinkedIn posts and dashed suggestions from your plan" },
    { key: "samples" as ProductCardKey, label: "Writing samples",
      alt: "Writing samples turned on, with one sample of your own writing" },
    { key: "sources" as ProductCardKey, label: "Sources you follow",
      alt: "Sources you follow: four news sources, each switched on" },
  ],
};

export interface FieldTab {
  key: string;
  label: string;
  photo: PhotoKey;
  /** The industry page with more for this field. */
  href: string;
  more: string;
  /** At most ten words each. */
  bullets: [string, string, string];
  /** Product UI on the floating card. */
  story: string;
  excerpt: string;
  source: string;
}

export const FIELD_TABS = {
  title: "Made for the way you work",
  pickerLabel: "Choose your field",
  cardTitle: "Today's story for you",
  draftTitle: "Your draft",
  sourcePrefix: "Source:",
  allRoles: "All roles",
  allIndustries: "All industries",
  fields: [
    { key: "tech", label: "Tech & SaaS", photo: "technology", href: "/industries/technology-saas", more: "More for tech and SaaS",
      bullets: ["Pricing, AI and launch news, every morning", "Takes for founders, product and sales leaders", "A 30-day plan around your topics"],
      story: "Software buyers push vendors toward usage-based pricing", source: "Tech news",
      excerpt: "Per-seat pricing made sense when every user did the same job. AI breaks that." },
    { key: "media", label: "Marketing & media", photo: "media", href: "/industries/advertising-media", more: "More for marketing and media",
      bullets: ["Ad spend, platform and creative news, every morning", "Takes for brand, agency and media leaders", "Sources from the trade press you already read"],
      story: "Brands shift more budget into retail media", source: "Marketing trade press",
      excerpt: "Retail media keeps growing for one reason: it shows what sold." },
    { key: "finance", label: "Finance", photo: "finance", href: "/industries/financial-services", more: "More for financial services",
      bullets: ["Rates, regulation and fintech stories that matter to you", "Takes for bankers, CFOs and fintech founders", "Every story draft names its source"],
      story: "Banks open their payment systems to fintech partners", source: "Financial press",
      excerpt: "Opening the rails is the easy part. Approving partners fast is not." },
    { key: "healthcare", label: "Healthcare", photo: "healthcare", href: "/industries/healthcare-life-sciences", more: "More for healthcare",
      bullets: ["Policy, research and health tech news in one feed", "Takes for clinicians, operators and health founders", "Checked against the story before you post"],
      story: "Hospitals roll out AI note-taking in clinic visits", source: "Health news",
      excerpt: "The test for AI scribes isn't accuracy. It's time back with patients." },
    { key: "consulting", label: "Consulting", photo: "consulting", href: "/industries/consulting-professional-services", more: "More for consulting",
      bullets: ["News from your clients' industries, picked for you", "Takes that show expertise, not a sales pitch", "Plan a month of posts around your topics"],
      story: "Clients push consulting firms toward fixed-fee projects", source: "Business press",
      excerpt: "Fixed fees reward firms that know their work well enough to price it." },
  ] satisfies FieldTab[],
};

/** Honest facts instead of a stats band: nothing we can't prove. */
export const FACTS = {
  title: "At a glance",
  facts: [
    { big: "Official", caption: "LinkedIn connection" },
    { big: "Sourced", caption: "Source on every story draft" },
    { big: "Free", caption: "Plan, no card needed" },
  ],
};

export interface FieldExample {
  key: string;
  label: string;
  source: string;
  story: string;
  /** Deliberately generic, the way unguided AI writes: no specifics, emoji, hashtags. */
  generic: string;
  /** Specific and opinionated, built on the story. */
  take: string;
}

export const SAME_STORY = {
  title: "Same story. Two very different posts.",
  carouselLabel: "Example posts",
  storyPrefix: "The story:",
  genericLabel: "Generic AI",
  takeLabel: "Your take, with Pundit",
  you: "You",
  sourcePrefix: "Source:",
  checked: "Checked against the story",
  caption: "Built on the real story, in your voice, with the source named.",
  previous: "Previous example",
  next: "Next example",
  of: "of",
  examples: [
    { key: "marketing", label: "Marketing",
      source: "Marketing trade press", story: "Brands test AI-made ad creative at scale",
      generic: "🎯 In today's fast-paced world, AI is transforming marketing! ✨\n\nCreativity + technology = the future. Are you ready to embrace the change? 🔥\n\n#Marketing #AI #Creativity #Branding #Innovation",
      take: "Making more ads was never the hard part. Knowing which one earned the sale is. Fix measurement before you scale AI creative, or you'll just produce more guesses, faster." },
    { key: "tech", label: "Tech & SaaS",
      source: "Tech news", story: "Software buyers push vendors toward usage-based pricing",
      generic: "🚀 In today's fast-paced world, pricing is changing faster than ever! 💡\n\nThe companies that adapt will thrive. The rest will be left behind. 👇\n\n#SaaS #Pricing #Innovation #Leadership #Tech",
      take: "Per-seat pricing made sense when every user did the same job. AI breaks that. If your best customers need fewer seats each year, you're pricing the past. Charge for an outcome your buyer can measure." },
    { key: "healthcare", label: "Healthcare",
      source: "Health news", story: "Hospitals roll out AI note-taking in clinic visits",
      generic: "🏥 In today's fast-paced world, AI is revolutionizing healthcare! 💙\n\nTechnology is changing lives every single day. The future of medicine is here. 🙌\n\n#Healthcare #AI #DigitalHealth #Innovation #Medicine",
      take: "The test for AI scribes isn't accuracy. It's whether doctors get time back with patients. If no one measures that, the pilot will look great and change nothing." },
    { key: "recruiting", label: "Recruiting",
      source: "HR news", story: "More employers drop degree requirements from job ads",
      generic: "🎓 In today's fast-paced world, skills matter more than ever! 🌟\n\nThe future of work is here. Embrace change and never stop learning! 💪\n\n#Hiring #FutureOfWork #Skills #HR #Careers",
      take: "Dropping the degree line is the easy step. The hard one is teaching hiring managers to test for skills they used to assume. Without that, only the job ad changes." },
  ] satisfies FieldExample[],
};

export const FAQ_COPY = {
  title: "Common questions",
  more: "Something else?",
  contact: "Contact us",
};

export const FAQS = [
  { question: "Will people be able to tell it's AI?",
    answer: "Drafts start from a real story and your view, not a template, and use your tone. Read and edit before you post: LinkedIn asks that posts reflect your own voice and perspective." },
  { question: "Could it make things up?",
    answer: "Pundit checks drafts against the story and won't write experiences you didn't share. That lowers the risk but can't remove it, so you always review before anything posts." },
  { question: "Is my LinkedIn account safe?",
    answer: "We post through LinkedIn's official connection. There's no scraping and no automatic liking or commenting on LinkedIn, and nothing posts without your approval." },
  { question: "Why not just use ChatGPT?",
    answer: "You can. Pundit does the parts ChatGPT doesn't: it finds today's stories in your field, names sources, checks claims and keeps your 30-day plan." },
  { question: "What's free, and what does Pro add?",
    answer: "The free plan lets you find stories and write drafts, with no card needed. Pro adds posting and scheduling to LinkedIn. You can cancel any time from Billing." },
];

/** FAQPage structured data, built from the same questions the page shows. */
export function faqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map(faq => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };
}

export const FINAL_CTA = {
  title: "Have something worth saying tomorrow?",
  pricing: "See pricing",
  trust: "Free plan · No card",
  /** Product UI on the floating notification. */
  notification: { title: "3 stories for you today", meta: "Pundit · 7:00" },
};
