import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { rankedStories } from "../src/data/recommended-edition";
import { workKey } from "../src/data/feed-story";
import { generateQuiz } from "../src/lib/ai-quiz";
import { fixedRecommendationsOn, publishDailySelection, releasedStories } from "../src/lib/reading-editions";
import { publishQuizWhenReady } from "../src/lib/quiz-edition";
import { beijingDay, readingStore } from "../src/lib/reading-store";
import { readRankedResults } from "./hot-selection";
import { recommendationShortlist } from "./recommendation-shortlist";

const scene = "那天晚上雨下得很大，来敲门的孩子一直把湿透的书包抱在怀里。";
const quote = "老周没有开口，他把椅子挪到门外，让孩子先坐下来。";
const ending = "孩子坐下才说，校车没等他，他是一路走回来的。";
const mockQuiz = {
  guessable: true,
  headline: "雨夜来敲门的孩子",
  setup: "雨夜里，老周听见敲门声，门外站着个抱着湿书包的孩子。",
  setupEvidence: scene,
  question: "看到孩子一直站在门口，老周先做了哪个动作？",
  options: ["搬了把椅子过去", "找了条干毛巾", "给孩子递了杯热水"],
  answer: 0,
  hint: "留意他怎么招呼孩子。",
  quote,
};

async function main() {
  const cache = resolve(".cache");
  mkdirSync(cache, { recursive: true });
  const output = mkdtempSync(resolve(cache, "backend-demo-"));
  process.env.READING_DB = resolve(output, "reading.sqlite");
  process.env.READING_STATIC_DIR = output;

  const now = Date.now();
  const day = beijingDay(now);
  const fixture = {
    ContentType: "Answer",
    Title: "门口来的客人",
    Url: "https://www.zhihu.com/question/998000000000000501/answer/997000000000000501",
    AuthorName: "刷知虎演示组",
    ContentText: scene + quote + ending,
    CreateTime: Math.floor(now / 1000),
    VoteUpCount: 1100,
  };
  const alternate = { ...fixture, Url: fixture.Url.replace(/501$/, "502"), VoteUpCount: 800 };
  const ranked = rankedStories(readRankedResults([fixture, alternate]).map(item => ({
    ...item, query: "街坊故事", topic: "文学", photoId: "104",
  })), new Date(now).toISOString());
  const release = publishDailySelection(day, () => recommendationShortlist(day, ranked));
  const story = fixedRecommendationsOn(day)?.find(item => item.ranked?.url === fixture.Url);
  if (!release || !story) throw new Error("样例推荐未能发布");
  console.log(`样例采集：${ranked.length} 条回答，归并为同一问题。推荐版本：${release.version}`);

  const quiz = await generateQuiz(story, async input => JSON.stringify(
    Object.hasOwn(JSON.parse(input), "故事卡")
      ? { scene: true, options: true, quote: true, worthReading: true }
      : mockQuiz,
  ));
  if (!quiz) throw new Error("样例题未通过校验");
  readingStore().prepare("INSERT OR IGNORE INTO quiz_items(day,work,payload,story) VALUES(?,?,?,?)")
    .run(day, workKey(story), JSON.stringify(quiz), JSON.stringify(story));
  publishQuizWhenReady(releasedStories(), day, 1);
  console.log("样例题已通过结构、引文和题面校验。");

  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/publish-static.ts"], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("样例静态导出失败");
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "后端样例运行失败");
  process.exitCode = 1;
});
