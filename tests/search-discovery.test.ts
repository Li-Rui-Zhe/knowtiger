import test from "node:test";
import assert from "node:assert/strict";
import { collectSearchBatch, discoveryQueries, frontierTitle, queryFor, SEARCH_TARGET, searchPace, searchSuccesses } from "../scripts/search-discovery";
import { beijingDay, readingStore, withFreeQuota } from "../src/lib/reading-store";
import { rankedSearchUrl, recentSearchUrl } from "../src/lib/zhihu-ranked-search";

process.env.READING_DB = ":memory:";
test("检索组合足够覆盖全天目标，按北京时间分批，在午夜重新计算进度", () => {
  const unique = new Set(discoveryQueries.map(q => rankedSearchUrl(q.query, q.range).search));
  assert.equal(unique.size, discoveryQueries.length);
  assert.ok(unique.size >= SEARCH_TARGET);
  assert.equal(new Set(discoveryQueries.slice(0, 6).map(q => q.topic)).size, 6);
  assert.equal(searchPace(Date.parse("2026-11-23T23:15:00+08:00")), SEARCH_TARGET);
  assert.equal(searchPace(Date.parse("2026-11-24T00:00:00+08:00")), Math.ceil(SEARCH_TARGET / (23 * 60)));
  const start = Date.parse("2026-10-26T00:00:00+08:00") / 1000;
  const end = Date.parse("2026-11-24T23:59:59+08:00") / 1000;
  assert.equal(recentSearchUrl("天文", "2026-11-24").searchParams.get("SortBy"), `CreateTime:none:(${start},${end})`);
  const weekStart = Date.parse("2026-11-18T00:00:00+08:00") / 1000;
  assert.equal(recentSearchUrl("天文", "2026-11-24", 7).searchParams.get("SortBy"), `CreateTime:none:(${weekStart},${end})`);
});

test("为近期内容、猜后续和标题扩展分配独立搜索位，跳过广告和过时热点词", () => {
  const day = "2026-11-26";
  const db = readingStore();
  db.prepare("INSERT INTO query_frontier(query,added,used) VALUES(?,?,0)").run("有一次我在火车站遇到的误会", day);
  const requests = Array.from({ length: 10 }, (_, cursor) => queryFor(day, cursor));
  assert.equal(requests.filter(request => request.band === "week" && request.floor === 30).length, 3);
  assert.equal(requests.filter(request => request.band === "recent" && request.floor === 30).length, 2);
  assert.equal(new Set(requests.filter(request => request.band === "week" || request.band === "recent").map(request => request.query)).size, 5);
  assert.equal(requests.filter(request => request.band === "quiz").length, 2);
  assert.equal(requests.filter(request => request.band === "frontier").length, 1);
  assert.equal(requests.filter(request => typeof request.band === "number").length, 2);
  assert.equal(frontierTitle("突发！今天的重磅消息终于来了"), null);
  assert.equal(frontierTitle("看完这篇立刻领券下单"), null);
  assert.equal(frontierTitle("有一次我在火车站遇到的误会"), "有一次我在火车站遇到的误会");
});

