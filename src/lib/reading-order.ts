import { archiveDateStamp, articleDate, HOT_TOPIC, workKey, type FeedStory } from "../data/feed-story";

export const PAGE_SIZE = 12;
export const RECOMMENDATION_OPENING_RECENT_TARGET = 6;
const OPENING_CATALOG_SIZE = PAGE_SIZE * 6;
export type CatalogItem = { id: string; work: string; title: string; originalTitle?: string; author: string; topic: string; votes: number; date: string; page?: string };
export function catalogItem(story: FeedStory): CatalogItem {
  return { id: String(story.id), work: workKey(story), title: story.headline.replace(/\n/g, " "), author: story.author,
    topic: story.topic, date: dateText(story), votes: story.ranked?.votes ?? story.hot?.votes ?? 0 };
}
export const localDay = (now = Date.now()) => new Date(now + 8 * 3600000).toISOString().slice(0, 10);

const DAY_MS = 86_400_000;
const RECOMMENDATION_DAYS = 30;

function daysSince(stamp: number, day: string) {
  return (Date.parse(day) - stamp) / DAY_MS;
}

function inWindow(age: number) {
  return age >= 0 && age < RECOMMENDATION_DAYS;
}

export function recentDailyIssue(issue: string, day = localDay()) {
  return inWindow(daysSince(archiveDateStamp(issue), day));
}

// Old manifests store the verified date in the display label.
function publicationAge(item: CatalogItem, day: string) {
  const date = /^(?:原文发布|日报刊登) (\d{4}-\d{2}-\d{2})$/.exec(item.date)?.[1];
  return daysSince(archiveDateStamp(date?.replaceAll("-", "")), day);
}

export const RECENT_RECOMMENDATION_MIN_VOTES = 30;

export function recentOriginal(item: CatalogItem, day = localDay(), days = RECOMMENDATION_DAYS) {
  const age = publicationAge(item, day);
  return item.date.startsWith("原文发布 ") && age >= 0 && age < days;
}

const DAILY_DAYS = 120;

/** 原文发布不再限年份；日报保留 120 天；没有可核实日期的（采集/导入）不参与推荐。 */
export function eligibleForRecommendation(item: CatalogItem, day = localDay()) {
  if (item.topic === HOT_TOPIC) return false;
  const label = item.date.split(" ")[0];
  const age = publicationAge(item, day);
  if (!Number.isFinite(age) || age < 0) return false;
  if (label === "日报刊登") return age < DAILY_DAYS;
  return label === "原文发布";
}

export function openingCatalog(catalog: CatalogItem[], day = localDay(), limit = OPENING_CATALOG_SIZE) {
  return catalog.filter(item => eligibleForRecommendation(item, day))
    .sort((a, b) => b.date.slice(-10).localeCompare(a.date.slice(-10)) || b.votes - a.votes)
    .slice(0, limit);
}

export function orderRecommendationStories(stories: readonly FeedStory[]) {
  return stories.map(story => {
    const date = articleDate(story);
    const time = date?.label === "原文发布" ? Date.parse(story.sourceCreatedAt!) :
      date?.label === "日报刊登" ? Date.parse(date.day + "T00:00:00+08:00") : -Infinity;
    return { story, time };
  }).sort((a, b) => b.time - a.time).map(({ story }) => story);
}

export function searchTerms(query: string) {
  return normalizeSearch(query).split(/\s+/).filter(Boolean);
}

const normalizeSearch = (value: string) => value.normalize("NFKC").toLocaleLowerCase("zh-CN").trim().replace(/\s+/g, " ");
const plainTitle = (value: string) => value.replace(/[\s\p{P}]+$/u, "");

export function indexSearchItem(item: CatalogItem) {
  return { item, title: normalizeSearch(item.title), originalTitle: normalizeSearch(item.originalTitle ?? ""),
    author: normalizeSearch(item.author), topic: normalizeSearch(item.topic) };
}

