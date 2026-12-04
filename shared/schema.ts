import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, boolean, jsonb, index, integer, unique, numeric, primaryKey, foreignKey, check } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { publicationCandidatesSchema, type PublicationCandidate } from "./publication-preferences";
import type { SearchQueryState } from "./search-query-plan";
import type { InboxRefreshResult } from "./inbox-refresh";
import type { ArticleQuality } from "./article-quality";
import type { AnalyticsAvailability, AnalyticsMetrics } from "./analytics-availability";
import { users } from "./models/auth";
import { tenants } from "./models/tenancy";

export * from "./models/auth";
export * from "./models/tenancy";

// Kept in sync by hand with server/services/punditBrain.ts's PlatformKey —
// that file is the source of truth for what a platform IS (spec/limits),
// this is only the list of valid keys for the enabled-platforms preference.
export const ALL_PLATFORM_KEYS = [
  "linkedin", "twitter", "threads", "bluesky", "substack", "medium", "reddit",
  "mastodon", "devto", "hashnode", "quora", "facebook", "telegram", "discord",
  "farcaster", "xiaohongshu", "weibo", "wechat", "maimai", "vk", "line", "naver", "xing",
] as const;

export const userProfiles = pgTable("user_profiles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  focusDescription: text("focus_description"),
  onboardingStatus: varchar("onboarding_status").default("pending").notNull(),
  /** AI-recommended industry slug, based on focusDescription analysis */
  recommendedIndustry: varchar("recommended_industry"),
  publications: jsonb("publications").$type<string[]>().default([]),
  publicationCandidates: jsonb("publication_candidates").$type<PublicationCandidate[]>().notNull().default([]),
  /** Keywords with weights: {keyword, weight: 0-1, category} */
  keywords: jsonb("keywords").$type<Array<{ keyword: string; weight: number; category?: string }>>().default([]),
  influencers: jsonb("influencers").$type<string[]>().default([]),
  companies: jsonb("companies").$type<string[]>().default([]),
  searchEdition: text("search_edition").notNull().default("en-US"),
  /** Server-owned reservation cursors; never writable through profile APIs. */
  searchQueryState: jsonb("search_query_state").$type<SearchQueryState | Record<string, never>>().notNull().default({}),
  /** Which draft-generation platforms this user has enabled, for the Plugins page. */
  enabledPlatforms: jsonb("enabled_platforms").$type<string[]>().notNull().default(ALL_PLATFORM_KEYS as unknown as string[]),
  defaultPlatform: varchar("default_platform"),
  defaultTone: varchar("default_tone").notNull().default("professional"),
  preferredPublishTime: varchar("preferred_publish_time").notNull().default("09:00"),
  timezone: varchar("timezone").notNull().default("UTC"),
  /** False while `timezone` is the untouched default (migration 0067): it may follow the browser. */
  timezoneChosen: boolean("timezone_chosen").notNull().default(false),
  requirePublishReview: boolean("require_publish_review").notNull().default(true),
  autoPublish: boolean("auto_publish").notNull().default(false),
  dailyDigest: boolean("daily_digest").notNull().default(true),
  contentAlerts: boolean("content_alerts").notNull().default(false),
  productUpdates: boolean("product_updates").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  unique("uniq_user_profiles_tenant_user").on(table.tenantId, table.userId),
  index("idx_user_profiles_tenant").on(table.tenantId),
  check("user_profiles_search_edition_check", sql`${table.searchEdition} in ('en-US', 'en-GB', 'en-IN', 'hi-IN', 'fr-FR', 'de-DE', 'es-ES', 'pt-BR', 'ja-JP', 'en-AU', 'en-CA')`),
  check("user_profiles_search_query_state_object_check", sql`jsonb_typeof(${table.searchQueryState}) = 'object'`),
]);

/** Durable discovery leases and resolved tombstones; never client-writable profile data. */
export const publicationResolutions = pgTable("publication_resolutions", {
  tenantId: varchar("tenant_id").notNull(),
  userId: varchar("user_id").notNull(),
  url: text("url").notNull(),
  lastAttemptAt: timestamp("last_attempt_at").notNull(),
  status: varchar("status").$type<"checking" | "failed" | "resolved">().notNull(),
  error: varchar("error", { length: 300 }),
  // Intentionally not a source FK: deletion must leave a resolved tombstone.
  sourceId: varchar("source_id"),
  // Durable canonical identity, including after the source row has been deleted.
  resolvedFeedUrl: text("resolved_feed_url"),
  claimToken: varchar("claim_token"),
  leaseUntil: timestamp("lease_until"),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.userId, table.url] }),
  index("idx_publication_resolutions_retry").on(table.tenantId, table.userId, table.lastAttemptAt),
  foreignKey({ name: "publication_resolutions_profile_fk", columns: [table.tenantId, table.userId], foreignColumns: [userProfiles.tenantId, userProfiles.userId] }).onDelete("cascade"),
  check("publication_resolutions_status_check", sql`${table.status} in ('checking', 'failed', 'resolved')`),
  check("publication_resolutions_url_check", sql`length(${table.url}) between 1 and 2048`),
  check("publication_resolutions_lease_check", sql`(${table.status} = 'checking' and ${table.claimToken} is not null and ${table.leaseUntil} is not null) or (${table.status} != 'checking' and ${table.claimToken} is null and ${table.leaseUntil} is null)`),
]);

export type PublicationResolution = typeof publicationResolutions.$inferSelect;

/** Canonical deletion intent exists even before any publication discovery/profile. */
export const userSourceDeletions = pgTable("user_source_deletions", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  feedUrl: text("feed_url").notNull(),
  // Deliberately not a source FK: this identifies the removed source in alias tombstones.
  sourceId: varchar("source_id").notNull(),
  deletedAt: timestamp("deleted_at").notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.userId, table.feedUrl] }),
]);

export const inboxItems = pgTable("inbox_items", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  headline: text("headline").notNull(),
  source: varchar("source").notNull(),
  articleUrl: text("article_url").notNull(),
  canonicalUrl: text("canonical_url"),
  version: integer("version").notNull().default(0),
  matchedKeywords: jsonb("matched_keywords").$type<string[]>().default([]),
  /** Relevance score 0-1: how relevant this article is to user's interests */
  relevanceScore: numeric("relevance_score").default('0.5'),
  /** Reason why this article matched (for debugging/UX) */
  relevanceReason: text("relevance_reason"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  discoveredAt: timestamp("discovered_at", { withTimezone: true }),
  rankingScore: numeric("ranking_score"),
  qualityMetadata: jsonb("quality_metadata").$type<ArticleQuality>(),
  summary: text("summary"),
  status: varchar("status").default("active").notNull(),
  /** Active stories only: hidden from For you and protected from auto-refresh replacement until this time. */
  snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_inbox_user").on(table.userId),
  index("idx_inbox_snoozed_until").on(table.tenantId, table.userId, table.snoozedUntil).where(sql`${table.snoozedUntil} is not null`),
  // Bounded accelerator only: callers must also compare the exact canonical URL.
  index("idx_inbox_canonical").on(table.tenantId, table.userId, sql`md5(${table.canonicalUrl})`),
  index("idx_inbox_tenant_status").on(table.tenantId, table.status, table.createdAt),
  index("idx_inbox_discovery_window").on(table.tenantId, table.userId, table.discoveredAt, table.id).where(sql`${table.discoveredAt} is not null`),
  check("inbox_quality_metadata_bounded", sql`${table.qualityMetadata} is null or (jsonb_typeof(${table.qualityMetadata}) = 'object' and octet_length(${table.qualityMetadata}::text) <= 262144)`),
  check("inbox_ranking_score_range", sql`${table.rankingScore} is null or (${table.rankingScore} >= 0 and ${table.rankingScore} <= 1)`),
]);

