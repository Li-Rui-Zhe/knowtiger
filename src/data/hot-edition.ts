import snapshot from "./zhihu-hot-picks.json";
import { HOT_TOPIC, zhihuQuestionId, type FeedStory } from "./feed-story";

export type HotQuestionPick = { rank: number; question: string; questionUrl: string; cover?: string; summary?: string };
type HotAnswerPick = HotQuestionPick & { sourceCreatedAt?: string; answerPath: string; answerUrl: string; author: string; avatar: string; votes: number; excerpt: string };
export type HotPick = HotQuestionPick | HotAnswerPick;

export function hotDate(asOf: string) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(asOf));
}

export function hotStories(picks: HotPick[], asOf: string): FeedStory[] {
  return picks.map(item => {
    const answer = "answerPath" in item ? item : undefined;
    const excerpt = answer?.excerpt ?? item.summary ?? "";
    const hot = { rank: item.rank, asOf, questionUrl: item.questionUrl };
    return {
      id: answer ? "a" + answer.answerPath.split("/")[2] : "q" + zhihuQuestionId(item.questionUrl),
      sourceCreatedAt: answer?.sourceCreatedAt,
      answerPath: answer?.answerPath, author: answer?.author ?? "", avatar: answer?.avatar ?? "",
      question: item.question, headline: item.question, topic: HOT_TOPIC,
      image: item.cover ?? "", photoUrl: item.cover ?? item.questionUrl, photoCredit: item.cover ? "知乎热榜 · 问题配图" : "",
      excerpt, caption: excerpt.length > 94 ? excerpt.slice(0, 93) + "…" : excerpt,
      opening: "", reveal: "",
      hot: answer ? { ...hot, votes: answer.votes, answerUrl: answer.answerUrl } : hot,
    };
  });
}

export const hotEdition = hotStories(snapshot.picks, snapshot.asOf);
