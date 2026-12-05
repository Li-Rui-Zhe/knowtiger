import assert from "node:assert/strict";
import test from "node:test";
import { discover } from "../src/lib/zhihu-discovery";
import { edition } from "../src/data/pick-edition";
import { existsSync } from "node:fs";
import { POST } from "../src/app/api/zhihu/route";

process.env.READING_DB = ":memory:";

test("每篇选读样例都有出处字段、本地插画和头像", () => {
  assert.equal(new Set(edition.map(s => s.id)).size, edition.length);
  for (const story of edition) {
    assert.match(story.answerPath, /^\d+\/answer\/\d+$/);
    assert.ok(story.author && story.excerpt && story.photoCredit && story.opening && story.reveal && story.topic);
    assert.ok(existsSync("public" + story.image));
    assert.ok(existsSync("public" + story.avatar));
    assert.equal(new URL(story.photoUrl).protocol, "https:");
  }
});

test("无凭证使用带模拟采集时间的示例榜单，实时失败不会返回快照", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ Code: 20001 }));
  const archive = await discover({ kind: "hot" }, undefined);
  assert.equal(archive.mode, "archive");
  assert.ok(archive.items.length && Number.isFinite(Date.parse(archive.asOf!)));
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(discover({ kind: "hot" }, "test"), /凭证/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("按赞同数排序并保留知乎返回的来源参数", async t => {
  t.mock.method(globalThis,"fetch",async (input: URL, init: RequestInit) => {
    assert.equal(input.pathname, "/api/v1/content/zhihu_search");
    assert.equal(input.searchParams.get("SortBy"), "VoteUpCount:desc");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test");
    assert.match(new Headers(init.headers).get("X-Request-Timestamp")!, /^\d{10}$/);
    return Response.json({ Code: 0, Data: { Items: [{ Title:"题", Url:"https://www.zhihu.com/question/1/answer/2?utm_source=official", ContentText:"内容", AuthorName:"答主", VoteUpCount:0 }] } });
  });
  const data = await discover({ kind:"search", query:"书" }, "test");
  assert.equal(data.items[0].meta,"答主 · 0 赞同");
  assert.match(data.items[0].url,/utm_source=official/);
});

test("同题回答按服务返回的偏移量翻页，允许过滤后空页", async t => {
  t.mock.method(globalThis,"fetch",async (input: URL) => {
    assert.equal(input.searchParams.get("QuestionUrl"),"https://www.zhihu.com/question/123");
    assert.equal(input.searchParams.get("Offset"),"10");
    return Response.json({ Code:0, Data:{ Items:[], Paging:{ IsEnd:false, NextOffset:23 } } });
  });
  const data = await discover({ kind:"answers", questionId:"123", offset:10 }, "test");
  assert.equal(data.nextOffset,23);
  assert.deepEqual(data.items,[]);
});

test("实时接口校验来源和参数，缓存相同请求并按接口分别限额", async t => {
  const prior = process.env.ZHIHU_ACCESS_SECRET;
  process.env.ZHIHU_ACCESS_SECRET = "fixture";
  t.after(() => {
    if (prior === undefined) delete process.env.ZHIHU_ACCESS_SECRET;
    else process.env.ZHIHU_ACCESS_SECRET = prior;
  });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.pathname.endsWith("/quota")) {
      const group = url.searchParams.get("APIIDs");
      return Response.json({ Code: 0, Data: [{ APIID: group, RemainingQuota: group === "hot_list" ? 10 : 100 }] });
    }
    calls.push(url.pathname);
    if (url.pathname.endsWith("/zhihu_search")) return Response.json({ Code: 0, Data: { Items: [] } });
    return Response.json({ Code: 90001 });
  });
  const post = (body: object, origin = "https://site.example.org") => POST(new Request("https://site.example.org/api/zhihu", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  const search = { kind: "search", query: "联调" };
  assert.equal((await post(search, "https://other.example.org")).status, 403);
  assert.equal((await post({ kind: "answers", questionId: "bad" })).status, 400);
  assert.equal((await post({ kind: "hot" })).status, 429);
  assert.deepEqual(await (await post(search)).json(), { mode: "live", items: [] });
  assert.equal((await post(search)).status, 200);
  assert.equal((await post({ kind: "answers", questionId: "123" })).status, 502);
  assert.deepEqual(calls, ["/api/v1/content/zhihu_search", "/api/v1/content/question_answers"]);
});
