/** Opt-in client experiences backed by `feature_flags` rows. A missing row keeps the default experience. */
export const CLIENT_FEATURE_FLAGS = {
  linkedinInbox: "linkedin_inbox_ui",
  /** Off: Settings → Integrations offers LinkedIn only. Other integrations remain implemented for later. */
  allIntegrations: "all_integrations_ui",
} as const;

/** Integrations offered while the product is LinkedIn-first. */
export const OFFERED_INTEGRATIONS: readonly string[] = ["linkedin"];

export type ClientFeatureName = keyof typeof CLIENT_FEATURE_FLAGS;
/**
 * Tenant flags, plus `articleSourcing`: a server-wide switch (ARTICLE_SOURCING_ENABLED) for feeds, news search
 * and the story inbox. Off, setup asks only what the person writes about and the workspace starts no story search.
 */
export type ClientFeatures = Record<ClientFeatureName, boolean> & { articleSourcing: boolean };

export const DISABLED_CLIENT_FEATURES: ClientFeatures = {
  ...Object.fromEntries(Object.keys(CLIENT_FEATURE_FLAGS).map(name => [name, false])) as Record<ClientFeatureName, boolean>,
  articleSourcing: false,
};
