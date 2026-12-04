-- User testing (1 Dec 2026): calendars, plans and strategy showed UTC to an India-based user.
-- Registration already records the browser's time zone (email_preferences.digest_timezone); a
-- profile still on the untouched 'UTC' default takes that zone once. A zone someone chose
-- (timezone_chosen, migration 0067), including a deliberate UTC, is never changed.
-- Idempotent: after the first run no matching rows remain.
SET LOCAL row_security = off;
UPDATE user_profiles AS profile
   SET timezone = preference.digest_timezone
  FROM email_preferences AS preference
 WHERE preference.user_id = profile.user_id
   AND profile.timezone = 'UTC'
   AND profile.timezone_chosen = false
   AND preference.digest_timezone IS NOT NULL
   AND preference.digest_timezone <> 'UTC'
   AND preference.digest_timezone IN (SELECT name FROM pg_timezone_names);
