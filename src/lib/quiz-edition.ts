import { z } from "zod";
import { availableStory, isFeedStory, workKey, type FeedStory } from "../data/feed-story";
import { rankedPresentation } from "../data/recommended-edition";
import { readingStore, transaction } from "./reading-store";
import { publishableQuizMaterial } from "./quiz-material";

// Older rows do not have guessable. Generated rows have already passed the stricter generation checks.
const storedQuiz = z.object({
  question: z.string(),
  options: z.tuple([z.string(), z.string(), z.string()]),
  answer: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  hint: z.string(),
  quote: z.string(),
  setup: z.string(),
  headline: z.string().trim().min(1).max(38).optional(),
  followUp: z.string().optional(),
});

export function quizEntries(pool: FeedStory[], day: string) {
  const db = readingStore();
  const rows = db.prepare("SELECT work, payload, story FROM quiz_items WHERE day=? ORDER BY rowid").all(day);
  if (!rows.length) return [];
  const withdrawn = new Set(db.prepare("SELECT id FROM withdrawn").all().map(row => String(row.id)));
  const stories = new Map(pool.map(story => [workKey(story), story]));
  return rows.flatMap(row => {
    const work = String(row.work);
    const current = stories.get(work);
    if (!current) return [];
    try {
      // New issues keep the exact answer used as evidence even if the recommended answer changes.
      const story: unknown = typeof row.story === "string" ? JSON.parse(row.story) : current;
      if (!isFeedStory(story) || workKey(story) !== work || !availableStory(story, withdrawn)) return [];
      const quiz = storedQuiz.safeParse(JSON.parse(String(row.payload)));
      if (!quiz.success || !publishableQuizMaterial(story, quiz.data)) return [];
      return [{ story: rankedPresentation(story), item: { ...quiz.data, work } }];
    } catch {
      return [];
    }
  });
}

export function publishedQuizDays() {
  return readingStore().prepare("SELECT day FROM quiz_editions ORDER BY day DESC LIMIT 30").all().map(row => String(row.day));
}

export function publishedQuizEdition(pool: FeedStory[], requested?: string) {
  const days = publishedQuizDays();
  const preferred = requested && days.includes(requested) ? [requested, ...days.filter(day => day !== requested)] : days;
  for (const day of preferred) {
    const quizzes = quizEntries(pool, day);
    if (quizzes.length) return { day, quizzes };
  }
  return { day: undefined, quizzes: [] };
}

export function publishQuizWhenReady(pool: FeedStory[], day: string, target: number) {
  return transaction(db => {
    if (target < 1 || quizEntries(pool, day).length < target) return false;
    return db.prepare("INSERT OR IGNORE INTO quiz_editions(day) VALUES(?)").run(day).changes > 0;
  });
}
