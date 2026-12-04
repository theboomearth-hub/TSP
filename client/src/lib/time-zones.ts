/**
 * Time zones for display and scheduling. User testing (1 Dec 2026): an India-based user saw every
 * time in UTC and had to type an IANA name into a text box. Profiles now adopt the browser's zone,
 * pickers list real zones, and times carry the zone's short name ("IST").
 */
import { modernTimeZone } from "@shared/profile-preferences";

const FALLBACK_ZONES = [
  "UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Asia/Shanghai", "Australia/Sydney",
  "Europe/London", "Europe/Berlin", "Europe/Paris", "Africa/Lagos", "America/New_York", "America/Chicago",
  "America/Denver", "America/Los_Angeles", "America/Sao_Paulo",
];

export function browserTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone ? modernTimeZone(zone) : null;
  } catch { return null; }
}

export function isValidTimeZone(zone: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: zone }).format(); return true; } catch { return false; }
}

/** Every zone the browser knows, with UTC and the current choice always present. */
export function allTimeZones(current?: string | null): string[] {
  let zones: string[] = FALLBACK_ZONES;
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
    if (supported?.length) zones = supported;
  } catch { /* older browsers: the short list */ }
  // Chromium lists legacy names ("Asia/Calcutta"): people search for today's ("Kolkata").
  return [...new Set([...(current && isValidTimeZone(current) ? [current] : []), "UTC", ...zones.map(modernTimeZone)])];
}

/** The zone's short name at `at` in the reader's locale ("IST", "GMT+5:30", "PST"). */
export function zoneAbbreviation(zone: string, at: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: "short" }).formatToParts(at)
      .find(part => part.type === "timeZoneName")?.value ?? zone;
  } catch { return zone; }
}

/** "IST (Asia/Kolkata)", or just "UTC". */
export function zoneLabel(zone: string, at: Date = new Date()): string {
  const short = zoneAbbreviation(zone, at);
  return short === zone ? zone : `${short} (${zone})`;
}

/**
 * The zone to show and schedule in: the person's choice, or the browser's while the profile still
 * holds the untouched "UTC" default (migration 0067 records whether it was chosen).
 */
export function displayTimeZone(profile: { timezone?: string | null; timezoneChosen?: boolean | null } | null | undefined, browser = browserTimeZone()): string | null {
  const stored = profile?.timezone?.trim() || null;
  if (stored && (profile?.timezoneChosen || stored !== "UTC")) return stored;
  return browser && isValidTimeZone(browser) ? browser : stored;
}
