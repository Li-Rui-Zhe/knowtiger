import { creatorIdentity, type CreatorSource } from "./creator-content";
import editorialSources from "./pick-sources.json";

export const HOT_LIST_SIZE = 10;
export const HOT_TOPIC = "知乎热榜";

type HotSource = { rank: number; asOf: string; questionUrl: string } & (
  { votes: number; answerUrl: string } | { votes?: undefined; answerUrl?: undefined }
);

export type FeedStory = {
  id: number | string;
  answerPath?: string;
  question: string;
  author: string;
  avatar: string;
  topic: string;
  headline: string;
  caption: string;
  image: string;
  photoCredit: string;
  photoUrl: string;
  excerpt: string;
  opening: string;
  reveal: string;
  afterword?: string;
  sourceCreatedAt?: string;
  creator?: CreatorSource;
  dailyPopularity?: number;
  dailyDate?: string;
  hot?: HotSource;
  ranked?: { votes: number; asOf: string; url: string; query: string; quizCandidate?: true };
};

export const sourceUrl = (story: FeedStory) => story.creator?.url ?? story.ranked?.url ?? story.hot?.answerUrl ?? story.hot?.questionUrl ?? `https://www.zhihu.com/question/${story.answerPath}`;

export function demoContentUrl(story: FeedStory) {
  const key = story.answerPath?.split("/")[2] ?? String(story.id).slice(1);
  if (!/^(?:997|998)000000000000\d{3}$/.test(key)) return undefined;
  return "/demo-content.html#p" + story.id;
}

export function zhihuQuestionId(value: unknown) {
  if (typeof value !== "string" || !httpsUrl(value)) return null;
  const url = new URL(value);
  if (url.origin !== "https://www.zhihu.com" || url.hash) return null;
  return /^\/question\/([1-9]\d{0,29})\/?$/.exec(url.pathname)?.[1] ?? null;
}

/** Preserve 64-bit IDs as strings and distinguish an article from a question's answer. */
export function rankedIdentity(value: string) {
  if (!httpsUrl(value)) return null;
  const url = new URL(value);
  if (url.origin === "https://www.zhihu.com") {
    const match = /^\/question\/(\d+\/answer\/(\d+))\/?$/.exec(url.pathname);
    if (match) return { kind: "Answer" as const, id: "a" + match[2], answerPath: match[1] };
  }
  if (url.origin === "https://zhuanlan.zhihu.com") {
    const match = /^\/p\/(\d+)\/?$/.exec(url.pathname);
    if (match) return { kind: "Article" as const, id: "z" + match[1] };
  }
  return null;
}

export function archiveDateStamp(value: unknown): number {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return NaN;
  const iso = value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6);
  const stamp = Date.parse(iso);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().startsWith(iso) ? stamp : NaN;
}

function httpsUrl(value: unknown) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

function storyImage(value: unknown) {
  return typeof value === "string" && (value === "/encounter/earthrise.jpg" || /^\/picks\/(?:authors\/)?[\w-]+\.webp$/.test(value) || httpsUrl(value));
}

function matchesZhihuUrl(value: unknown, path: string) {
  if (typeof value !== "string" || !httpsUrl(value)) return false;
  const url = new URL(value);
  return url.origin === "https://www.zhihu.com" && url.pathname.replace(/\/$/, "") === "/question/" + path;
}

