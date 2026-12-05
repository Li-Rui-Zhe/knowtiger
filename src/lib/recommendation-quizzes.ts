import type { FeedStory } from "../data/feed-story";
import { eligibleForRecommendation, type CatalogItem } from "./reading-order";

/** 推荐流里插入猜后续卡片的位置（0 基），即第 2、4、6 张。 */
export const recommendationQuizSlots = [1, 3, 5];

/** 多留几道题给翻页和已读跳过，实际只占前三个槽位。 */
export const recommendationQuizReserve = 6;

type QuizWork = { story: Pick<FeedStory, "id">; item: { work: string } };

/** 只挑目录里确有同一篇、且仍可进入推荐的题目。 */
export function recommendationQuizWorks(
  quizzes: readonly QuizWork[],
  catalog: readonly CatalogItem[],
  day: string,
) {
  const byWork = new Map(catalog.map(item => [item.work, item]));
  return quizzes
    .filter(({ story, item }) => {
      const row = byWork.get(item.work);
      return row?.id === String(story.id) && eligibleForRecommendation(row, day);
    })
    .slice(0, recommendationQuizReserve)
    .map(({ item }) => item.work);
}

/** 把带题作品提到固定槽位；前面已有固定卡片时，槽位按整条流计算。 */
export function placeRecommendationQuizzes<T extends { work: string }>(
  items: readonly T[],
  quizWorks: readonly string[],
  prefixLength = 0,
): T[] {
  const slots = recommendationQuizSlots.filter(
    slot => slot >= prefixLength && slot < prefixLength + items.length,
  );
  if (!slots.length || !quizWorks.length) return [...items];
  const byWork = new Map(items.map(item => [item.work, item]));
  const featured = quizWorks.filter(work => byWork.has(work)).slice(0, slots.length);
  const order = items.filter(item => !featured.includes(item.work));
  featured.forEach((work, index) => order.splice(slots[index] - prefixLength, 0, byWork.get(work)!));
  return order;
}
