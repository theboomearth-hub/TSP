import { hostOf } from "./source-quality";

/**
 * Story identity across sites. The same paid press release is syndicated word for word to many
 * domains (user testing, 1 Dec 2026: five Top picks were one release on five Big News Network
 * sites), so a canonical URL is not enough to recognise a story the person has already seen.
 */

const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The headline without its site suffix ("… | Media4Growth", "… - Herald Globe"). A pipe suffix is
 * always a site name; a dash suffix is removed only when it names the source or its domain, so
 * "Apple raises prices - what it means" keeps its meaning.
 */
export function cleanHeadline(title: string, source?: string | null, url?: string | null): string {
  let text = title.replace(/\s+/g, " ").trim();
  const names = [source, hostOf(url), hostOf(url)?.split(".")[0]].filter((name): name is string => Boolean(name)).map(fold).filter(Boolean);
  for (let pass = 0; pass < 2; pass++) {
    const pipe = text.match(/^(.{20,}?)\s+[|｜]\s+([^|｜]{1,60})$/u);
    if (pipe) { text = pipe[1].trim(); continue; }
    const dash = text.match(/^(.{20,}?)\s+[-–—]\s+([^-–—]{1,60})$/u);
    if (dash && names.some(name => fold(dash[2]) === name || fold(dash[2]).replace(/ /g, "") === name.replace(/ /g, ""))) { text = dash[1].trim(); continue; }
    break;
  }
  return text;
}

/**
 * Same key = same story. Needs five or more words, so short generic headlines ("Market update")
 * never merge different stories. Word order is kept: swapping who did what changes the key.
 */
export function storyKey(title: string | null | undefined, source?: string | null, url?: string | null): string | null {
  if (!title) return null;
  const key = fold(cleanHeadline(title, source, url));
  return key.split(" ").length >= 5 ? key : null;
}

/** Keeps the first row of each story (callers pass rows best-first); rows without a key are kept. */
export function collapseStories<T>(rows: readonly T[], keyOf: (row: T) => string | null, alreadySeen: ReadonlySet<string> = new Set()): T[] {
  const seen = new Set(alreadySeen);
  return rows.filter(row => {
    const key = keyOf(row);
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