export function rankSearch(index: ReturnType<typeof indexSearchItem>[], terms: string[], topic = "") {
  if (!terms.length && !topic) return [];
  const phrase = terms.join(" ");
  const titlePhrase = plainTitle(phrase);
  const matches = index.flatMap(row => {
    if (topic && row.item.topic !== topic) return [];
    const { title, originalTitle, author, topic: label } = row;
    const exact = Boolean(titlePhrase && (plainTitle(title) === titlePhrase || plainTitle(originalTitle) === titlePhrase));
    if (!exact && !terms.every(term => title.includes(term) || originalTitle.includes(term) || author.includes(term) || label.includes(term))) return [];
    const rank = exact ? 0 : title.includes(phrase) ? 1 :
      terms.every(term => title.includes(term)) ? 2 : terms.some(term => title.includes(term)) ? 3 :
      terms.some(term => author.includes(term)) ? 4 : 5;
    return [{ item: row.item, rank }];
  });
  return matches.sort((a, b) => a.rank - b.rank).map(match => match.item);
}

const channelLabels = new Set([HOT_TOPIC, "作者连载", "日报选读"]);

export function readingInterests(marked: FeedStory[], opens: Record<string, string>) {
  const topics = new Set<string>();
  const openedOnce = new Set<string>();
  for (const topic of Object.values(opens)) {
    if (channelLabels.has(topic)) continue;
    if (openedOnce.has(topic)) topics.add(topic);
    openedOnce.add(topic);
  }
  for (const story of marked) {
    if (channelLabels.has(story.topic)) continue;
    topics.add(story.topic);
  }
  return topics;
}

function shuffleScore(seed: string) {
  let h = 2166136261;
  for (const char of seed) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  h = Math.imul(h ^ h >>> 16, 0x85ebca6b);
  return ((h ^ h >>> 13) >>> 0) / 4294967296;
}

export function dailyOrder(items: CatalogItem[], seed: string, recent: Set<string>, previousHead: Set<string>, interests: Set<string>, day = localDay(), limit = Infinity,
  { prefix = [], focus }: { prefix?: CatalogItem[]; focus?: string } = {}) {
  const excluded = new Set([...recent, ...prefix.map(item => item.work)]);
  const candidates = new Map<string, { item: CatalogItem; age: number }>();
  for (const item of items) {
    if (item.topic === HOT_TOPIC || excluded.has(item.work)) continue;
    const age = publicationAge(item, day);
    if (!Number.isFinite(age) || age < 0) continue;
    const previous = candidates.get(item.work);
    if (!previous || age < previous.age) candidates.set(item.work, { item, age });
  }
  const pool = [...candidates.values()].map(({ item, age }) => ({
    item,
    tier: (age < 7 ? 0 : 2) + Number(previousHead.has(item.work)),
    score: 1 / (1 + age / 4) + Math.min(Math.log10(1 + item.votes), 5) * 0.06 + shuffleScore(seed + "/" + item.work) * 0.25,
  })).sort((a, b) => a.tier - b.tier || b.score - a.score);
  const order = [...prefix];
  while (pool.length && order.length - prefix.length < limit) {
    const recentTopics = order.slice(-4).map(x => x.topic);
    const previousAuthor = order.at(-1)?.author;
    const explore = order.length % 5 === 4;
    let best = 0, high = -Infinity;
    let considered = 0;
    const focusWindow = focus && order.length - prefix.length < 5 && !explore && !recentTopics.slice(-2).includes(focus);
    for (let i = 0; i < pool.length && (focusWindow || considered < 48) && pool[i].tier === pool[0].tier; i++) {
      considered++;
      const { item, score } = pool[i];
      const interest = interests.size && interests.has(item.topic) !== explore ? 0.55 : 0;
      const topicPenalty = recentTopics.filter(topic => topic === item.topic).length * 0.6;
      const feedback = focusWindow && item.topic === focus ? 1 : 0;
      const value = score + interest + feedback - (item.author && item.author === previousAuthor ? 3 : 0) - topicPenalty;
      if (value > high) { high = value; best = i; }
    }
    const [selected] = pool.splice(best, 1);
    order.push(selected.item);
  }
  return order.slice(prefix.length);
}

export function dateText(story: FeedStory) {
  const date = articleDate(story);
  if (!date) throw new Error("篇目缺少可核实日期");
  return date.label + " " + date.day;
}
