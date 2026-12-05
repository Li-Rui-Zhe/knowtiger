import test from "node:test";
import assert from "node:assert/strict";
import { dailyPage, readDailyStory, recentDate } from "../src/lib/daily-feed";

const answer = '<div class="answer"><div class="meta"><span class="author">作者，</span><a class="originUrl" href="https://www.zhihu.com/question/10/answer/23">原文</a></div><div class="content"><p>这是原文里的完整一段话，保留这句话里的标点与内容。</p></div></div>';
const story = { id: 10, title: "原问题", image: "https://pic1.zhimg.com/cover.jpg", body: '<div class="question">' + answer + '</div>' };
test("日报续读取单一答主、短引与对应原回答，跳过合集和来源不明的图片", () => {
  const item = readDailyStory(story, "20261120");
  assert.equal(item?.author, "作者");
  assert.equal(item?.answerPath, "10/answer/23");
  assert.equal(item?.excerpt, "这是原文里的完整一段话，保留这句话里的标点与内容。");
  assert.equal(readDailyStory({ ...story, body: '<div class="question">' + answer.repeat(2) + '</div>' }, "20261120"), null);
  assert.equal(readDailyStory({ ...story, image: "https://pic1.zhimg.com.example.org/bad.jpg" }, "20261120"), null);
  assert.equal(readDailyStory({ ...story, body: story.body.replace("www.zhihu.com", "example.org") }, "20261120"), null);
});
test("日报续读仅接收真实的近期日期", () => {
  const now = Date.parse("2026-11-20");
  for (const value of ["../latest", "20261032", "20250101", "20270201"]) assert.equal(recentDate(value, now), false);
  assert.equal(recentDate("20261119", now), true);
});
test("上游返回重复游标时报告失败，避免将加载异常显示为读完", async t => {
  const date = new Date().toISOString().slice(0,10).replaceAll("-", "");
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ date, stories: [story] }));
  await assert.rejects(dailyPage(date), /无效/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("按北京时间跨日，拒绝尚未发布的次日游标", () => {
  assert.equal(recentDate("20261121", Date.parse("2026-11-20T15:59:59Z")), false);
  assert.equal(recentDate("20261121", Date.parse("2026-11-20T16:00:00Z")), true);
});

test("首页复用最新两期日报，日报缓存命中后仍执行按问题撤回", async t => {
  const { localDay } = await import("../src/lib/reading-order");
  const { cachedDailyPage, warmDailyStories } = await import("../src/lib/daily-feed");
  const { readingStore } = await import("../src/lib/reading-store");
  const { GET } = await import("../src/app/api/edition/route");
  process.env.READING_DB = ":memory:";
  const today = localDay().replaceAll("-", "");
  const yesterday = localDay(Date.now() - 86400000).replaceAll("-", "");
  const previous = { ...story, id: 11, body: story.body.replace("/10/answer/23", "/11/answer/24") };
  const fetch = t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    const path = String(url).split("/news/")[1];
    if (path === "latest") return Response.json({ date: today, stories: [story] });
    if (path === "before/" + today) return Response.json({ date: yesterday, stories: [previous] });
    return Response.json(path === String(story.id) ? story : previous);
  });
  assert.deepEqual(warmDailyStories(), []);
  await cachedDailyPage();
  await cachedDailyPage(today);
  assert.deepEqual(warmDailyStories().map(s => s.id), [10, 11]);
  readingStore().prepare("INSERT INTO withdrawn VALUES(?)").run("q10");
  const response = await GET(new Request("http://localhost/api/edition"));
  assert.deepEqual(await response.json(), { items: [], next: today });
  assert.equal(fetch.mock.callCount(), 4);
});
