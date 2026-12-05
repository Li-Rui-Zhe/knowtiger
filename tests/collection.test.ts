import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../src/app/api/collection/route";
import { workKey } from "../src/data/feed-story";
import { liveEditions, stageEdition } from "../src/lib/reading-editions";
import { PAGE_SIZE, type CatalogItem } from "../src/lib/reading-order";
import { readingStore } from "../src/lib/reading-store";

process.env.READING_DB = ":memory:";

test("首屏索引有上限，归档搜索可翻页并排除已撤回篇目", async () => {
  const base = liveEditions().recommended.find(story => story.ranked && story.answerPath)!;
  const stories = Array.from({ length: 90 }, (_, i) => {
    const answerPath = `${40000 + i}/answer/${50000 + i}`;
    return {
      ...base, id: "a" + (50000 + i), answerPath, headline: `检索样本 ${i}`,
      sourceCreatedAt: "2026-11-01T00:00:00Z",
      ranked: { ...base.ranked!, votes: 1000 + i, url: "https://www.zhihu.com/question/" + answerPath },
    };
  });
  stageEdition("recommended", stories, true);
  readingStore().prepare("INSERT INTO withdrawn VALUES (?)").run(workKey(stories[0]));
  readingStore().prepare("UPDATE recommendation_releases SET first_day=? WHERE work=?")
    .run("2026-11-01", workKey(stories[1]));
  const request = (params: URLSearchParams) => GET(new Request("http://localhost/api/collection?" + params));
  const opening = await (await request(new URLSearchParams({ index: "opening" }))).json() as CatalogItem[];
  assert.equal(opening.length, PAGE_SIZE * 6);
  assert.ok(opening.every(item => item.work !== workKey(stories[1])));
  const pages = [];
  for (const offset of [0, 24, 48, 72]) {
    const page = await (await request(new URLSearchParams({ q: "检索样本", offset: String(offset) }))).json();
    assert.equal(page.more, offset < 72);
    pages.push(...page.items as CatalogItem[]);
  }
  assert.equal(pages.length, stories.length - 1);
  assert.equal(new Set(pages.map(item => item.id)).size, pages.length);
  assert.ok(pages.every(item => item.work !== workKey(stories[0])));
  assert.ok(pages.some(item => item.work === workKey(stories[1])));
  assert.equal((await request(new URLSearchParams({ q: "检索样本", offset: "-1" }))).status, 400);
});

test("完整标题优先，翻页固定结果并及时排除已撤回内容", async () => {
  const base = liveEditions().recommended.find(story => story.ranked && story.answerPath)!;
  function story(i: number, headline: string, topic = "测试题材") {
    const answerPath = `${60000 + i}/answer/${70000 + i}`;
    return { ...base, id: "a" + (70000 + i), answerPath, headline, topic,
      ranked: { ...base.ranked!, votes: 4000 - i, url: "https://www.zhihu.com/question/" + answerPath } };
  }
  const exact = story(25, "银杏夜谈？");
  const originals = Array.from({ length: 25 }, (_, i) => story(i, `关于银杏夜谈的补充 ${i}`));
  stageEdition("recommended", [...originals, exact, story(29, "银杏夜谈的建筑", "另一题材")], true);
  const request = (params: Record<string, string>) => GET(new Request("http://localhost/api/collection?" + new URLSearchParams(params)));
  const criteria = { q: "银杏夜谈", topic: "测试题材" };
  const first = await (await request(criteria)).json();
  assert.equal(first.items[0].id, exact.id);
  assert.equal(first.items.length, 24);
  assert.ok(first.snapshot && first.more);

  const inserted = story(28, "银杏夜谈");
  stageEdition("recommended", [inserted], true);
  const db = readingStore();
  db.prepare("INSERT INTO withdrawn VALUES(?)").run(workKey(originals[24]));
  const second = await (await request({ ...criteria, offset: "24", snapshot: first.snapshot })).json();
  assert.deepEqual(second.items.map((item: CatalogItem) => item.id), [originals[23].id]);
  assert.equal(second.more, false);
  assert.equal((await request({ ...criteria, snapshot: "expired" })).status, 409);

  const fresh = await (await request(criteria)).json();
  assert.ok(fresh.items.some((item: CatalogItem) => item.id === inserted.id));
  assert.equal((await (await request({ ids: originals[24].id })).json()).length, 0);
  db.prepare("DELETE FROM withdrawn WHERE id=?").run(workKey(originals[24]));
  assert.equal((await (await request({ ids: originals[24].id })).json()).length, 1);
});
