import { z } from "zod";
import { rankedIdentity, zhihuQuestionId } from "../src/data/feed-story";
import type { HotQuestionPick } from "../src/data/hot-edition";
import { cleanText } from "../src/lib/engine";
import { beijingDay, cachedReading } from "../src/lib/reading-store";

const imageUrl = /^https:\/\/pic[a-z0-9]*\.zhimg\.com\//;

export const hotQuestion = z.object({
  title: z.string().transform(value => cleanText(value).trim()).pipe(z.string().min(1)),
  url: z.string().refine(value => zhihuQuestionId(value) !== null),
  thumbnail_url: z.unknown().transform(value => typeof value === "string" && imageUrl.test(value) ? value : undefined).optional(),
  summary: z.unknown().transform(value => typeof value === "string" ? cleanText(value).replace(/\s+/g, " ").trim().slice(0, 240) : undefined).optional(),
});
const resultSchema = z.object({
  ContentType: z.enum(["Answer", "Article"]),
  Title: z.string(),
  Url: z.string(),
  AuthorName: z.string().trim().min(1),
  AuthorAvatar: z.string().optional(),
  CreateTime: z.unknown().optional(),
  ContentText: z.string(),
  VoteUpCount: z.number().int().positive().safe(),
});

export function readRankedResults(results: unknown[], excerptLimit = 240) {
  return results
    .flatMap((raw) => {
      const item = resultSchema.safeParse(raw);
      if (!item.success) return [];
      const row = item.data;
      const identity = rankedIdentity(row.Url);
      if (!identity || row.ContentType !== identity.kind) return [];
      const title = cleanText(row.Title)
        .replace(/\s*-\s*知乎$/, "")
        .trim();
      const excerpt = cleanText(row.ContentText).replace(/\s+/g, " ").trim();
      if (!title || !excerpt) return [];
      return [
        {
          ...identity,
          sourceCreatedAt: typeof row.CreateTime === "number" && Number.isSafeInteger(row.CreateTime) &&
            row.CreateTime > 0 && row.CreateTime <= Date.now() / 1000 ? new Date(row.CreateTime * 1000).toISOString() : undefined,
          title,
          url: row.Url,
          author: row.AuthorName,
          votes: row.VoteUpCount,
          avatar: imageUrl.test(row.AuthorAvatar ?? "") ? row.AuthorAvatar! : "",
          excerpt: excerpt.length > excerptLimit ? excerpt.slice(0, excerptLimit - 1) + "…" : excerpt,
        },
      ];
    })
    .sort((a, b) => b.votes - a.votes);
}

export function pickAnswer(question: HotQuestionPick, results: unknown[]) {
  const questionId = zhihuQuestionId(question.questionUrl);
  const best = readRankedResults(results).find((item) => item.answerPath?.split("/")[0] === questionId);
  if (!best?.answerPath) return null;
  return {
    sourceCreatedAt: best.sourceCreatedAt,
    answerPath: best.answerPath,
    answerUrl: best.url,
    author: best.author,
    avatar: best.avatar,
    votes: best.votes,
    excerpt: best.excerpt,
  };
}

export async function dailyHotPick(
  question: HotQuestionPick,
  search: (title: string) => Promise<unknown[]>,
  day = beijingDay(),
) {
  const id = zhihuQuestionId(question.questionUrl);
  if (!id) return question;
  const answer = await cachedReading(JSON.stringify([day, "hot-answer", id]), 86400000, async () => {
    if (question.question.length < 2 || question.question.length > 100) return null;
    return pickAnswer(question, await search(question.question));
  });
  return answer ? { ...question, ...answer } : question;
}

export const topics = [
  { query: "有哪些人类已经点满了的科技树", topic: "科学与想象", photoId: "earthrise" },
  { query: "历史上有哪些令人拍案叫绝的计谋", topic: "历史", photoId: "104" },
  { query: "怎么看待应试教育", topic: "教育", photoId: "106" },
  { query: "医生遇到过哪些难忘的病人", topic: "行医手记", photoId: "107" },
  { query: "你见过哪些惊艳的建筑", topic: "人文建筑", photoId: "105" },
  { query: "文学", topic: "文学", photoId: "106" },
];

type TopicBatch = (typeof topics)[number] & { results: unknown[] };

export function selectRecommended(batches: TopicBatch[]) {
  const candidates = batches.flatMap((batch) =>
    readRankedResults(batch.results)
      .filter((item) => item.votes >= 500)
      .map((item) => ({ ...item, query: batch.query, topic: batch.topic, photoId: batch.photoId })),
  );
  candidates.sort((a, b) => b.votes - a.votes);
  const queries = new Set<string>();
  const works = new Set<string>();
  return candidates.filter((item) => {
    const key = item.answerPath ? "q" + item.answerPath.split("/")[0] : item.id;
    if (works.has(key) || queries.has(item.query)) return false;
    works.add(key);
    queries.add(item.query);
    return true;
  });
}
