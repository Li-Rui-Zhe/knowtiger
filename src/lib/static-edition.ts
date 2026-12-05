import { availableStory, HOT_TOPIC, isFeedStory, workKey, type FeedStory } from "../data/feed-story";

import { PAGE_SIZE, type CatalogItem } from "./reading-order";
import type { QuizEntry } from "../components/quiz-inline";
import { quizEditionDay } from "./feed-presentation";
import { publishableQuizMaterial } from "./quiz-material";
import { recommendationQuizReserve } from "./recommendation-quizzes";

export type StaticEdition = {
  catalog?: CatalogItem[];
  catalogTopics?: string[];
  archive?: string;
  archivePacked?: string;
  dailyArchive?: string;
  recommendationDay?: string;
  recommendationArchive?: string;
  recommendationNext?: string | null;
  recommendationQuizWorks?: string[];
  recommendationFixed?: boolean;
  quizDay?: string;
  quizzes?: QuizEntry[];
  series?: FeedStory[];
  publishedAt: string;
  recommended: FeedStory[];
  hot: FeedStory[];
  daily: FeedStory[];
  withdrawn: string[];
};

export type StaticRecommendationPage = { items: FeedStory[]; next: string | null };

function isPageDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function readStaticRecommendationPage(value: unknown): StaticRecommendationPage {
  if (!value || typeof value !== "object") throw new Error("推荐分页无效");
  const { items, next } = value as Record<string, unknown>;
  if (!Array.isArray(items) || !items.length || items.length > PAGE_SIZE ||
      !items.every(story => isFeedStory(story) && !story.hot && !story.creator) ||
      (next !== null && !isPageDigest(next))) throw new Error("推荐分页无效");
  return { items, next };
}

export function readStaticCatalog(value: unknown): CatalogItem[] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const { pages, labels, rows } = value as Record<string, unknown>;
    if (!Array.isArray(pages) || !Array.isArray(labels) || !Array.isArray(rows))
      throw new Error("精选索引无效");
    value = rows.map(row => {
      if (!Array.isArray(row) || row.length !== 8) throw new Error("精选索引无效");
      const [id, work, title, author, topic, votes, date, page] = row;
      return { id, work, title, author, topic: labels[topic], votes, date: labels[date], page: pages[page] };
    });
  }
  if (!Array.isArray(value) || !value.every(i => i && typeof i.id === "string" &&
    typeof i.work === "string" && typeof i.title === "string" && typeof i.topic === "string" &&
    typeof i.author === "string" && typeof i.date === "string" && /\d{4}-\d{2}-\d{2}$/.test(i.date) &&
    Number.isFinite(i.votes) && typeof i.page === "string" && /^[a-f0-9]{64}$/.test(i.page)))
    throw new Error("精选索引无效");
  return value;
}

export function packStaticCatalog(catalog: CatalogItem[]) {
  const pages = new Map<string, number>();
  const labels = new Map<string, number>();
  function index(values: Map<string, number>, value: string) {
    if (!values.has(value)) values.set(value, values.size);
    return values.get(value)!;
  }
  const rows = catalog.map(item => [item.id, item.work, item.title, item.author,
    index(labels, item.topic), item.votes, index(labels, item.date), index(pages, item.page ?? "")]);
  return { pages: [...pages.keys()], labels: [...labels.keys()], rows };
}

export function readStaticQuizzes(quizzes: unknown, excluded: ReadonlySet<string>): QuizEntry[] {
  return Array.isArray(quizzes) ? quizzes.filter(entry => {
    const q = entry?.item;
    return isFeedStory(entry?.story) && !entry.story.hot && !entry.story.creator &&
      availableStory(entry.story, excluded) && q?.work === workKey(entry.story) &&
      [q.question, q.setup, q.quote, q.hint].every(text => typeof text === "string") &&
      (q.headline === undefined || typeof q.headline === "string") &&
      (q.followUp === undefined || typeof q.followUp === "string") &&
      Array.isArray(q.options) && q.options.length === 3 && q.options.every((option: unknown) => typeof option === "string") &&
      (q.answer === 0 || q.answer === 1 || q.answer === 2) && publishableQuizMaterial(entry.story, q);
  }) : [];
}

export function readStaticDaily(value: unknown): FeedStory[] {
  if (!Array.isArray(value) || !value.every(story => isFeedStory(story) && story.dailyDate)) {
    throw new Error("日报归档无效");
  }
  return value;
}

export function readStaticEdition(value: unknown): StaticEdition {
  if (!value || typeof value !== "object") throw new Error("选读数据无效");
  const { publishedAt, recommended, hot, daily, withdrawn } = value as Record<string, unknown>;
  if (typeof publishedAt !== "string" || !Number.isFinite(Date.parse(publishedAt)) ||
      !Array.isArray(recommended) || !recommended.every(isFeedStory) ||
      !Array.isArray(hot) || !hot.every(story => isFeedStory(story) && story.hot) ||
      !Array.isArray(withdrawn) || !withdrawn.every(id => typeof id === "string")) {
    throw new Error("选读数据无效");
  }
  const { archive, archivePacked, dailyArchive, recommendationDay, recommendationArchive, recommendationNext, recommendationFixed,
    recommendationQuizWorks, catalog, catalogTopics, quizDay, quizzes, series = [] } = value as StaticEdition;
  if ([archive, archivePacked, dailyArchive, recommendationArchive, recommendationNext ?? undefined].some(digest => digest !== undefined && !isPageDigest(digest)))
    throw new Error("归档索引无效");
  if (!Array.isArray(series) || !series.every(s => isFeedStory(s) && s.creator)) throw new Error("连载索引无效");
  // Older snapshots also put series articles in the first page and the search index.
  const excluded = new Set([...withdrawn, ...hot.map(workKey), ...series.map(workKey), ...series.map(story => String(story.id))]);
  const recommendationStories = recommended.filter(story => !story.creator);
  const contents = staticReading(recommendationStories, hot, readStaticDaily(daily), [...excluded]);
  if (recommendationFixed === true) contents.recommended = staticReading(recommendationStories, [], [], withdrawn).recommended;
  return {
    publishedAt, hot, withdrawn, archive, archivePacked, dailyArchive, recommendationDay: quizEditionDay(recommendationDay), recommendationArchive, recommendationNext,
    quizDay: quizEditionDay(quizDay),
    recommendationFixed: recommendationFixed === true,
    recommendationQuizWorks: quizDay === recommendationDay && Array.isArray(recommendationQuizWorks)
      ? [...new Set(recommendationQuizWorks.filter(work => typeof work === "string"))].slice(0, recommendationQuizReserve)
      : undefined,
    catalogTopics: Array.isArray(catalogTopics) ? catalogTopics.filter(topic => typeof topic === "string") : undefined,
    ...contents,
    catalog: catalog === undefined ? undefined : readStaticCatalog(catalog)
      .filter(item => !excluded.has(item.id) && !excluded.has(item.work) && item.topic !== HOT_TOPIC),
    series: series.filter(story => story.creator?.type === "article"),
    quizzes: readStaticQuizzes(quizzes, excluded),
  };
}

export function staticReading(recommended: FeedStory[], hot: FeedStory[], daily: FeedStory[], withdrawn: string[]) {
  const seen = new Set(hot.map(workKey));
  const hidden = new Set(withdrawn);
  const accept = (story: FeedStory) => {
    const key = workKey(story);
    if (story.hot || seen.has(key) || !availableStory(story, hidden)) return false;
    seen.add(key);
    return true;
  };
  return { recommended: recommended.filter(accept), daily: daily.filter(accept) };
}
