import { archiveDateStamp, demoContentUrl, isFeedStory, sourceUrl, workKey, type FeedStory } from "../data/feed-story";

export type FeedMode = "recommended" | "popular" | "series" | "quiz";

export function feedMode(value: unknown): FeedMode | undefined {
  return value === "recommended" || value === "popular" || value === "series" || value === "quiz" ? value : undefined;
}

export function quizEditionDay(value: unknown): string | undefined {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(archiveDateStamp(value.replaceAll("-", ""))) ? value : undefined;
}

export function quizShareDestination(story: FeedStory, page: URL, day?: string) {
  const link = new URL(page.pathname, page.origin);
  link.searchParams.set("mode", "quiz");
  if (day) link.searchParams.set("day", day);
  link.hash = "q" + workKey(story);
  return link.href;
}

/** Share the original answer when the address is specific to the reader's machine or LAN. */
export function shareDestination(story: FeedStory, page: URL) {
  const demoUrl = demoContentUrl(story);
  if (demoUrl) return new URL(demoUrl, page).href;
  const host = page.hostname.toLowerCase().replace(/\.$/, "");
  const local = host.startsWith("[")
    ? /^\[(?:::1\]|::\]|f[cd]|fe[89ab]|::ffff:)/.test(host)
    : !host.includes(".") || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".lan") ||
      /^(?:127|10|0)\.|^169\.254\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\./.test(host);
  if (local || story.dailyDate || story.hot || story.ranked || story.creator) return sourceUrl(story);
  const link = new URL(page.pathname, page.origin);
  link.hash = "p" + story.id;
  return link.href;
}

export function readFeedPage(value: unknown, cursor: string): { items: FeedStory[]; next: string | null } {
  if (!value || typeof value !== "object") throw new Error("日报响应缺失");
  const { items, next } = value as Record<string, unknown>;
  if (!Array.isArray(items) || !items.every(story => isFeedStory(story) && story.dailyDate) ||
      !(next === null || (typeof next === "string" && Number.isFinite(archiveDateStamp(next)) &&
      (cursor === "latest" || next < cursor)))) {
    throw new Error("日报数据或翻页日期无效");
  }
  return { items, next };
}
