import type { InboxItem } from "@shared/schema";

export function articleDateLabel(item: Pick<InboxItem, "publishedAt" | "discoveredAt" | "createdAt" | "qualityMetadata">): string {
  const date = item.qualityMetadata?.date;
  // One readable format everywhere ("26 Nov 2026"); user testing found four (27 Nov, 26/11/2026, ISO…).
  const format = (time: number) => new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  if (date?.quality === "valid" && date.precision === "day" && date.day) {
    const day = Date.parse(`${date.day}T12:00:00Z`);
    return `Published ${Number.isFinite(day) ? new Date(day).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : date.day}`;
  }
  const valid = (value: Date | string | null | undefined) => {
    const time = value ? new Date(value).getTime() : Number.NaN;
    return Number.isFinite(time) && time <= Date.now() ? format(time) : null;
  };
  const published = date?.quality === "valid" && date.precision === "instant" ? valid(item.publishedAt) : null;
  if (published) return `Published ${published}`;
  const discovered = valid(item.discoveredAt);
  if (discovered) return `Discovered ${discovered} · Publication date unknown`;
  const added = valid(item.createdAt);
  return added ? `Added ${added} · Publication date unknown` : "Publication date unknown";
}