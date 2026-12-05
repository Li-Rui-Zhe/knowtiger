import assert from "node:assert/strict";
import test from "node:test";
import { workKey } from "../src/data/feed-story";
import { releasedStories } from "../src/lib/reading-editions";
import { publishedQuizEdition, publishQuizWhenReady, quizEntries } from "../src/lib/quiz-edition";
import { readingStore } from "../src/lib/reading-store";
import { OPTIONS, POST } from "../src/app/api/quiz/report/route";

process.env.READING_DB = ":memory:";

test("保留上一期直到新题足量，旧单题可打开并保留原回答", () => {
  const pool = releasedStories();
  const first = pool.find(story => story.ranked && story.answerPath)!;
  const second = pool.find(story => workKey(story) !== workKey(first))!;
  const previous = "2026-11-30";
  const today = "2026-12-01";
  const db = readingStore();
  const insert = db.prepare("INSERT INTO quiz_items(day, work, payload, story) VALUES(?,?,?,?)");
  const payload = JSON.stringify({ question: "后来他做了什么？", options: ["留下", "离开", "停住"],
    answer: 1, setup: "情境", hint: "看他的反应", quote: "他转身走开了。" });
  for (const story of [first, second]) insert.run(previous, workKey(story), payload, JSON.stringify(story));
  assert.equal(publishQuizWhenReady(pool, previous, 2), true);
  const followUp = "她后来怎么找到回家的路？";
  insert.run(today, workKey(first), JSON.stringify({ ...JSON.parse(payload), followUp }), JSON.stringify(first));
  insert.run(today, workKey(second), "{}", JSON.stringify(second));
  assert.equal(publishQuizWhenReady(pool, today, 2), false);
  assert.equal(publishedQuizEdition(pool).day, previous);
  assert.equal(publishedQuizEdition(pool, today).day, previous);
  db.prepare("UPDATE quiz_items SET payload=? WHERE day=? AND work=?").run(payload, today, workKey(second));
  assert.equal(publishQuizWhenReady(pool, today, 2), true);
  assert.equal(publishQuizWhenReady(pool, today, 2), false);
  assert.equal(publishedQuizEdition(pool).day, today);
  assert.equal(publishedQuizEdition(pool).quizzes[0].item.followUp, followUp);
  assert.equal(publishedQuizEdition(pool).quizzes[1].item.followUp, undefined);
  assert.equal(publishedQuizEdition(pool, previous).day, previous);
  const newer = { ...first, id: "a9999", answerPath: first.answerPath!.split("/")[0] + "/answer/9999",
    ranked: { ...first.ranked!, url: "https://www.zhihu.com/question/" + first.answerPath!.split("/")[0] + "/answer/9999" } };
  const changedPool = pool.map(story => story.id === first.id ? newer : story);
  assert.equal(quizEntries(changedPool, previous)[0].story.id, first.id);
  db.prepare("INSERT INTO withdrawn VALUES(?)").run(first.id);
  assert.deepEqual(quizEntries(changedPool, previous).map(entry => entry.story.id), [second.id]);
});

test("本期和往期已发布的题可反馈，同一浏览器重复提交只更新一条", async t => {
  const db = readingStore();
  const day = "2026-11-28";
  const work = "q5800";
  db.prepare("INSERT INTO quiz_editions(day) VALUES(?)").run(day);
  db.prepare("INSERT INTO quiz_items(day,work,payload) VALUES(?,?,?)").run(day, work,
    JSON.stringify({ question: "他后来怎么做？", options: ["留下", "离开", "停住"], answer: 1, setup: "情境", hint: "提示", quote: "他走了。" }));
  const origin = "https://static.example.org";
  const api = "https://site.example.org/api/quiz/report";
  const prior = process.env.QUIZ_REPORT_ALLOWED_ORIGIN;
  process.env.QUIZ_REPORT_ALLOWED_ORIGIN = origin;
  t.after(() => {
    if (prior === undefined) delete process.env.QUIZ_REPORT_ALLOWED_ORIGIN;
    else process.env.QUIZ_REPORT_ALLOWED_ORIGIN = prior;
  });
  const body = { day, work, reporter: "860c247a-da1d-4432-9a70-8669668838e3", reason: "unclear" };
  const send = (value: object, originHeader = origin) => POST(new Request(api, {
    method: "POST", headers: { Origin: originHeader, "Content-Type": "application/json" }, body: JSON.stringify(value),
  }));
  assert.equal(OPTIONS(new Request(api, { method: "OPTIONS", headers: { Origin: origin } })).status, 204);
  assert.equal((await send(body)).headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal((await send({ ...body, reason: "answer" })).status, 204);
  assert.equal((await send({ ...body, day: "2026-11-29" })).status, 404);
  assert.equal((await send(body, "https://another.example.org")).status, 403);
  const rows = db.prepare("SELECT reason FROM quiz_reports").all();
  assert.deepEqual(rows.map(row => row.reason), ["answer"]);
});
