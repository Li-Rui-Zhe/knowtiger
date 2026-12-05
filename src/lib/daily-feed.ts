import { parse } from "node-html-parser";
import { archiveDateStamp, type FeedStory } from "../data/feed-story";
import { cachedReading, readingStore } from "./reading-store";
import { localDay, recentDailyIssue } from "./reading-order";

const dailyHost = "https://news-at.zhihu.com/api/4/news";
export function recentDate(value: string, now = Date.now()) {
  return recentDailyIssue(value, localDay(now));
}

function photoUrl(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /^(pic[a-z0-9]*|pica)\.zhimg\.com$/.test(url.hostname) && !url.username && !url.password && !url.port ? url.href : "";
  } catch { return ""; }
}

type DailyStory = { id?: number; title?: string; body?: string; image?: string };

export function readDailyStory(raw: DailyStory, date: string): FeedStory | null {
  if (typeof raw.id !== "number" || !Number.isSafeInteger(raw.id) || raw.id <= 0 ||
      typeof raw.title !== "string" || !raw.title.trim() || typeof raw.body !== "string" || !raw.body || !photoUrl(raw.image)) return null;
  const html = parse(raw.body);
  const answers = html.querySelectorAll(".question .answer");
  if (answers.length !== 1) return null;
  const answer = answers[0];
  const author = answer.querySelector(".meta .author")?.text.trim().replace(/[，,]$/, "");
  const answerPath = answer.querySelector("a.originUrl")?.getAttribute("href")?.match(/^https:\/\/www\.zhihu\.com\/question\/(\d+\/answer\/\d+)\/?$/)?.[1];
  const paragraphs = answer.querySelectorAll(".content p")
    .map(el => el.text.replace(/\s+/g, " ").trim()).filter(Boolean);
  // Keep a brief verbatim excerpt from one identified answer.
  const first = paragraphs.find(line => line.length >= 18);
  if (!author || !answerPath || !first) return null;
  const excerpt = first.length > 96 ? first.slice(0, 95) + "…" : first;
  const image = photoUrl(raw.image);
  return { id: raw.id, question: raw.title, headline: raw.title, author, answerPath, image,
    avatar: photoUrl(answer.querySelector(".avatar")?.getAttribute("src")),
    topic: "日报选读", dailyDate: date, caption: excerpt, excerpt,
    opening: "", reveal: "", photoCredit: "知乎日报 · 原刊封面", photoUrl: image };
}

async function dailyJson(path: string) {
  const response = await fetch(dailyHost + "/" + path, {
    signal: AbortSignal.timeout(8000), next: { revalidate: 3600 }, redirect: "error",
  });
  if (!response.ok) throw new Error("日报暂时无法访问");
  return response.json();
}

export async function dailyPage(before?: string) {
  const listing = await dailyJson(before ? "before/" + before : "latest");
  const stamp = archiveDateStamp(listing?.date);
  const day = localDay();
  if (!Array.isArray(listing?.stories) || !Number.isFinite(stamp) || stamp > Date.parse(day) || (before && listing.date >= before)) {
    throw new Error("日报返回了无效的日期或列表");
  }
  if (!recentDailyIssue(listing.date, day)) return { items: [], next: null };
  const ids = [...new Set<number>(listing.stories.map((item: DailyStory | null) => item?.id)
    .filter((id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0))].slice(0, 8);
  const results = await Promise.allSettled(ids.map(async id => {
    const raw = await dailyJson(String(id));
    return raw.id === id ? readDailyStory(raw, listing.date) : null;
  }));
  if (ids.length && results.every(result => result.status === "rejected")) throw new Error("日报正文暂时无法访问");
  const items = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  return { items, next: listing.date as string };
}


// Both site builds use the same parsed issue. The first screen can use a warm issue
// immediately while the browser checks the latest publication in the background.
function issueKey(before?: string) {
  return "daily/issue/" + (before ?? "latest/" + localDay());
}

export function cachedDailyPage(before?: string) {
  return cachedReading(issueKey(before), before ? 86_400_000 : 3_600_000, () => dailyPage(before));
}

export function warmDailyStories() {
  const query = readingStore().prepare("SELECT value FROM cache WHERE key = ? AND value IS NOT NULL");
  function read(before?: string): Awaited<ReturnType<typeof dailyPage>> | undefined {
    const value = query.get(issueKey(before))?.value;
    if (typeof value === "string") return JSON.parse(value);
  }
  const latest = read();
  const previous = latest?.next && recentDate(latest.next) ? read(latest.next) : undefined;
  return [...(latest?.items ?? []), ...(previous?.items ?? [])];
}