export function isFeedStory(value: unknown): value is FeedStory {
  if (!value || typeof value !== "object") return false;
  const story = value as Record<string, unknown>;
  const nonempty = ["headline", "question", "topic"];
  let validId = typeof story.id === "number" && Number.isSafeInteger(story.id) && story.id > 0;
  let validPath = typeof story.answerPath === "string" && /^\d+\/answer\/\d+$/.test(story.answerPath);
  let questionOnly = false;
  let missingHotCover = false;
  if (story.creator !== undefined) {
    if (!story.creator || typeof story.creator !== "object" || story.ranked || story.hot || story.dailyDate) return false;
    const c = story.creator as Record<string,unknown>;
    const identity = creatorIdentity(c.url);
    return !!identity && identity.type === c.type && identity.id === story.id && identity.answerPath === story.answerPath &&
      typeof c.digest === "string" && /^[0-9a-f]{64}$/.test(c.digest) && typeof c.importedAt === "string" &&
      Number.isFinite(Date.parse(c.importedAt)) && ["headline","question","caption","excerpt","topic"].every(k => typeof story[k] === "string" && story[k].trim()) &&
      ["opening","reveal","author","avatar","image","photoCredit"].every(k => typeof story[k] === "string") &&
      (story.image === "" || storyImage(story.image)) && story.photoUrl === identity.url;
  }
  if (story.ranked !== undefined) {
    if (!story.ranked || typeof story.ranked !== "object" || story.hot !== undefined || story.dailyDate !== undefined) return false;
    const ranked = story.ranked as Record<string, unknown>;
    const identity = typeof ranked.url === "string" ? rankedIdentity(ranked.url) : null;
    if (!identity || typeof ranked.votes !== "number" || !Number.isSafeInteger(ranked.votes) || ranked.votes < 1 ||
        (ranked.quizCandidate !== undefined && ranked.quizCandidate !== true) ||
        typeof ranked.asOf !== "string" || !Number.isFinite(Date.parse(ranked.asOf)) ||
        typeof ranked.query !== "string" || !ranked.query.trim()) return false;
    validId = story.id === identity.id || (identity.kind === "Answer" && validId);
    validPath = story.answerPath === identity.answerPath;
  }
  if (story.hot !== undefined) {
    if (!story.hot || typeof story.hot !== "object" || story.dailyDate !== undefined) return false;
    const h = story.hot as Record<string, unknown>;
    const questionId = zhihuQuestionId(h.questionUrl);
    if (!questionId || typeof h.rank !== "number" || !Number.isInteger(h.rank) || h.rank < 1 || h.rank > HOT_LIST_SIZE ||
        typeof h.asOf !== "string" || !Number.isFinite(Date.parse(h.asOf))) return false;
    questionOnly = h.answerUrl === undefined;
    missingHotCover = story.image === "" && story.photoUrl === h.questionUrl && story.photoCredit === "";
    if (questionOnly) {
      if (h.votes !== undefined || story.author !== "" || story.avatar !== "") return false;
      validId = story.id === "q" + questionId;
      validPath = story.answerPath === undefined;
    } else {
      if (typeof h.votes !== "number" || !Number.isSafeInteger(h.votes) || h.votes < 0 ||
          !validPath || typeof story.answerPath !== "string" || story.answerPath.split("/")[0] !== questionId ||
          !matchesZhihuUrl(h.answerUrl, story.answerPath)) return false;
      validId = story.id === "a" + story.answerPath.split("/")[2];
    }
  }
  if (!questionOnly) nonempty.push("author", "caption", "excerpt");
  if (!missingHotCover) nonempty.push("photoCredit");
  return validId && validPath && articleDate(story as FeedStory) !== null &&
    nonempty.every(key => typeof story[key] === "string" && story[key].trim().length > 0) &&
    typeof story.caption === "string" && typeof story.excerpt === "string" &&
    typeof story.opening === "string" && typeof story.reveal === "string" &&
    (story.afterword === undefined || typeof story.afterword === "string") &&
    (story.dailyPopularity === undefined || (typeof story.dailyPopularity === "number" && Number.isSafeInteger(story.dailyPopularity) && story.dailyPopularity >= 0)) &&
    (story.dailyDate === undefined || Number.isFinite(archiveDateStamp(story.dailyDate))) &&
    (story.avatar === "" || storyImage(story.avatar)) && (missingHotCover || storyImage(story.image)) && httpsUrl(story.photoUrl);
}

export function workKey(story: FeedStory) {
  const question = story.answerPath?.split("/")[0] ?? zhihuQuestionId(story.hot?.questionUrl);
  return question ? "q" + question : String(story.id);
}

export function availableStory(story: FeedStory, hidden: ReadonlySet<string>) {
  return !hidden.has(String(story.id)) && !hidden.has(workKey(story)) && !hidden.has(story.answerPath ?? "");
}

export function articleDate(story: FeedStory) {
  const source = editorialSources[String(story.id) as keyof typeof editorialSources];
  const issue = story.dailyDate || source?.issueDate;
  const asOf = story.sourceCreatedAt || story.ranked?.asOf || story.hot?.asOf;
  if (story.sourceCreatedAt && Number.isFinite(Date.parse(story.sourceCreatedAt)))
    return { label: "原文发布", day: beijingDate(story.sourceCreatedAt) };
  if (story.creator) return { label: "导入", day: beijingDate(story.creator.importedAt) };
  if (issue && Number.isFinite(archiveDateStamp(issue)))
    return { label: "日报刊登", day: issue.slice(0,4) + "-" + issue.slice(4,6) + "-" + issue.slice(6) };
  if (asOf && Number.isFinite(Date.parse(asOf))) return { label: "采集", day: beijingDate(asOf) };
  return null;
}
export function beijingDate(iso: string) {
  return new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0,10);
}