export const inboxRefreshReceipts = pgTable("inbox_refresh_receipts", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  operationId: varchar("operation_id", { length: 200 }).notNull(),
  autoRefresh: boolean("auto_refresh").notNull(),
  result: jsonb("result").$type<InboxRefreshResult>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId, table.operationId] })]);

/** Per-user explicit opens of Discover rows. Auto-selection never writes here. */
export const inboxReads = pgTable("inbox_reads", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  inboxItemId: varchar("inbox_item_id").notNull().references(() => inboxItems.id, { onDelete: "cascade" }),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId, table.inboxItemId] })]);

/** Short private notes owned by one tenant member (migration 0059). */
export const userNotes = pgTable("user_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("idx_user_notes_tenant_user_created").on(table.tenantId, table.userId, table.createdAt.desc()),
  check("user_notes_text_length", sql`char_length(btrim(${table.text})) between 1 and 1000`),
]);

export type UserNote = typeof userNotes.$inferSelect;

/** Cross-device Discover visit marker: `previousVisitAt` defines what counts as New. */
export const discoverVisits = pgTable("discover_visits", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  currentVisitAt: timestamp("current_visit_at", { withTimezone: true }).notNull(),
  previousVisitAt: timestamp("previous_visit_at", { withTimezone: true }),
}, table => [primaryKey({ columns: [table.tenantId, table.userId] })]);

export const drafts = pgTable("drafts", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  inboxItemId: varchar("inbox_item_id"),
  platform: varchar("platform").notNull(),
  tone: varchar("tone").notNull(),
  content: text("content").notNull(),
  status: varchar("status").default("draft").notNull(),
  publishStatus: varchar("publish_status").default("draft").notNull(),
  media: jsonb("media").$type<Array<{ id: string; type: "image" | "video" | "audio"; name: string; url: string }>>().default([]),
  platformPublishRules: jsonb("platform_publish_rules").$type<Record<string, boolean>>().default({}),
  publishApprovalHash: varchar("publish_approval_hash"),
  publishApprovedAt: timestamp("publish_approved_at"),
  publishApprovedBy: varchar("publish_approved_by"),
  scheduledAt: timestamp("scheduled_at"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_drafts_user").on(table.userId),
  index("idx_drafts_tenant_status").on(table.tenantId, table.status, table.updatedAt),
  index("idx_drafts_publish_status").on(table.publishStatus),
  index("idx_drafts_tenant_publish_status").on(table.tenantId, table.publishStatus, table.scheduledAt),
]);

