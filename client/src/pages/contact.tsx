import { SEO } from "@/components/seo";
import { CalmPage, Container, PageIntro, Section, cardLabel, softCard } from "@/components/marketing/calm-page";
import { cn } from "@/lib/utils";
import { Stagger } from "@/components/motion/reveal";

const contacts = [
  {
    title: "General inquiries",
    description: "Questions about the product, your account, or anything else.",
    email: "hello@thesocialpundit.com",
  },
  {
    title: "Privacy requests",
    description: "Access, export, or delete your data.",
    email: "privacy@thesocialpundit.com",
  },
];

export default function ContactPage() {
  return (
    <CalmPage>
      <SEO
        title="Contact: Support, Sales and Feedback"
        canonical="/contact"
        description="Get in touch with the TheSocialPundit team for product support, billing questions, partnerships or feedback. We reply to every message."
      />
      <div data-testid="section-contact-hero">
        <PageIntro centered testId="text-contact-title" title="Get in touch"
          intro="Have a question, feedback, or just want to say hello? We'd love to hear from you." />
      </div>

      <Section className="pt-0 md:pt-0" testId="section-contact-cards">
        <Container className="max-w-4xl">
          <Stagger className="grid gap-6 sm:grid-cols-2">
            {contacts.map(contact => (
              <li key={contact.email} className={cn(softCard, "min-w-0 p-7")}>
                <h2 className={cn(cardLabel, "text-lg")}>{contact.title}</h2>
                <p className="mt-2 leading-[1.6] text-muted-foreground">{contact.description}</p>
                <a
                  href={`mailto:${contact.email}`}
                  className="mt-2 inline-flex min-h-11 max-w-full items-center break-all rounded-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 transition-[text-decoration-color] duration-fast ease-out hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  data-testid={`link-contact-${contact.email}`}
                >
                  {contact.email}
                </a>
              </li>
            ))}
          </Stagger>
        </Container>
      </Section>
    </CalmPage>
  );
}
