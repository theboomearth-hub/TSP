-- User testing (1 Dec 2026): user_profiles.timezone defaults to 'UTC', and that default was used
-- as if the person had chosen it, so an India-based user saw every calendar, plan and strategy time
-- in UTC. This records whether the zone was actually chosen. A profile still on the untouched
-- default may adopt the browser's zone once; a chosen zone (including a deliberate UTC) never
-- changes without the person.
-- Additive and idempotent: the previous release ignores the column.
SET LOCAL row_security = off;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS timezone_chosen boolean NOT NULL DEFAULT false;

-- Anyone who already set a zone other than the default chose it.
UPDATE user_profiles SET timezone_chosen = true WHERE timezone IS DISTINCT FROM 'UTC' AND timezone_chosen = false;