test("双 worker 合并采集，达到成功目标即停，失败留待恢复，候选跨日去重且不自动发布", async t => {
  const start = Date.parse("2026-11-23T23:00:00+08:00");
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const db = readingStore();
  db.prepare("INSERT INTO totals VALUES (?,?,?)").run(beijingDay(), "search_success", SEARCH_TARGET - 2);
  let reject = true;
  let live = 0;
  let officialUsed = SEARCH_TARGET - 1;
  const episode = "那天我在车站遇到一个困难，没想到陌生人先拿出自己的票，后来我决定留下来等下一班车。";
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    if (input.pathname.endsWith("/quota")) return Response.json({ Code: 0, Data: [{ APIID: "zhihu_search", TotalUsed: officialUsed, RemainingQuota: 5000 - officialUsed }] });
    live++;
    if (reject) return Response.json({ Code: 30001 });
    return Response.json({ Code: 0, Data: { Items: [
      { Title: "测试篇目", Url: "https://www.zhihu.com/question/123/answer/456", ContentType: "Answer", AuthorName: "作者",
        VoteUpCount: 25000, CreateTime: Date.parse("2026-11-22T12:00:00Z") / 1000, ContentText: episode.repeat(9) },
    ] } });
  });
  await assert.rejects(collectSearchBatch("fixture"));
  assert.equal(searchSuccesses(), SEARCH_TARGET - 2);
  assert.equal(db.prepare("SELECT cursor FROM search_discovery").get()?.cursor, 0);
  reject = false;
  await collectSearchBatch("fixture");
  assert.equal(live, 1);
  t.mock.timers.setTime(start + 300001);
  await Promise.all([collectSearchBatch("fixture"), collectSearchBatch("fixture")]);
  assert.equal(live, 3);
  assert.equal(searchSuccesses(), SEARCH_TARGET);
  await collectSearchBatch("fixture");
  assert.equal(live, 3);
  t.mock.timers.setTime(start + 600002);
  await collectSearchBatch("fixture");
  assert.equal(live, 4);
  officialUsed = SEARCH_TARGET;
  t.mock.timers.setTime(start + 900003);
  await collectSearchBatch("fixture");
  assert.equal(live, 4);
  assert.equal(db.prepare("SELECT total FROM totals WHERE metric='search_official_used'").get()?.total, SEARCH_TARGET);
  t.mock.timers.setTime(Date.parse("2026-11-24T00:00:00+08:00"));
  await collectSearchBatch("fixture");
  assert.equal(searchSuccesses(), Math.ceil(SEARCH_TARGET / (23 * 60)));
  assert.equal(db.prepare("SELECT cursor FROM search_discovery").get()?.cursor, 3 + Math.ceil(SEARCH_TARGET / (23 * 60)));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM search_candidates").get()?.n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM published").get()?.n, 0);
  assert.equal(db.prepare("SELECT SUM(calls) AS n FROM query_stats").get()?.n, 3 + Math.ceil(SEARCH_TARGET / (23 * 60)));
  assert.equal(db.prepare("SELECT SUM(fresh) AS n FROM query_stats").get()?.n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM discovery_origin").get()?.n, 1);
  const candidate = JSON.parse(String(db.prepare("SELECT story FROM search_candidates").get()?.story));
  assert.equal(candidate.ranked.quizCandidate, true);
  assert.ok(candidate.excerpt.length > 240);
  db.prepare("UPDATE budget SET calls=? WHERE day=? AND api='zhihu_search'").run(SEARCH_TARGET - 1, beijingDay());
  await withFreeQuota("zhihu_search", "fixture", async () => true);
  await assert.rejects(withFreeQuota("zhihu_search", "fixture", async () => true));
});

test("额度不足时保留前沿搜索词，成功后才标记已用", async t => {
  const start = Date.parse("2026-11-25T00:00:00+08:00");
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const db = readingStore();
  const query = "失败后仍可继续搜索";
  db.prepare("UPDATE search_discovery SET cursor=5,resume_at=0").run();
  db.prepare("UPDATE query_frontier SET used=1").run();
  db.prepare("INSERT INTO query_frontier(query,added,used) VALUES(?,?,0)").run(query, beijingDay());
  db.prepare("INSERT INTO totals VALUES(?, 'search_success', ?)").run(beijingDay(), searchPace(start) - 1);
  let remaining = 10;
  const queries: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.pathname.endsWith("/quota")) return Response.json({ Code: 0, Data: [{ APIID: "zhihu_search", RemainingQuota: remaining }] });
    queries.push(url.searchParams.get("Query"));
    return Response.json({ Code: 0, Data: { Items: [] } });
  });
  await assert.rejects(collectSearchBatch("fixture"));
  assert.deepEqual(queries, []);
  assert.equal(db.prepare("SELECT used FROM query_frontier WHERE query=?").get(query)?.used, 0);
  remaining = 200;
  db.prepare("UPDATE search_discovery SET resume_at=0").run();
  await collectSearchBatch("fixture");
  assert.deepEqual(queries, [query]);
  assert.equal(db.prepare("SELECT used FROM query_frontier WHERE query=?").get(query)?.used, 1);
});
