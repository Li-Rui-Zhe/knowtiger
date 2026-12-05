import assert from "node:assert/strict";
import test from "node:test";
import { liveEditions, publishEdition, stageEdition } from "../src/lib/reading-editions";
import { isFeedStory, sourceUrl } from "../src/data/feed-story";
import { beijingDay, cachedReading, pruneReadingStore, readingStore, withFreeQuota } from "../src/lib/reading-store";
import { readingSchedule } from "../scripts/reading-schedule";
import { rankedSearchUrl } from "../src/lib/zhihu-ranked-search";
import { readRankedResults } from "../scripts/hot-selection";
process.env.READING_DB = ":memory:";

test("推荐零点可发布，23:30 准备次日，热榜仍有 48 个时段", () => {
  const midnight = Date.parse("2026-11-23T00:00:00+08:00");
  const slots = new Set<string>();
  for (let minute = 0; minute < 1440; minute++) {
    const { day, jobs } = readingSchedule(midnight + minute * 60000, false);
    assert.equal(day, "2026-11-23");
    const hour = Math.floor(minute / 60);
    const slot = minute % 60 < 30 ? String(hour) : hour + ":30";
    const prepare = minute >= 23 * 60 + 30 ? [["prepare-recommended", "daily"]] : [];
    assert.deepEqual(jobs, [["recommended", "daily"], ...prepare, ["hot", slot]]);
    assert.deepEqual(readingSchedule(midnight + minute * 60000, true).jobs, [
      ["recommended", "daily"], ["recommendation-static", "daily"], ...prepare, ["hot", slot], ["static", slot],
    ]);
    slots.add(slot);
  }
  assert.equal(slots.size, 48);
  assert.deepEqual(readingSchedule(midnight + 86400000, false), { day: "2026-11-24", jobs: [["recommended", "daily"], ["hot", "0"]] });
});

test("千赞检索使用正式参数，回答和专栏的标识、来源与分享可回读", () => {
  assert.equal(rankedSearchUrl("教育", true).searchParams.get("SortBy"), "VoteUpCount:desc:(1000,)");
  const ranked = liveEditions().recommended.filter((s) => s.ranked);
  assert.ok(ranked.every((s) => s.ranked!.votes >= 1000 && isFeedStory(s)));
  const article = ranked.find((s) => !s.answerPath)!;
  assert.equal(new URL(sourceUrl(article)).hostname, "zhuanlan.zhihu.com");
  assert.ok(!isFeedStory({ ...article, ranked: { ...article.ranked, url: "https://example.com/p/123" } }));
  assert.deepEqual(
    readRankedResults([
      {
        Title: "X",
        ContentType: "Answer",
        Url: sourceUrl(article),
        ContentText: "text",
        VoteUpCount: 2000,
        AuthorName: "x",
      },
    ]),
    [],
  );
});

test("候选、挑选发布和回退不依赖构建，错误选择不破坏已发布版本", () => {
  const ranked = liveEditions().recommended.filter((s) => s.ranked);
  const version = stageEdition("recommended", ranked);
  assert.throws(() => publishEdition(version, ["unknown"]));
  const selected = publishEdition(version, [String(ranked[1].id)]);
  assert.notEqual(selected, version);
  assert.deepEqual(
    liveEditions()
      .recommended.filter((s) => s.ranked)
      .map((s) => s.id),
    [ranked[1].id],
  );
  publishEdition(version, []);
  assert.equal(liveEditions().recommended.filter((s) => s.ranked).length, ranked.length);
});

test("同题请求在并发和重复打开时共享，失败不缓存", async () => {
  let calls = 0;
  const load = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 25));
    return [1, 2];
  };
  const a = await Promise.all(Array.from({ length: 4 }, () => cachedReading("testpage", 6000, load)));
  assert.equal(calls, 1);
  assert.deepEqual(a[3], [1, 2]);
  await assert.rejects(
    cachedReading("failed", 6000, async () => {
      throw new Error();
    }),
  );
  assert.equal(await cachedReading("failed", 6000, async () => 42), 42);
});

test("额度预占按日持久化，低余量和并发到达上限时不回源", async (t) => {
  let remaining = 10,
    calls = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ Code: 0, Data: [{ APIID: "hot_list", RemainingQuota: remaining }] }),
  );
  const run = () =>
    withFreeQuota("hot_list", "fixture", async () => {
      calls++;
      return true;
    });
  await assert.rejects(run);
  assert.equal(calls, 0);
  remaining = 100;
  readingStore().prepare("INSERT INTO budget VALUES (?, 'hot_list', 55)").run(beijingDay());
  const batch = await Promise.allSettled(Array.from({ length: 8 }, run));
  assert.equal(batch.filter((x) => x.status === "fulfilled").length, 5);
  assert.equal(calls, 5);
  assert.equal(readingStore().prepare("SELECT SUM(calls) AS n FROM budget WHERE api='hot_list'").get()?.n, 60);
});

test("清理只删过期缓存、过期预占和七天前的任务记录", () => {
  const db = readingStore();
  const now = Date.now();
  db.prepare("INSERT OR REPLACE INTO cache VALUES ('prune-old',NULL,?,NULL)").run(now - 1000);
  db.prepare("INSERT OR REPLACE INTO cache VALUES ('prune-live',NULL,?,NULL)").run(now + 60000);
  db.prepare("INSERT OR REPLACE INTO pending VALUES ('prune-p-old','d','g',?)").run(now - 1000);
  db.prepare("INSERT OR REPLACE INTO pending VALUES ('prune-p-live','d','g',?)").run(now + 60000);
  const oldDay = new Date(now + 8 * 3600000 - 10 * 86400000).toISOString().slice(0, 10);
  db.prepare("INSERT OR REPLACE INTO jobs VALUES (?,'done',0)").run(oldDay + "/hot/0");
  db.prepare("INSERT OR REPLACE INTO jobs VALUES (?,'done',0)").run(beijingDay(now) + "/hot/0");
  const removed = pruneReadingStore(now);
  assert.equal(removed.cache, 1);
  assert.equal(removed.pending, 1);
  assert.equal(removed.jobs, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cache WHERE key='prune-live'").get()?.n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pending WHERE id='prune-p-live'").get()?.n, 1);
  db.prepare("DELETE FROM cache WHERE key='prune-live'").run();
  db.prepare("DELETE FROM pending WHERE id='prune-p-live'").run();
});
