import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage, type TenantScope } from "../storage";
import { users } from "@shared/models/auth";
import { emailPreferences, INDUSTRY_SLUGS } from "@shared/schema";
import { focusDescriptionSchema, profileKeywordsSchema, profileListSchema } from "@shared/profile-preferences";
import { publicationCandidatesSchema, reconcilePublicationCandidates, type PublicationCandidate } from "@shared/publication-preferences";
import { searchEditionSchema } from "@shared/search-editions";

export function candidatesAreSelected(names: string[], candidates: PublicationCandidate[] = []) {
  return reconcilePublicationCandidates(names, candidates).length === candidates.length;
}

export const profileLists = {
  publications: profileListSchema.optional(),
  publicationCandidates: publicationCandidatesSchema.optional(),
  keywords: profileKeywordsSchema.optional(),
  influencers: profileListSchema.optional(),
  companies: profileListSchema.optional(),
};

export const completeOnboardingSchema = z.object({
  ...profileLists,
  focusDescription: focusDescriptionSchema,
  /** The news region setup searched with; saved so Discover keeps using it (it stayed en-US before). */
  searchEdition: searchEditionSchema.optional(),
  recommendedIndustry: z.enum(INDUSTRY_SLUGS).optional(),
}).refine(data => candidatesAreSelected(data.publications ?? [], data.publicationCandidates), {
  path: ["publicationCandidates"], message: "Publication candidates must match selected publication names",
});
export type CompleteOnboardingInput = z.input<typeof completeOnboardingSchema>;
export type CompleteOnboardingData = z.output<typeof completeOnboardingSchema>;

/**
 * Save a finished onboarding: the user's sources, topics, people and companies, and mark
 * onboarding completed. Used by "Finish setup" and by quick setup, so both save the same way.
 */
export async function completeOnboarding(scope: TenantScope, userId: string, data: CompleteOnboardingData) {
  const { focusDescription, publications, publicationCandidates, keywords, influencers, companies, recommendedIndustry, searchEdition } = data;
  if (recommendedIndustry) {
    await db.update(users).set({ industry: recommendedIndustry }).where(eq(users.id, userId));
    console.log(`[Onboarding] Updated user ${userId} industry to: ${recommendedIndustry}`);
  }
  const profileData = {
    focusDescription,
    onboardingStatus: "completed" as const,
    publications: publications || [],
    ...(publicationCandidates !== undefined ? { publicationCandidates } : {}),
    keywords: keywords || [],
    influencers: influencers || [],
    companies: companies || [],
    recommendedIndustry: recommendedIndustry || undefined,
    ...(searchEdition ? { searchEdition } : {}),
  };
  const existing = await storage.getUserProfile(scope);
  if (existing) return storage.updateUserProfile(scope, profileData);
  // A new profile starts in the zone the browser reported at registration, not the UTC default.
  const timezone = await registrationTimeZone(userId);
  return storage.createUserProfile(scope, { ...profileData, ...(timezone ? { timezone } : {}) });
}

async function registrationTimeZone(userId: string): Promise<string | null> {
  try {
    const [row] = await db.select({ zone: emailPreferences.digestTimezone }).from(emailPreferences).where(eq(emailPreferences.userId, userId)).limit(1);
    const zone = row?.zone;
    if (!zone || zone === "UTC") return null;
    new Intl.DateTimeFormat("en", { timeZone: zone }).format();
    return zone;
  } catch { return null; }
}
