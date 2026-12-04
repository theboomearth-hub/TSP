/**
 * The only failure texts a publication's status may show. Raw crawler errors can contain URLs,
 * credentials, markup or internal addresses, so storage persists one of these fixed texts, chosen
 * from the failure category, and the status projection shows nothing else (user testing showed a
 * generic "Check its URL" for correct homepages; the category now gives the real reason).
 */
export const PUBLICATION_FAILURES: Readonly<Record<string, string>> = {
  challenge: "This publisher blocks automated readers on every page, including its feeds. Add it through a different source, or try again later.",
  http: "The publisher's site refused our reader or returned an error. We'll try again on the next refresh.",
  network: "The publisher's site couldn't be reached. We'll try again on the next refresh.",
  timeout: "The publisher's site took too long to respond. We'll try again on the next refresh.",
  robots: "The publisher's robots.txt doesn't allow automated reading, so we can't follow it.",
  feed: "No public feed or readable list of articles was found on this site.",
  quality: "No public feed or readable list of articles was found on this site.",
  url: "This address isn't a public website we can read. Check the URL.",
};
export const PUBLICATION_FAILURE_DEFAULT = "Could not connect this publication. We'll try again on the next refresh.";
export const PUBLICATION_NOT_SELECTED = "Publication is no longer selected.";

const ALLOWED = new Set([...Object.values(PUBLICATION_FAILURES), PUBLICATION_FAILURE_DEFAULT, PUBLICATION_NOT_SELECTED]);

export function publicationFailureText(error?: string, reason?: string): string {
  if (error === PUBLICATION_NOT_SELECTED) return error;
  return (reason && PUBLICATION_FAILURES[reason]) || PUBLICATION_FAILURE_DEFAULT;
}

/** A stored error is shown only if it is one of the fixed texts above; anything else is replaced. */
export function safePublicationFailure(stored: string | null | undefined): string {
  return stored && ALLOWED.has(stored) ? stored : PUBLICATION_FAILURE_DEFAULT;
}
