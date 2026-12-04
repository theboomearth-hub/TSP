/**
 * Browser-tab titles for the signed-in app (user testing: every inner page kept the landing page's
 * "AI LinkedIn Posts From Your Industry News | TheSocialPundit").
 */
const FOLDERS: Record<string, string> = {
  inbox: "Discover", shortlist: "Shortlist", snoozed: "Snoozed", dismissed: "Not relevant", ideas: "Ideas",
  drafts: "Drafts", scheduled: "Scheduled", posted: "Posted", outbox: "Outbox",
};
const PATHS: Array<[RegExp, string]> = [
  [/^\/dashboard\/calendar/, "Calendar"], [/^\/dashboard\/settings/, "Settings"], [/^\/dashboard\/content/, "Content"],
  [/^\/dashboard\/create/, "Create a post"], [/^\/dashboard\/discover/, "Discover"], [/^\/admin/, "Admin"],
];

export function signedInTitle(path: string, search: string): string {
  const params = new URLSearchParams(search);
  let page = PATHS.find(([pattern]) => pattern.test(path))?.[1];
  if (!page && path === "/dashboard") page = params.get("news") ? `News: ${params.get("news")!.slice(0, 60)}` : FOLDERS[params.get("folder") ?? "inbox"] ?? "Discover";
  return `${page ?? "Workspace"} – TheSocialPundit`;
}
