import { loadEnvConfig } from "@next/env";
import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { beijingDay, readingStore } from "../src/lib/reading-store";
import { releasedStories } from "../src/lib/reading-editions";
import { workKey } from "../src/data/feed-story";
import { generateQuiz } from "../src/lib/ai-quiz";
import { excludedQuizMaterial, quizNarrativeScore, quizSource } from "../src/lib/quiz-material";
import { publishQuizWhenReady, quizEntries } from "../src/lib/quiz-edition";

loadEnvConfig(process.cwd(), false, { info() {}, error() {} });

async function main() {
  if (!process.env.DEEPSEEK_API_KEY?.trim()) throw new Error("缺少 DeepSeek 凭证");
  const db = readingStore();
  const day = beijingDay();
  const target = Number(process.env.QUIZ_DAILY_TARGET ?? 40);
  if (!Number.isSafeInteger(target) || target < 0) throw new Error("每日出题目标必须是非负整数");
  const pool = releasedStories();
  const ready = quizEntries(pool, day);
  const missing = Math.max(0, target - ready.length);
  const existing = new Set(db.prepare("SELECT work FROM quiz_items WHERE day=?").all(day).map(row => String(row.work)));
  const manual = process.argv[2] !== undefined;
  const count = manual ? Number(process.argv[2]) : missing;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("出题数量必须是非负整数");
  if (target === 0) return;
  const publish = () => {
    if (publishQuizWhenReady(pool, day, 1)) console.log(`猜一猜已发布：${day}`);
  };
  publish();
  if (count === 0) return;

  const publishedWorks = new Set(db.prepare("SELECT DISTINCT work FROM quiz_items JOIN quiz_editions USING(day) WHERE day < ?")
    .all(day).map(row => String(row.work)));
  db.prepare("DELETE FROM quiz_attempts WHERE day < date(?, '-7 days')").run(day);
  const attempts = new Map(db.prepare("SELECT work, attempted FROM quiz_attempts WHERE day=?")
    .all(day).map(row => [String(row.work), Number(row.attempted)]));
  const stories = pool.flatMap(story => {
    const work = workKey(story);
    if (existing.has(work) || publishedWorks.has(work)) return [];
    const source = quizSource(story);
    if (!source) return [];
    if (excludedQuizMaterial(story)) return [];
    return [{
      story,
      work,
      attempted: attempts.get(work) ?? 0,
      storySignals: quizNarrativeScore(story),
      storySearch: Number(story.ranked?.quizCandidate === true),
      votes: story.ranked?.votes ?? story.dailyPopularity ?? 0,
    }];
  }).sort((a, b) => Number(a.attempted > 0) - Number(b.attempted > 0) || a.attempted - b.attempted ||
    b.storySearch - a.storySearch || b.storySignals - a.storySignals || b.votes - a.votes);

  console.log(`候选 ${stories.length} 篇，计划新增 ${count} 题`);
  const insert = db.prepare(`INSERT INTO quiz_items(day, work, payload, story) VALUES (?,?,?,?)
    ON CONFLICT(day, work) DO NOTHING`);
  const noteAttempt = db.prepare(`INSERT INTO quiz_attempts(day, work, attempted) VALUES (?,?,?)
    ON CONFLICT(day, work) DO UPDATE SET attempted=excluded.attempted`);
  let ok = 0;
  let tries = 0;
  while (stories.length && ok < count && tries < Math.max(count * 5, 20) && beijingDay() === day) {
    const { story, work } = stories.shift()!;
    tries++;
    const quiz = await generateQuiz(story);
    noteAttempt.run(day, work, Date.now());
    if (!quiz) {
      console.log(`跳过：${story.headline.slice(0, 18)}`);
      continue;
    }
    const answer = randomInt(quiz.options.length);
    const options = [...quiz.options];
    [options[answer], options[quiz.answer]] = [options[quiz.answer], options[answer]];
    if (insert.run(day, work, JSON.stringify({ ...quiz, options, answer }), JSON.stringify(story)).changes) {
      ok++;
      if (ok === 1) publish();
      console.log(`✓ ${ok}/${count} ${quiz.question}`);
    }
    await delay(300);
  }
  console.log(`完成：${day} 新增 ${ok}/${count} 题（尝试 ${tries} 篇）`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "出题失败");
  process.exitCode = 1;
});
