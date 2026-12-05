import assert from "node:assert/strict";
import test from "node:test";
import { placeRecommendationQuizzes, recommendationQuizWorks } from "../src/lib/recommendation-quizzes";
import type { CatalogItem } from "../src/lib/reading-order";
import { readStaticEdition } from "../src/lib/static-edition";

const item = (n: number, date = "2026-11-30"): CatalogItem => ({
  id: "a" + n, work: "q" + n, title: "标题" + n, author: "作者", topic: "题材",
  votes: 100, date: "原文发布 " + date,
});
const quiz = (n: number, id = "a" + n) => ({ story: { id }, item: { work: "q" + n } });

test("推荐流第 2、4、6 张换成猜后续卡片，其余顺序不变", () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8].map(n => item(n));
  assert.deepEqual(
    placeRecommendationQuizzes(items, ["q3", "q5"]).map(i => i.work),
    ["q1", "q3", "q2", "q5", "q4", "q6", "q7", "q8"],
  );
});

test("已读前缀占用的槽位跳过，目录里没有的题目不放", () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8].map(n => item(n));
  assert.deepEqual(
    placeRecommendationQuizzes(items, ["q3", "q5"], 2).map(i => i.work),
    ["q1", "q3", "q2", "q5", "q4", "q6", "q7", "q8"],
  );
  assert.deepEqual(
    placeRecommendationQuizzes(items, ["q99", "q2"]).map(i => i.work),
    ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8"],
  );
  assert.deepEqual(placeRecommendationQuizzes(items, []).map(i => i.work), items.map(i => i.work));
});

test("只挑目录里同一篇、且仍可推荐的题目", () => {
  const catalog = [1, 2, 3, 4, 5, 6, 7].map(n => item(n));
  const quizzes = [quiz(2), quiz(4), quiz(6), quiz(9), quiz(1, "a999")];
  assert.deepEqual(recommendationQuizWorks(quizzes, catalog, "2026-12-05"), ["q2", "q4", "q6"]);
  assert.deepEqual(recommendationQuizWorks([quiz(3)], [item(3, "2026-12-10")], "2026-12-05"), []);
});

test("只有题目与推荐同日时才把猜后续槽位写进清单", () => {
  const manifest = (quizDay: string) => ({
    publishedAt: new Date().toISOString(), recommended: [], hot: [], daily: [], withdrawn: [],
    recommendationDay: "2026-12-05", quizDay, quizzes: [], recommendationQuizWorks: ["q2"],
  });
  assert.deepEqual(readStaticEdition(manifest("2026-12-05")).recommendationQuizWorks, ["q2"]);
  assert.equal(readStaticEdition(manifest("2026-12-04")).recommendationQuizWorks, undefined);
});
