-- User testing (1 Dec 2026): the plan cards listed "Performance insights" (there is no analytics
-- page in the LinkedIn workspace) and "All supported platforms" (the product posts to LinkedIn),
-- and both plans had the same description. Listed USD plans now describe what exists today.
-- Idempotent: re-running sets the same values. Existing subscriptions keep their plan rows.
UPDATE billing_plans
   SET description = 'Month to month. Cancel any time.',
       features = '["Unlimited AI drafts", "Post and schedule to LinkedIn", "Discover, Ideas and your 30-day plan", "Newsletter forwarding and Save from any page"]'::jsonb,
       updated_at = now()
 WHERE currency = 'USD' AND amount > 0 AND interval = 'monthly';

UPDATE billing_plans
   SET description = 'Pay yearly and get two months free.',
       features = '["Unlimited AI drafts", "Post and schedule to LinkedIn", "Discover, Ideas and your 30-day plan", "Newsletter forwarding and Save from any page"]'::jsonb,
       updated_at = now()
 WHERE currency = 'USD' AND amount > 0 AND interval = 'annual';
