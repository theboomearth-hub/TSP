/**
 * The "What do you do?" sentence a visitor typed on the public site, carried through sign-up
 * (LinkedIn round trip or email verification in another tab) so setup starts from it instead of
 * asking again. Kept in localStorage for at most 2 hours, read once, and only by setup.
 */
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "tsp:pending-focus";
const MAX_AGE_MS = 2 * 60 * 60_000;
export const PENDING_FOCUS_MIN = 10;
export const PENDING_FOCUS_MAX = 500;

function browserStore(): Store | undefined {
  try { return typeof window === "undefined" ? undefined : window.localStorage; } catch { return undefined; }
}

/** Normalised sentence, or null when it is too short to start setup from. */
export function cleanFocus(text: string): string | null {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, PENDING_FOCUS_MAX).trim();
  return clean.length >= PENDING_FOCUS_MIN ? clean : null;
}

export function rememberPendingFocus(text: string, store: Store | undefined = browserStore(), now = Date.now()): boolean {
  const focus = cleanFocus(text);
  if (!focus) return false;
  try { store?.setItem(KEY, JSON.stringify({ focus, at: now })); return Boolean(store); } catch { return false; }
}

/** Looks without using it up (for showing it in the setup box). */
export function peekPendingFocus(store: Store | undefined = browserStore(), now = Date.now()): string | null {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return null;
    const { focus, at } = JSON.parse(raw) as { focus?: unknown; at?: unknown };
    if (typeof focus !== "string" || typeof at !== "number" || now - at > MAX_AGE_MS || now < at) { store?.removeItem(KEY); return null; }
    return cleanFocus(focus);
  } catch {
    return null;
  }
}

/** Returns the sentence once and forgets it. */
export function takePendingFocus(store: Store | undefined = browserStore(), now = Date.now()): string | null {
  const focus = peekPendingFocus(store, now);
  try { store?.removeItem(KEY); } catch { /* storage blocked */ }
  return focus;
}

export function forgetPendingFocus(store: Store | undefined = browserStore()) {
  try { store?.removeItem(KEY); } catch { /* storage blocked */ }
}
