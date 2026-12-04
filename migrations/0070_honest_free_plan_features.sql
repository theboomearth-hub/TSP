-- Redesign (Dec 2026): the Free plan card listed "10 curated articles per day" and "3 AI post
-- generations" (from 0014_billing.sql), but entitlements give Free no article cap and no draft cap
-- unless FREE_DAILY_GENERATIONS is set, and no posting or scheduling. Describe what Free includes
-- today without promising "unlimited" (a cap can return through that setting).
-- Idempotent: re-running sets the same values. Existing subscriptions keep their plan rows.
UPDATE billing_plans
   SET description = 'Find stories and write drafts. No card needed.',
       features = '["Your daily feed of industry stories", "AI drafts in your tone, with the source named", "Ideas and your 30-day plan", "Copy drafts to post yourself"]'::jsonb,
       updated_at = now()
 WHERE key = 'free' AND amount = 0;