/** Content-free quality signals for evaluating generation usefulness. No draft text is copied here. */
export const draftFeedbackEvents = pgTable("draft_feedback_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull(),
  userId: varchar("user_id").notNull(),
  draftId: varchar("draft_id").notNull(),
  eventType: varchar("event_type").notNull(),
  previousLength: integer("previous_length"),
  newLength: integer("new_length"),
  changeRatio: numeric("change_ratio", { precision: 5, scale: 4 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("idx_draft_feedback_tenant_created").on(table.tenantId, table.createdAt),
  index("idx_draft_feedback_draft").on(table.tenantId, table.draftId),
]);

export const INDUSTRY_SLUGS = [
  "media_advertising",
  "product_marketing",
  "technology_saas",
  "finance_banking",
  "healthcare_pharma",
  "consulting_services",
  "ecommerce_retail",
  "real_estate",
  "education_edtech",
  "manufacturing",
  "energy_sustainability",
  "legal_services",
  "nonprofit_ngo",
  "government_public",
  "hospitality_travel",
  "entertainment_media",
  "telecommunications",
  "agriculture",
  "other",
] as const;

export type IndustrySlug = typeof INDUSTRY_SLUGS[number];

/** Content tones/writing styles for generated drafts */
export const CONTENT_TONES = [
  "professional",
  "casual",
  "humorous",
  "inspirational",
  "educational",
  "thought_leadership",
  "conversational",
  "formal",
  "storytelling",
  "data_driven",
  "motivational",
  "sarcastic",
  "empathetic",
  "urgent",
] as const;

export type ContentTone = typeof CONTENT_TONES[number];

/** Content types/formats for articles and posts */
export const CONTENT_TYPES = [
  "article",
  "listicle",
  "news",
  "opinion",
  "how_to",
  "case_study",
  "infographic",
  "video",
  "podcast",
  "interview",
  "announcement",
  "roundup",
  "thought_piece",
  "tip",
  "quote",
  "story",
  "analysis",
  "tutorial",
  "research",
] as const;

export type ContentType = typeof CONTENT_TYPES[number];

/** Content categories/topics for better organization */
export const CONTENT_CATEGORIES = [
  "product_launch",
  "company_news",
  "industry_news",
  "market_trends",
  "leadership_insights",
  "customer_success",
  "case_study",
  "technical_deep_dive",
  "career_development",
  "company_culture",
  "sustainability",
  "innovation",
  "research_findings",
  "events",
  "partnerships",
  "awards",
  "thought_leadership",
  "educational_content",
  "behind_the_scenes",
  "employee_spotlight",
] as const;

export type ContentCategory = typeof CONTENT_CATEGORIES[number];

/** Target audience segments for content personalization */
export const AUDIENCE_SEGMENTS = [
  "customers",
  "prospects",
  "partners",
  "investors",
  "employees",
  "industry_peers",
  "students",
  "general_public",
  "media",
  "influencers",
  "decision_makers",
  "early_adopters",
  "enterprise",
  "startups",
  "ngo_nonprofit",
] as const;

export type AudienceSegment = typeof AUDIENCE_SEGMENTS[number];

/** Content performance metrics to track */
export const PERFORMANCE_METRICS = [
  "impressions",
  "engagement_rate",
  "click_through_rate",
  "conversion_rate",
  "shares",
  "comments",
  "likes",
  "followers_gained",
  "reach",
  "save_rate",
  "sentiment_score",
  "time_spent",
  "bounce_rate",
  "retention_rate",
] as const;

export type PerformanceMetric = typeof PERFORMANCE_METRICS[number];

/** Publishing strategies for content distribution */
export const PUBLISHING_STRATEGIES = [
  "immediate",
  "scheduled",
  "auto_optimal_time",
  "recurring",
  "evergreen",
  "seasonal",
  "event_driven",
  "batch_scheduled",
] as const;

export type PublishingStrategy = typeof PUBLISHING_STRATEGIES[number];

/** Sentiment/emotional tone of content */
export const CONTENT_SENTIMENTS = [
  "positive",
  "neutral",
  "negative",
  "mixed",
  "optimistic",
  "critical",
  "educational",
  "entertaining",
] as const;

export type ContentSentiment = typeof CONTENT_SENTIMENTS[number];

/**
 * Platform-curated reference feeds, kept only as an opt-in suggestion catalog
 * (surfaced via /api/sources/suggestions) that a user can choose to add to
 * their own `userSources` list. Never fetched or auto-applied on a user's
 * behalf — Discover is driven exclusively by userSources + the user's own
 * keywords/companies/influencers.
 */
export const industrySources = pgTable("industry_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  industry: varchar("industry").notNull(),
  name: varchar("name").notNull(),
  feedUrl: text("feed_url").notNull(),
  feedType: varchar("feed_type").default("rss").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  priority: integer("priority").default(0),
  lastFetchedAt: timestamp("last_fetched_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [index("idx_industry_sources_industry").on(table.industry)]);

/** A user's own explicitly-added content sources — the only thing Discover fetches from besides live keyword search. */
export const userSources = pgTable("user_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  userId: varchar("user_id").notNull(),
  name: varchar("name").notNull(),
  feedUrl: text("feed_url").notNull(),
  /** "feed" = a real RSS/Atom/JSON feed at feedUrl, parsed by universalFeedParser. "webpage" = no feed exists; feedUrl is a plain page scraped directly instead. */
  sourceType: varchar("source_type").notNull().default("feed"),
  /** How this row was created: typed directly by the user, resolved from a Publications entry, or added from the suggestions catalog. */
  addedVia: varchar("added_via").notNull().default("manual"),
  isActive: boolean("is_active").default(true).notNull(),
  lastFetchedAt: timestamp("last_fetched_at"),
  lastFetchStatus: varchar("last_fetch_status"),
  lastFetchError: text("last_fetch_error"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_user_sources_tenant_user").on(table.tenantId, table.userId),
  unique("uniq_user_sources_tenant_user_feed").on(table.tenantId, table.userId, table.feedUrl),
]);

/** Platform-wide feature flags for the Super Admin surface — not tenant-scoped. */
export const featureFlags = pgTable("feature_flags", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: varchar("key").notNull().unique(),
  description: text("description"),
  enabled: boolean("enabled").default(false).notNull(),
  owner: varchar("owner"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  tenantIds: jsonb("tenant_ids").$type<string[]>().default([]).notNull(),
  revision: integer("revision").default(1).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const adminIncidents = pgTable("admin_incidents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  signal: varchar("signal").notNull().unique(),
  severity: varchar("severity").$type<"warning" | "critical">().notNull(),
  state: varchar("state").$type<"open" | "acknowledged" | "resolved">().default("open").notNull(),
  summary: varchar("summary").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  acknowledgedBy: varchar("acknowledged_by"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  version: integer("version").default(1).notNull(),
});
export const adminTenantRollups = pgTable("admin_tenant_rollups", {
  tenantId: varchar("tenant_id").primaryKey(),
  inboxItems: integer("inbox_items").notNull(),
  drafts: integer("drafts").notNull(),
  engineRuns: integer("engine_runs").notNull(),
  failedSchedules: integer("failed_schedules").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).defaultNow().notNull(),
});
export const adminQuotaGrants = pgTable("admin_quota_grants", {
  id: varchar("id").primaryKey(),
  tenantId: varchar("tenant_id").notNull(),
  additional: integer("additional").notNull(),
  createdBy: varchar("created_by").notNull(),
  reason: varchar("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});
export const adminFlagHistory = pgTable("admin_flag_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  flagKey: varchar("flag_key").notNull(),
  actorId: varchar("actor_id").notNull(),
  reason: varchar("reason").notNull(),
  operation: varchar("operation").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const aiAttemptObservations = pgTable("ai_attempt_observations", {
  id: varchar("id").primaryKey(),
  tenantId: varchar("tenant_id").notNull(),
  provider: varchar("provider").notNull(),
  model: varchar("model"),
  outcome: varchar("outcome").$type<"succeeded" | "failed">().notNull(),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  providerCostUsd: numeric("provider_cost_usd", { precision: 20, scale: 10 }),
  durationMs: integer("duration_ms").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const creationSessions = pgTable("creation_sessions", {
  tenantId: varchar("tenant_id").notNull(),
  userId: varchar("user_id").notNull(),
  revision: integer("revision").notNull().default(0),
  state: jsonb("state").$type<import("./creation-session").CreationSession>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId] })]);

export const emailPreferences = pgTable("email_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().unique(),
  marketing: boolean("marketing").notNull().default(true),
  productUpdates: boolean("product_updates").notNull().default(true),
  dailyDigest: boolean("daily_digest").notNull().default(true),
  contentAlerts: boolean("content_alerts").notNull().default(false),
  publishing: boolean("publishing").notNull().default(true),
  accountAlerts: boolean("account_alerts").notNull().default(true),
  weeklySummary: boolean("weekly_summary").notNull().default(false),
  reminders: boolean("reminders").notNull().default(true),
  // Phase 5 (migration 0063).
  mondayPlan: boolean("monday_plan").notNull().default(true),
  topPicksWeekly: boolean("top_picks_weekly").notNull().default(false),
  watchlistAlerts: boolean("watchlist_alerts").notNull().default(true),
  remindersPausedUntil: timestamp("reminders_paused_until"),
  digestTimezone: varchar("digest_timezone").notNull().default("UTC"),
  digestTime: varchar("digest_time").notNull().default("09:00"),
  unsubscribedAt: timestamp("unsubscribed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type DigestDeliveryContext = { tenantId: string; articleIds: string[] };

// Account-wide communication records, like email_deliveries; never expose these
// through tenant APIs. Announcement mutations require audited platform permission.
export const emailCampaigns = pgTable("email_campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  content: jsonb("content").$type<import("./email-announcements").Announcement>().notNull(),
  status: varchar("status").$type<"draft" | "active" | "paused" | "completed">().notNull().default("draft"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
});

export const emailCampaignRecipients = pgTable("email_campaign_recipients", {
  campaignId: varchar("campaign_id").notNull().references(() => emailCampaigns.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  outcome: varchar("outcome"),
  retryAt: timestamp("retry_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.campaignId, table.userId] }),
  index("idx_email_campaign_pending").on(table.campaignId, table.retryAt, table.userId).where(sql`${table.outcome} is null`),
]);

export const billingEmailNotifications = pgTable("billing_email_notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull(),
  paymentId: varchar("payment_id").notNull().unique(),
  recipient: varchar("recipient").notNull(),
  recipientName: varchar("recipient_name").notNull(),
  outcome: varchar("outcome"),
  retryAt: timestamp("retry_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("idx_billing_email_pending").on(table.retryAt, table.id).where(sql`${table.outcome} is null`),
]);

export const emailDeliveries = pgTable("email_deliveries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  recipient: varchar("recipient").notNull(),
  type: varchar("type").notNull(),
  dedupeKey: varchar("dedupe_key").unique(),
  status: varchar("status").notNull().default("pending"),
  providerMessageId: varchar("provider_message_id"),
  errorMessage: text("error_message"),
  claimToken: varchar("claim_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  retryAt: timestamp("retry_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  digestContext: jsonb("digest_context").$type<DigestDeliveryContext>(),
  sentAt: timestamp("sent_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [
  index("idx_email_digest_history").on(table.userId, sql`(${table.digestContext}->>'tenantId')`)
    .where(sql`${table.type} = 'daily_digest' and ${table.status} in ('pending', 'sending', 'sent', 'unknown')`),
]);

export const insertFeatureFlagSchema = createInsertSchema(featureFlags).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertFeatureFlag = z.infer<typeof insertFeatureFlagSchema>;
export type FeatureFlag = typeof featureFlags.$inferSelect;

export const billingPlans = pgTable("billing_plans", {
  id: varchar("id").primaryKey(),
  key: varchar("key").notNull().unique(),
  name: varchar("name").notNull(),
  description: text("description"),
  amount: integer("amount").notNull(),
  currency: varchar("currency").notNull().default("INR"),
  interval: varchar("interval").notNull().default("monthly"),
  razorpayPlanId: varchar("razorpay_plan_id"),
  features: jsonb("features").$type<string[]>().default([]),
  isActive: boolean("is_active").notNull().default(true),
  /** Shown on the public pricing page; a listed plan may be inactive (not yet purchasable). */
  listed: boolean("listed").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Public newsletter sign-ups; see migrations/0044_newsletter_subscribers.sql. */
export const newsletterSubscribers = pgTable("newsletter_subscribers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email", { length: 254 }).notNull().unique(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  tokenNonce: varchar("token_nonce", { length: 64 }).notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  consentText: text("consent_text").notNull(),
  requestedAt: timestamp("requested_at").notNull().defaultNow(),
  confirmationSentAt: timestamp("confirmation_sent_at"),
  confirmedAt: timestamp("confirmed_at"),
  unsubscribedAt: timestamp("unsubscribed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Shared article index catalogue; see migrations/0045_shared_index.sql. Not tenant-scoped. */
export const publications = pgTable("publications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name").notNull(),
  siteUrl: text("site_url").notNull().default(""),
  feedUrl: text("feed_url").notNull().unique(),
  sourceType: varchar("source_type", { length: 20 }).notNull().default("feed"),
  addedVia: varchar("added_via", { length: 40 }).notNull().default("user-source"),
  isActive: boolean("is_active").notNull().default(true),
  lastCrawledAt: timestamp("last_crawled_at"),
  lastCrawlStatus: varchar("last_crawl_status", { length: 20 }),
  lastCrawlError: text("last_crawl_error"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  etag: text("etag"),
  lastModified: text("last_modified"),
  /** WebSub: the hub that pushes this feed's updates, our shared secret and the lease we hold. */
  hubUrl: text("hub_url"),
  websubSecret: text("websub_secret"),
  websubSubscribedAt: timestamp("websub_subscribed_at"),
  websubLeaseExpiresAt: timestamp("websub_lease_expires_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
export type Publication = typeof publications.$inferSelect;

/** Publisher domains seen behind search results, outbound links or GDELT, waiting to be probed for a feed. Not tenant-scoped. */
export const discoveredSites = pgTable("discovered_sites", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  origin: text("origin").notNull().unique(),
  seenVia: varchar("seen_via", { length: 20 }).notNull().default("search"),
  seenCount: integer("seen_count").notNull().default(1),
  firstSeenAt: timestamp("first_seen_at").notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  probedAt: timestamp("probed_at"),
  publicationId: varchar("publication_id").references(() => publications.id, { onDelete: "set null" }),
  note: text("note"),
});
export type DiscoveredSite = typeof discoveredSites.$inferSelect;

/** Topics, companies and people across all accounts, with no account attached; used to pick stories out of global feeds. */
export const watchTerms = pgTable("watch_terms", {
  term: text("term").primaryKey(),
  kind: varchar("kind", { length: 20 }).notNull(),
  seenCount: integer("seen_count").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
});

/** Shared article pool: every story the crawler has seen, keyed by canonical URL. Not tenant-scoped. */
export const pooledArticles = pgTable("pooled_articles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  publicationId: varchar("publication_id").references(() => publications.id, { onDelete: "set null" }),
  canonicalUrl: text("canonical_url").notNull().unique(),
  title: text("title").notNull(),
  source: varchar("source").notNull(),
  sourceOrigin: text("source_origin"),
  content: text("content").notNull().default(""),
  inputKind: varchar("input_kind", { length: 20 }).notNull().default("feed_excerpt"),
  /** NULL until the body has been fetched; then whether the page held readable article prose. */
  readable: boolean("readable"),
  publishedAt: timestamp("published_at"),
  fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  bodyFetchedAt: timestamp("body_fetched_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // `search` (tsvector) and `body_hash` (md5 of content) are generated columns, written only by the database.
});
export type PooledArticle = typeof pooledArticles.$inferSelect;

export const billingCustomers = pgTable("billing_customers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().unique(),
  razorpayCustomerId: varchar("razorpay_customer_id").notNull().unique(),
  email: varchar("email").notNull(),
  name: varchar("name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const subscriptions = pgTable("subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull(),
  billingCustomerId: varchar("billing_customer_id").notNull(),
  planId: varchar("plan_id").notNull(),
  razorpaySubscriptionId: varchar("razorpay_subscription_id").unique(),
  // Immutable checkout binding; provider notes are routing hints, never authority.
  razorpayOrderId: varchar("razorpay_order_id").unique(),
  checkoutAmount: integer("checkout_amount"),
  checkoutCurrency: varchar("checkout_currency"),
  checkoutInterval: varchar("checkout_interval"),
  checkoutProviderPlanId: varchar("checkout_provider_plan_id"),
  checkoutProviderCustomerId: varchar("checkout_provider_customer_id"),
  status: varchar("status").notNull().default("created"),
  currentPeriodStart: timestamp("current_period_start"),
  currentPeriodEnd: timestamp("current_period_end"),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  pausedAt: timestamp("paused_at"),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [index("idx_subscriptions_tenant").on(table.tenantId), index("idx_subscriptions_status").on(table.status)]);

export const payments = pgTable("payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull(),
  subscriptionId: varchar("subscription_id"),
  razorpayPaymentId: varchar("razorpay_payment_id").notNull().unique(),
  razorpayOrderId: varchar("razorpay_order_id"),
  amount: integer("amount").notNull(),
  currency: varchar("currency").notNull().default("INR"),
  status: varchar("status").notNull(),
  method: varchar("method"),
  failureCode: varchar("failure_code"),
  failureDescription: text("failure_description"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [index("idx_payments_tenant_created").on(table.tenantId, table.createdAt)]);

export const paymentMethods = pgTable("payment_methods", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull(),
  razorpayTokenId: varchar("razorpay_token_id"),
  type: varchar("type").notNull(),
  cardNetwork: varchar("card_network"),
  lastFour: varchar("last_four"),
  upiVpaMasked: varchar("upi_vpa_masked"),
  isDefault: boolean("is_default").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [index("idx_payment_methods_tenant").on(table.tenantId)]);

export const billingWebhookEvents = pgTable("billing_webhook_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventId: varchar("event_id").notNull().unique(),
  eventType: varchar("event_type").notNull(),
  payloadHash: varchar("payload_hash").notNull(),
  processingStatus: varchar("processing_status").notNull().default("processed"),
  errorMessage: text("error_message"),
  processedAt: timestamp("processed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type BillingPlan = typeof billingPlans.$inferSelect;
export type BillingCustomer = typeof billingCustomers.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type PaymentMethod = typeof paymentMethods.$inferSelect;

/** Consumed generation attempts, not generated-post or payment counts. No content retained. */
export const billingGenerationOperations = pgTable("billing_generation_operations", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  operationId: varchar("operation_id", { length: 36 }).notNull(),
  userId: varchar("user_id").notNull(),
  kind: varchar("kind", { length: 32 }).notNull(),
  inputHash: varchar("input_hash", { length: 64 }).notNull(),
  planKey: varchar("plan_key").notNull(),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  status: varchar("status").$type<"started" | "succeeded" | "failed" | "failed_uncharged" | "cancelled">().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, table => [
  primaryKey({ columns: [table.tenantId, table.operationId] }),
  index("idx_billing_generation_usage").on(table.tenantId, table.createdAt),
  check("billing_generation_period_check", sql`${table.periodEnd} > ${table.periodStart}`),
  check("billing_generation_status_check", sql`${table.status} in ('started', 'succeeded', 'failed', 'cancelled')`),
  check("billing_generation_completion_check", sql`(${table.status} = 'started') = (${table.completedAt} is null)`),
]);

/**
 * Platform-wide integration availability (a global kill switch per posting
 * platform) — separate from `userProfiles.enabledPlatforms`, which is a
 * subscriber's own preference among whatever IS globally available.
 */
export const platformIntegrations = pgTable("platform_integrations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: varchar("key").notNull().unique(),
  label: varchar("label").notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  notes: text("notes"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type PlatformIntegration = typeof platformIntegrations.$inferSelect;

export const engineRunLogs = pgTable("engine_run_logs", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  industry: varchar("industry").notNull(),
  userId: varchar("user_id"),
  status: varchar("status").notNull(),
  articlesProcessed: integer("articles_processed").default(0),
  articlesMatched: integer("articles_matched").default(0),
  errorMessage: text("error_message"),
  durationMs: integer("duration_ms"),
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("idx_engine_runs_industry").on(table.industry),
  index("idx_engine_runs_user").on(table.userId),
  index("idx_engine_runs_tenant").on(table.tenantId),
]);

export const insertIndustrySourceSchema = createInsertSchema(industrySources).omit({
  id: true,
  createdAt: true,
});

export const insertUserSourceSchema = createInsertSchema(userSources).omit({
  id: true,
  tenantId: true,
  userId: true,
  createdAt: true,
  lastFetchedAt: true,
  lastFetchStatus: true,
  lastFetchError: true,
});

export const insertEngineRunLogSchema = createInsertSchema(engineRunLogs).omit({
  id: true,
  startedAt: true,
});

export const insertUserProfileSchema = createInsertSchema(userProfiles, {
  publicationCandidates: publicationCandidatesSchema.optional(),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertInboxItemSchema = createInsertSchema(inboxItems).omit({
  id: true,
  createdAt: true,
  canonicalUrl: true,
  version: true,
  discoveredAt: true,
  snoozedUntil: true,
});

export const insertDraftSchema = createInsertSchema(drafts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertUserProfile = z.infer<typeof insertUserProfileSchema>;
export type UserProfile = typeof userProfiles.$inferSelect;

export type InsertInboxItem = z.infer<typeof insertInboxItemSchema>;
export type InboxItem = Omit<typeof inboxItems.$inferSelect, "snoozedUntil"> & {
  /** Optional in the type: refresh receipts persisted before migration 0059 have no snooze field. */
  snoozedUntil?: Date | null;
};
/** GET /api/inbox row: the item plus this user's explicit-open time (null = unread). */
export type InboxListItem = InboxItem & { readAt: Date | null };
/** POST /api/inbox/visit: null previous marker means first visit, so nothing is New. */
export interface DiscoverVisitMarker { previousVisitAt: Date | null; currentVisitAt: Date }

export type InsertDraft = z.infer<typeof insertDraftSchema>;
export type Draft = typeof drafts.$inferSelect;

/** Public profile URLs only; OAuth credentials remain in socialAccounts. */
export const profileSocialLinks = pgTable("profile_social_links", {
  tenantId: varchar("tenant_id").notNull(),
  userId: varchar("user_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  platform: varchar("platform").notNull(),
  label: varchar("label").notNull(),
  url: text("url").notNull(),
  isPrimary: boolean("is_primary").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  unique("uniq_profile_social_links_tenant_user_platform").on(table.tenantId, table.userId, table.platform),
  index("idx_profile_social_links_tenant_user").on(table.tenantId, table.userId),
]);

export type ProfileSocialLink = typeof profileSocialLinks.$inferSelect;
export type InsertProfileSocialLink = typeof profileSocialLinks.$inferInsert;

/** Durable tenant-owned upload metadata. Files are stored by an adapter, never by a client-supplied path. */
export const mediaAssets = pgTable("media_assets", {
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  fileName: varchar("file_name").notNull(),
  contentType: varchar("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  storageKey: text("storage_key").notNull(),
  storageBackend: varchar("storage_backend").$type<"local" | "s3" | "r2">().notNull().default("local"),
  storageLocation: jsonb("storage_location").$type<{ bucket: string; region: string; endpoint?: string }>(),
  deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("idx_media_assets_tenant_user").on(table.tenantId, table.userId),
]);

export type MediaAsset = typeof mediaAssets.$inferSelect;

export const publishingRules = pgTable("publishing_rules", {
  tenantId: varchar("tenant_id").notNull(),
  userId: varchar("user_id").notNull(),
  platform: varchar("platform").notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  minCharacters: integer("min_characters"),
  maxCharacters: integer("max_characters"),
  autoOptimizeTone: boolean("auto_optimize_tone").default(true).notNull(),
  preferScheduling: boolean("prefer_scheduling").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  unique("uniq_publishing_rules_tenant_user_platform").on(table.tenantId, table.userId, table.platform),
  index("idx_publishing_rules_tenant_user").on(table.tenantId, table.userId),
]);

export type PublishingRule = typeof publishingRules.$inferSelect;

export type InsertIndustrySource = z.infer<typeof insertIndustrySourceSchema>;
export type IndustrySource = typeof industrySources.$inferSelect;
export type InsertUserSource = z.infer<typeof insertUserSourceSchema>;
export type UserSource = typeof userSources.$inferSelect;

export type InsertEngineRunLog = z.infer<typeof insertEngineRunLogSchema>;
export type EngineRunLog = typeof engineRunLogs.$inferSelect;

/** Background job execution history. Tenant-scoped and protected by RLS. */
export const jobExecutionLogs = pgTable("job_execution_logs", {
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  jobId: varchar("job_id").notNull(),
  jobType: varchar("job_type").notNull(),
  userId: varchar("user_id"),
  status: varchar("status").notNull(),
  priority: varchar("priority").default("normal").notNull(),
  triggeredBy: varchar("triggered_by").notNull(),
  progressData: jsonb("progress_data").$type<Record<string, unknown>>().default({}),
  errorMessage: text("error_message"),
  attemptsMade: integer("attempts_made").default(0),
  maxAttempts: integer("max_attempts").default(3),
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
  durationMs: integer("duration_ms"),
}, (table) => [
  index("job_execution_logs_tenant_id_idx").on(table.tenantId),
  index("job_execution_logs_job_id_idx").on(table.jobId),
  index("job_execution_logs_user_id_idx").on(table.userId),
  index("job_execution_logs_status_idx").on(table.status),
  index("job_execution_logs_created_at_idx").on(table.startedAt),
]);

export const scheduledRefreshes = pgTable("scheduled_refreshes", {
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  jobExecutionLogId: varchar("job_execution_log_id").notNull(),
  scheduleRunId: varchar("schedule_run_id").notNull(),
  scheduleType: varchar("schedule_type").notNull(),
  priority: varchar("priority").default("low").notNull(),
  status: varchar("status").default("queued").notNull(),
  articlesProcessed: integer("articles_processed").default(0),
  articlesCreated: integer("articles_created").default(0),
  queuedAt: timestamp("queued_at").defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("scheduled_refreshes_tenant_id_idx").on(table.tenantId),
  index("scheduled_refreshes_schedule_run_id_idx").on(table.scheduleRunId),
  index("scheduled_refreshes_status_idx").on(table.status),
  index("scheduled_refreshes_schedule_type_idx").on(table.scheduleType),
]);

export const queueMetrics = pgTable("queue_metrics", {
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  metricTime: timestamp("metric_time").defaultNow(),
  pendingJobs: integer("pending_jobs").default(0),
  activeJobs: integer("active_jobs").default(0),
  completedJobs1h: integer("completed_jobs_1h").default(0),
  failedJobs1h: integer("failed_jobs_1h").default(0),
  averageProcessingTimeMs: integer("average_processing_time_ms").default(0),
  oldestPendingJobAgeSeconds: integer("oldest_pending_job_age_seconds"),
}, (table) => [
  index("queue_metrics_tenant_id_idx").on(table.tenantId),
  index("queue_metrics_metric_time_idx").on(table.metricTime),
]);

export const publishMetrics = pgTable("publish_metrics", {
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  metricTime: timestamp("metric_time").defaultNow(),
  scheduledCount: integer("scheduled_count").default(0),
  publishingCount: integer("publishing_count").default(0),
  publishedToday: integer("published_today").default(0),
  failedCount: integer("failed_count").default(0),
  averagePublishTimeMs: integer("average_publish_time_ms"),
  platformsEnabled: jsonb("platforms_enabled").$type<string[]>().default([]),
}, (table) => [
  index("idx_publish_metrics_tenant").on(table.tenantId),
  index("idx_publish_metrics_time").on(table.metricTime),
]);

// Social media accounts for analytics integration
export const socialOAuthStates = pgTable("social_oauth_states", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stateDigest: varchar("state_digest", { length: 64 }).primaryKey(),
  provider: varchar("provider").notNull(),
  sessionBinding: varchar("session_binding", { length: 64 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => [index("idx_social_oauth_expiry").on(table.tenantId, table.userId, table.expiresAt)]);

export const socialAccounts = pgTable("social_accounts", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  provider: varchar("provider").notNull(), // 'linkedin' | 'twitter'
  providerAccountId: varchar("provider_account_id").notNull(),
  accountName: varchar("account_name"),
  accountHandle: varchar("account_handle"),
  profileImageUrl: varchar("profile_image_url"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  credentialVersion: integer("credential_version").notNull().default(0),
  tokenExpiresAt: timestamp("token_expires_at"),
  scopes: jsonb("scopes").$type<string[]>().default([]),
  isActive: boolean("is_active").default(true).notNull(),
  lastSyncAt: timestamp("last_sync_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_social_accounts_user").on(table.userId),
  index("idx_social_accounts_tenant").on(table.tenantId),
  index("idx_social_accounts_provider").on(table.provider),
]);

// Analytics metrics interface
export type SocialMetrics = Omit<AnalyticsMetrics, "profileViews"> & { profileViews?: number | null };

// Social analytics snapshots
export const socialAnalytics = pgTable("social_analytics", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  socialAccountId: varchar("social_account_id").notNull(),
  provider: varchar("provider").notNull(), // 'linkedin' | 'twitter'
  snapshotDate: timestamp("snapshot_date").notNull(),
  metrics: jsonb("metrics").$type<SocialMetrics>().notNull(),
  /** NULL means legacy/unverified, never an observed zero. Server-owned field evidence. */
  metricAvailability: jsonb("metric_availability").$type<AnalyticsAvailability>(),
  topPosts: jsonb("top_posts").$type<Array<{
    postId: string;
    content: string;
    impressions: number;
    engagements: number;
    likes: number;
    comments: number;
    shares: number;
    postedAt: string;
  }>>().default([]),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_social_analytics_user").on(table.userId),
  index("idx_social_analytics_tenant_provider").on(table.tenantId, table.provider, table.snapshotDate),
  index("idx_social_analytics_account").on(table.socialAccountId),
  index("idx_social_analytics_date").on(table.snapshotDate),
  check("social_analytics_availability_object", sql`${table.metricAvailability} is null or (jsonb_typeof(${table.metricAvailability}) = 'object' and octet_length(${table.metricAvailability}::text) <= 32768)`),
]);

export const insertSocialAccountSchema = createInsertSchema(socialAccounts).omit({
  id: true,
  credentialVersion: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSocialAnalyticsSchema = createInsertSchema(socialAnalytics).omit({
  id: true,
  createdAt: true,
});

export type InsertSocialAccount = z.infer<typeof insertSocialAccountSchema>;
export type SocialAccount = typeof socialAccounts.$inferSelect;

export type InsertSocialAnalytics = z.infer<typeof insertSocialAnalyticsSchema>;
export type SocialAnalyticsSnapshot = typeof socialAnalytics.$inferSelect;

// Article publishing scheduler
export const draftSchedules = pgTable("draft_schedules", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: varchar("draft_id").notNull(),
  scheduledPublishAt: timestamp("scheduled_publish_at").notNull(),
  publishedAt: timestamp("published_at"),
  status: varchar("status").default("scheduled").notNull(), // 'scheduled', 'queued', 'publishing', 'published', 'cancelled', 'failed'
  retryCount: integer("retry_count").default(0),
  maxRetries: integer("max_retries").default(3),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  unique("uniq_draft_schedules_draft_id").on(table.draftId),
  index("idx_draft_schedules_tenant").on(table.tenantId),
  index("idx_draft_schedules_status").on(table.status),
  index("idx_draft_schedules_publish_at").on(table.scheduledPublishAt),
]);

export const draftScheduleTargets = pgTable("draft_schedule_targets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull(),
  draftScheduleId: varchar("draft_schedule_id").notNull(),
  platform: varchar("platform").notNull(),
  status: varchar("status").default("scheduled").notNull(),
  executionMode: varchar("execution_mode"), // NULL = legacy, must be explicitly readmitted
  intent: varchar("intent").notNull().default("schedule"),
  claimToken: varchar("claim_token"),
  revision: integer("revision").notNull().default(0),
  receiptKind: varchar("receipt_kind"),
  providerPostId: varchar("provider_post_id"),
  publishedAt: timestamp("published_at"),
  retryCount: integer("retry_count").default(0),
  maxRetries: integer("max_retries").default(3),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  unique("uniq_schedule_targets_schedule_platform").on(table.draftScheduleId, table.platform),
  index("idx_schedule_targets_tenant").on(table.tenantId),
  index("idx_schedule_targets_schedule").on(table.draftScheduleId),
  index("idx_schedule_targets_status").on(table.status),
]);

export const publishJobLogs = pgTable("publish_job_logs", {
  /** Owning tenant. Every query must be scoped by this. */
  tenantId: varchar("tenant_id").notNull(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: varchar("draft_id").notNull(),
  draftScheduleId: varchar("draft_schedule_id"),
  targetId: varchar("target_id"), // Deliberately not an FK: attempt history survives replacement.
  claimToken: varchar("claim_token"),
  executionMode: varchar("execution_mode"),
  receiptKind: varchar("receipt_kind"),
  actorUserId: varchar("actor_user_id"),
  evidence: jsonb("evidence").$type<{ decision: string; note: string; receipt?: string; workerStopped: boolean; previousStatus: string; previousRevision: number }>(),
  platform: varchar("platform").notNull(),
  status: varchar("status").notNull(), // 'pending', 'success', 'failed', 'retrying'
  publishedPostId: varchar("published_post_id"),
  errorMessage: text("error_message"),
  attempt: integer("attempt").default(1),
  maxAttempts: integer("max_attempts").default(3),
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("idx_publish_logs_tenant").on(table.tenantId),
  index("idx_publish_logs_draft").on(table.draftId),
  index("idx_publish_logs_status").on(table.status),
  index("idx_publish_logs_platform").on(table.platform),
]);

export const insertDraftScheduleSchema = createInsertSchema(draftSchedules).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  retryCount: true,
});

export const insertPublishJobLogSchema = createInsertSchema(publishJobLogs).omit({
  id: true,
  startedAt: true,
});

export type InsertDraftSchedule = z.infer<typeof insertDraftScheduleSchema>;
export type DraftSchedule = typeof draftSchedules.$inferSelect;
export const insertDraftScheduleTargetSchema = createInsertSchema(draftScheduleTargets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  retryCount: true,
});
export type InsertDraftScheduleTarget = z.infer<typeof insertDraftScheduleTargetSchema>;
export type DraftScheduleTarget = typeof draftScheduleTargets.$inferSelect;

export type InsertPublishJobLog = z.infer<typeof insertPublishJobLogSchema>;
export type PublishJobLog = typeof publishJobLogs.$inferSelect;

// ============================================================================
// User Interest & Relevance Scoring Types
// ============================================================================

/** User interest with importance weighting */
export interface UserInterest {
  keyword: string;
  weight: number;    // 0.0-1.0: importance/relevance of this keyword
  category?: string; // e.g., "AI", "Infrastructure", "Business"
}

/** Article matching result with relevance calculation */
export interface ArticleMatch {
  relevanceScore: number;  // 0.0-1.0: overall relevance to user interests
  matchedKeywords: string[];
  reasoning: string;       // "Matches AI (0.9) and cloud (0.7) = score 0.85"
}

// ── Phase 3A — keyword news search: saved searches (begin) ──
/** Followed news searches (migration 0060). Unique per member on lower(query) via the
 * saved_searches_user_query_key expression index, which lives in the migration only. */
export const savedSearches = pgTable("saved_searches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  query: text("query").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
}, table => [
  check("saved_searches_name_length", sql`char_length(btrim(${table.name})) between 1 and 60`),
  check("saved_searches_query_length", sql`char_length(btrim(${table.query})) between 1 and 300`),
]);
export type SavedSearch = typeof savedSearches.$inferSelect;
// ── Phase 3A (end) ──

// ── Topic-first writing: related stories kept for 24 hours (begin) ──
import type { TopicAngle, TopicStory } from "./topic-stories";
export const topicBriefs = pgTable("topic_briefs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  topic: text("topic").notNull(),
  searchedFor: text("searched_for").notNull().default(""),
  stories: jsonb("stories").$type<TopicStory[]>().notNull().default([]),
  angles: jsonb("angles").$type<TopicAngle[] | null>(),
  /** Story ids the person wrote from, newest write wins. */
  picked: jsonb("picked").$type<string[]>().notNull().default([]),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '24 hours'`),
}, table => [
  check("topic_briefs_topic_length", sql`char_length(btrim(${table.topic})) between 1 and 200`),
]);
export type TopicBrief = typeof topicBriefs.$inferSelect;
// ── Topic-first writing (end) ──

// ── Phase 3 — topic discovery: strategy, ideas, check-ins (begin) ──
import { date as pgDate } from "drizzle-orm/pg-core";
import type { CheckinAnswers, ContentStrategy, IdeaState, TopicIdea } from "./topic-ideas";

/** One content strategy per tenant member; `revision` guards concurrent saves (migration 0061). */
export const contentStrategies = pgTable("content_strategies", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  strategy: jsonb("strategy").$type<ContentStrategy>().notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId] })]);

/** Weekly experience check-in; week_start is the Monday in the profile time zone (migration 0061). */
export const experienceCheckins = pgTable("experience_checkins", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  weekStart: pgDate("week_start", { mode: "string" }).notNull(),
  answers: jsonb("answers").$type<CheckinAnswers>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId, table.weekStart] })]);

/** Saved / dismissed / drafted topic ideas by stable idea id; saved ideas keep a snapshot (migration 0061). */
export const topicIdeaStates = pgTable("topic_idea_states", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ideaId: varchar("idea_id", { length: 16 }).notNull(),
  state: varchar("state", { length: 16 }).$type<IdeaState>().notNull(),
  idea: jsonb("idea").$type<TopicIdea>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.userId, table.ideaId] }),
  index("idx_topic_idea_states_recent").on(table.tenantId, table.userId, table.updatedAt.desc()),
]);
// ── Phase 3 (end) ──

// ── Phase 4 — triage feedback: dismiss reasons, calibration (begin) ──
export const INBOX_FEEDBACK_KINDS = ["dismiss", "calibration_up", "calibration_down"] as const;
export type InboxFeedbackKind = typeof INBOX_FEEDBACK_KINDS[number];
export const DISMISS_REASONS = ["not_my_topic", "wrong_audience", "untrusted_source", "old_news", "already_covered"] as const;
export type DismissReason = typeof DISMISS_REASONS[number];
/** Learned preferences stay small: keyword deltas multiply weights by (1 + delta). */
export const FEED_PREFERENCE_LIMITS = { mutedSources: 100, keywordAdjustments: 100, minDelta: -0.6, maxDelta: 0.4, keyword: 100, source: 200 } as const;

/** One "Not relevant" reason or calibration vote by one tenant member (migration 0062). */
export const inboxFeedback = pgTable("inbox_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  inboxItemId: varchar("inbox_item_id").references(() => inboxItems.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 20 }).$type<InboxFeedbackKind>().notNull(),
  reason: varchar("reason", { length: 40 }).$type<DismissReason>(),
  source: varchar("source", { length: 200 }),
  keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("idx_inbox_feedback_tenant_user_created").on(table.tenantId, table.userId, table.createdAt.desc()),
  index("idx_inbox_feedback_item").on(table.inboxItemId).where(sql`${table.inboxItemId} is not null`),
  check("inbox_feedback_kind", sql`${table.kind} in ('dismiss', 'calibration_up', 'calibration_down')`),
  check("inbox_feedback_reason", sql`${table.reason} is null or ${table.reason} in ('not_my_topic', 'wrong_audience', 'untrusted_source', 'old_news', 'already_covered')`),
  check("inbox_feedback_keywords", sql`jsonb_typeof(${table.keywords}) = 'array' and jsonb_array_length(${table.keywords}) <= 20`),
]);

/** What the feed has learned for one tenant member: muted sources and keyword weight deltas (migration 0062). */
export const feedPreferences = pgTable("feed_preferences", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mutedSources: jsonb("muted_sources").$type<string[]>().notNull().default([]),
  keywordAdjustments: jsonb("keyword_adjustments").$type<Record<string, number>>().notNull().default({}),
  revision: integer("revision").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.userId] }),
  check("feed_preferences_muted_sources", sql`jsonb_typeof(${table.mutedSources}) = 'array' and jsonb_array_length(${table.mutedSources}) <= 100`),
  check("feed_preferences_keyword_adjustments", sql`jsonb_typeof(${table.keywordAdjustments}) = 'object' and octet_length(${table.keywordAdjustments}::text) <= 32768`),
]);

export type InboxFeedback = typeof inboxFeedback.$inferSelect;
export interface FeedPreferencesView { mutedSources: string[]; keywordAdjustments: Record<string, number>; revision: number; updatedAt: string | null }
/**
 * Compare-and-set undo: each changed key with its value before and after the change (keyword delta, null = none;
 * muted or not per source). PATCH { restore } reverts a key only while it still holds `after`; newer values are kept.
 */
export interface FeedPreferenceRestore {
  keywords: Record<string, { before: number | null; after: number | null }>;
  sources: Record<string, { before: boolean; after: boolean }>;
}
/** Keys an undo left alone because they changed again elsewhere. */
export interface FeedPreferenceSkipped { keywords: string[]; sources: string[] }
export interface FeedbackLearned { moreAbout: string[]; lessAbout: string[]; muted: string[] }
export interface FeedbackResult { feedbackIds: string[]; learned: FeedbackLearned; undo: FeedPreferenceRestore; preferences: FeedPreferencesView }
/** PATCH /api/feed-preferences response. */
export interface FeedPreferencesChange { preferences: FeedPreferencesView; skipped: FeedPreferenceSkipped }
/** DELETE /api/feed-preferences response: the exact state the reset cleared (read under the row lock) and its undo. */
export interface FeedPreferencesReset { preferences: FeedPreferencesView; previous: { mutedSources: string[]; keywordAdjustments: Record<string, number> }; undo: FeedPreferenceRestore }
// ── Phase 4 (end) ──

// ── Phase 5 — moments, digests, watchlist alerts (begin) ──
// Aliased so it cannot collide with another block's imports.
import { date as phase5Date } from "drizzle-orm/pg-core";

/** Global, admin-curated reference data (migration 0063). Readable by all; written only by audited admin routes. */
export const industryMoments = pgTable("industry_moments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  startsOn: phase5Date("starts_on", { mode: "string" }).notNull(),
  endsOn: phase5Date("ends_on", { mode: "string" }),
  region: varchar("region", { length: 16 }).notNull().default("global"),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  leadDays: integer("lead_days").notNull().default(14),
  url: text("url"),
  description: text("description"),
  archived: boolean("archived").notNull().default(false),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("idx_industry_moments_window").on(table.startsOn, table.endsOn).where(sql`not ${table.archived}`),
  check("industry_moments_dates_check", sql`${table.endsOn} is null or ${table.endsOn} >= ${table.startsOn}`),
]);
export type IndustryMoment = typeof industryMoments.$inferSelect;

export type WatchTermKind = "company" | "person" | "topic";
export interface WatchTerm { kind: WatchTermKind; term: string }

/** Which profile companies, people and topics one tenant member watches. FORCE RLS. */
export const userWatchlists = pgTable("user_watchlists", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  terms: jsonb("terms").$type<WatchTerm[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId] })]);

/** One row per admitted story and watched term. email_slot/emailed_at make the alert email idempotent. FORCE RLS. */
export const watchAlerts = pgTable("watch_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  inboxItemId: varchar("inbox_item_id").notNull().references(() => inboxItems.id, { onDelete: "cascade" }),
  term: text("term").notNull(),
  kind: varchar("kind", { length: 16 }).$type<WatchTermKind>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  seenAt: timestamp("seen_at", { withTimezone: true }),
  emailSlot: varchar("email_slot", { length: 16 }),
  emailedAt: timestamp("emailed_at", { withTimezone: true }),
}, table => [
  unique("uniq_watch_alerts_item_term").on(table.tenantId, table.userId, table.inboxItemId, table.term),
  index("idx_watch_alerts_user_created").on(table.tenantId, table.userId, table.createdAt),
]);
export type WatchAlert = typeof watchAlerts.$inferSelect;
// ── Phase 5 (end) ──

// ── Phase 6 — external inputs: inbound email, capture tokens (begin) ──
/** One private newsletter forwarding address per member (migration 0064). Only a SHA-256 of the token is matched. */
export const inboundAddresses = pgTable("inbound_addresses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  tokenHint: varchar("token_hint", { length: 8 }).notNull(),
  /** AES-GCM envelope (webhookSecrets) so the owner can see the address again; null when encryption is unavailable. */
  tokenEncrypted: text("token_encrypted"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  rotatedAt: timestamp("rotated_at", { withTimezone: true }),
  disabled: boolean("disabled").notNull().default(false),
}, table => [unique("inbound_addresses_tenant_user_key").on(table.tenantId, table.userId)]);

export const INBOUND_MESSAGE_STATUSES = ["processing", "processed", "confirmation"] as const;
export type InboundMessageStatus = typeof INBOUND_MESSAGE_STATUSES[number];

/** Forwarded newsletters received for a member; deduplicated by Message-ID. */
export const inboundMessages = pgTable("inbound_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messageId: varchar("message_id", { length: 500 }).notNull(),
  fromAddress: varchar("from_address", { length: 320 }),
  fromName: varchar("from_name", { length: 200 }),
  subject: varchar("subject", { length: 500 }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  linksFound: integer("links_found").notNull().default(0),
  itemsCreated: integer("items_created").notNull().default(0),
  status: varchar("status", { length: 20 }).$type<InboundMessageStatus>().notNull().default("processing"),
}, table => [
  unique("inbound_messages_tenant_user_message_key").on(table.tenantId, table.userId, table.messageId),
  index("idx_inbound_messages_tenant_user_received").on(table.tenantId, table.userId, table.receivedAt.desc()),
]);

/** Personal bearer tokens for the browser extension and bookmarklet; only a SHA-256 is stored. */
export const captureTokens = pgTable("capture_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  tokenHint: varchar("token_hint", { length: 8 }).notNull(),
  label: varchar("label", { length: 60 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, table => [index("idx_capture_tokens_tenant_user_created").on(table.tenantId, table.userId, table.createdAt.desc())]);

export type InboundAddress = typeof inboundAddresses.$inferSelect;
export type InboundMessage = typeof inboundMessages.$inferSelect;
export type CaptureToken = typeof captureTokens.$inferSelect;
// ── Phase 6 (end) ──
