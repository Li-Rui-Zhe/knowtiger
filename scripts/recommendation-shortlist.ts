import { availableStory, isFeedStory, workKey, type FeedStory } from "../src/data/feed-story";
import { creatorSeries, liveEditions, releasedStories } from "../src/lib/reading-editions";
import { catalogItem, dailyOrder, eligibleForRecommendation, orderRecommendationStories, recentOriginal,
  RECENT_RECOMMENDATION_MIN_VOTES } from "../src/lib/reading-order";
import { beijingDay, readingStore } from "../src/lib/reading-store";
import { excludedQuizMaterial } from "../src/lib/quiz-material";

// 按原先每天 48 批、每批 60 篇的供给量准备整期推荐。
const VOTE_TIERS = [500, 300, 150, 100];
const RELEASE_SIZE = 2_880;
const RECENT_PER = 3;

// The discovery worker has already fetched attribution, votes and excerpts. Build the
// daily selection against the published catalog without another Zhihu search.
export function recommendationShortlist(day = beijingDay(), supplement: FeedStory[] = []) {
  const live = liveEditions();
  const hidden = new Set([...live.withdrawn, ...live.hot.map(workKey)]);
  const series = creatorSeries();
  const published = new Set([...series, ...releasedStories(live, series)].map(workKey));
  for (const row of readingStore().prepare("SELECT work FROM recommendation_releases").iterate()) published.add(String(row.work));
  const byWork = new Map<string, { story: FeedStory; item: ReturnType<typeof catalogItem>; recent: boolean }>();
  function consider(story: unknown) {
    if (!isFeedStory(story) || !story.ranked || !availableStory(story, hidden)) return;
    const work = workKey(story);
    if (published.has(work) || byWork.has(work)) return;
    const item = catalogItem(story);
    if (!eligibleForRecommendation(item, day)) return;
    const recent = recentOriginal(item, day) && item.votes >= RECENT_RECOMMENDATION_MIN_VOTES &&
      story.excerpt.trim().length >= 90 && !excludedQuizMaterial(story);
    if (!recent && item.votes < VOTE_TIERS[VOTE_TIERS.length - 1]) return;
    byWork.set(work, { story, item, recent });
  }
  for (const story of supplement) consider(story);
  for (const row of readingStore().prepare("SELECT story FROM search_candidates ORDER BY votes DESC,work").iterate()) {
    consider(JSON.parse(String(row.story)));
  }
  const pool = [...byWork.values()];
  const taken = new Set<string>();
  function pick(candidates: typeof pool, limit: number) {
    const items = candidates.filter(candidate => !taken.has(candidate.item.work)).map(candidate => candidate.item);
    return dailyOrder(items, "daily-publication/" + day, new Set(), new Set(), new Set(), day, limit).map(item => {
      taken.add(item.work);
      return byWork.get(item.work)!.story;
    });
  }
  const recent = pick(pool.filter(candidate => candidate.recent), RELEASE_SIZE / RECENT_PER);
  const classic: FeedStory[] = [];
  const classicLimit = RELEASE_SIZE - recent.length;
  for (const tier of VOTE_TIERS) {
    if (classic.length >= classicLimit) break;
    classic.push(...pick(pool.filter(candidate => candidate.item.votes >= tier), classicLimit - classic.length));
  }

  return orderRecommendationStories([...recent, ...classic]);
}
