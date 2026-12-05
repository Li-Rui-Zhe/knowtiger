import assert from "node:assert/strict";
import test from "node:test";
import { catalogItem, dailyOrder, eligibleForRecommendation, localDay, orderRecommendationStories, readingInterests } from "../src/lib/reading-order";
import { edition } from "../src/data/pick-edition";
import { hasSeenWork, migrateSeenIds } from "../src/components/seen-works";
import { hotEdition } from "../src/data/hot-edition";
import { articleDate, HOT_TOPIC, workKey } from "../src/data/feed-story";
import { liveEditions, publishEdition, releasedStories, stageEdition } from "../src/lib/reading-editions";
import { readingStore } from "../src/lib/reading-store";
process.env.READING_DB = ":memory:";

test("推荐按原文时间降序，同一天按时分排序，采集时间不参与", () => {
  const earlier = { ...edition[0], sourceCreatedAt: "2026-11-23T19:10:00+08:00" };
  const later = { ...edition[1], sourceCreatedAt: "2026-11-23T12:40:00Z" };
  const unknown = hotEdition[0];
  assert.deepEqual(orderRecommendationStories([earlier, unknown, later]), [later, earlier, unknown]);
});

test("旧版已读卡片在迁移当日缺席，重新发布后仍排除同题的所有回答", () => {
  const lifting = edition.find(story => String(story.id) === "102")!;
  const item = catalogItem(lifting);
  assert.equal(hasSeenWork(item.work), false);
  migrateSeenIds([lifting.id], new Map());
  migrateSeenIds([], new Map([[item.id, item]]));
  assert.equal(hasSeenWork(item.work), true);
  assert.equal(hasSeenWork(workKey({ ...lifting, answerPath: "998000000000000102/answer/2" })), true);
  assert.equal(hasSeenWork("q998000000000000105"), false);
});

test("原文发布不限年份，日报保留 120 天，采集与导入不参与推荐", () => {
  const lifting = releasedStories().find(story => story.id === 102)!;
  const item = catalogItem(lifting);
  assert.equal(eligibleForRecommendation({ ...item, date: "原文发布 2020-01-01" }, "2026-11-24"), true);
  assert.equal(eligibleForRecommendation({ ...item, date: "原文发布 2026-11-25" }, "2026-11-24"), false);
  assert.equal(eligibleForRecommendation({ ...item, date: "日报刊登 2026-11-01" }, "2026-11-24"), true);
  assert.equal(eligibleForRecommendation({ ...item, date: "日报刊登 2026-06-01" }, "2026-11-24"), false);
  for (const date of ["采集 2026-11-24", "导入 2026-11-23"]) {
    assert.equal(eligibleForRecommendation({ ...item, date }, "2026-11-24"), false, date);
  }
});

test("迁移只承认实际发布的快照，挑选、换期和撤回不混入草稿", () => {
  const published = liveEditions().recommended.find(i => i.ranked)!;
  const make = (id: string) => ({ ...published, id: "z" + id, answerPath: undefined, ranked: { ...published.ranked!, url: "https://zhuanlan.zhihu.com/p/" + id } });
  const [one,two,three] = ["1234","2345","3456"].map(make);
  const version = stageEdition("recommended",[one,two,three]);
  publishEdition(version,[one.id]);
  publishEdition(version,[two.id]);
  assert.ok(releasedStories().some(s => s.id === one.id));
  assert.ok(releasedStories().some(s => s.id === two.id));
  assert.ok(!releasedStories().some(s => s.id === three.id));
  readingStore().prepare("INSERT INTO withdrawn VALUES(?)").run(one.id);
  assert.ok(!releasedStories().some(s => s.id === one.id));
});

test("本期榜上只有问题也排除已发布的同题回答", () => {
  const story = edition[0];
  const work = workKey(story);
  const questionUrl = "https://www.zhihu.com/question/" + work.slice(1);
  const question = { ...story, id: work, answerPath: undefined,
    hot: { rank: 10, questionUrl, asOf: "2026-11-24T00:00:00Z" } };
  const live = { ...liveEditions(), recommended: [story, edition[1]], hot: [question] };
  const pool = releasedStories(live, []);
  assert.ok(pool.some(row => row.id === edition[1].id));
  assert.ok(pool.every(row => workKey(row) !== work && !row.hot));
});

test("日期按真实来源区分，编辑样例带有模拟日报刊期", () => {
  assert.ok(edition.length > 0);
  for (const s of edition) assert.match(catalogItem(s).date,/^日报刊登 \d{4}-\d{2}-\d{2}$/);
  assert.equal(articleDate(hotEdition[0])!.label,"采集");
  assert.deepEqual(articleDate({ ...hotEdition[0],sourceCreatedAt:"2023-01-01T16:15:00Z" }), { label:"原文发布",day:"2023-01-02" });
});

test("同设备同日生成稳定顺序，次日避开前十且同题去重", () => {
  const items = Array.from({ length: 25 }, (_, i) => ({ ...edition[i % edition.length], answerPath: (2000 + i) + "/answer/3" })).map(story => ({ ...catalogItem(story), date: "原文发布 2026-11-22" }));
  assert.equal(localDay(Date.parse("2026-11-23T16:00:00Z")),"2026-11-24");
  const rank = (seed: string, prev = new Set<string>()) =>
    dailyOrder([...items,items[0]],seed,new Set(),prev,new Set(["家庭记忆"]), "2026-11-24").map(i => i.work);
  const first = rank("user/23");
  assert.deepEqual(first,rank("user/23"));
  const old = new Set(first.slice(0,10));
  assert.ok(rank("user/24",old).slice(0,10).filter(id => old.has(id)).length <= 2);
  assert.equal(first.length,new Set(items.map(i => i.work)).size);
  assert.equal(workKey(edition[0]),"q"+edition[0].answerPath.split("/")[0]);
});

test("热榜卡片始终留在热榜频道，精选耗尽时也不回填", () => {
  const make = (id: string, topic: string) => ({
    ...catalogItem(edition[0]), id, work: id, topic, date: "原文发布 2026-11-23",
  });
  const hot = Array.from({length: 6}, (_, i) => make("hot" + i, HOT_TOPIC));
  const picks = Array.from({length: 20}, (_, i) => make("pick" + i, "题材" + i));
  const order = (seen: Set<string>) => dailyOrder([...hot, ...picks], "spacing", seen, new Set(), new Set(), "2026-11-24");
  const first = order(new Set());
  assert.equal(first.length, picks.length);
  assert.ok(first.every(item => item.topic !== HOT_TOPIC));
  assert.deepEqual(order(new Set(picks.map(pick => pick.work))), []);
});

test("首次喜欢或收藏立即建立兴趣，原文需打开同题材两部不同作品，频道标签不参与", () => {
  const story = { ...edition[0], topic: "历史" };
  const work = workKey(story);
  assert.deepEqual([...readingInterests([story], {})], ["历史"]);
  assert.equal(readingInterests([], { [work]: "历史" }).size, 0);
  assert.deepEqual([...readingInterests([story], { another: "历史" })], ["历史"]);
  assert.deepEqual([...readingInterests([], { one: "历史", two: "历史" })], ["历史"]);
  assert.equal(readingInterests(hotEdition, { a: HOT_TOPIC, b: "作者连载", c: "日报选读" }).size, 0);
});

test("反馈只重排未读候选，可提早选入后续页的同题材，同时保留其他题材和探索位置", () => {
  const make = (id: string, topic: string) => ({
    ...catalogItem(edition[0]), id, work: id, author: id, topic, date: "原文发布 2026-11-23",
  });
  const pool = Array.from({ length: 80 }, (_, i) => make("item" + i, "题材" + i));
  const rank = (items: typeof pool, prefix: typeof pool, focus?: string) => dailyOrder(
    items, "feedback", new Set(), new Set(), new Set(focus ? [focus] : []), "2026-11-24", Infinity, { prefix, focus });
  const original = rank(pool, []);
  const match = original.at(-1)!;
  const prefix = [make("read", match.topic), ...original.slice(0, 3)];
  const after = rank([...pool, ...prefix], prefix, match.topic);
  // The fifth position is reserved for exploration. The next position can use the new signal.
  assert.notEqual(after[0].work, match.work);
  assert.equal(after[1].work, match.work);
  assert.equal(new Set(after.map(item => item.work)).size, pool.length - 3);
  assert.ok(!after.some(item => prefix.some(read => read.work === item.work)));
  assert.deepEqual(rank(pool, prefix), rank(after, prefix));
});

test("近七天优先于本月高赞和兴趣，库存耗尽不会回填已读或采集日期", () => {
  const row = (id: string, date: string, votes = 1) => ({ ...catalogItem(edition[0]), id, work: id, date, votes });
  const week = row("week", "日报刊登 2026-11-18");
  const month = { ...row("month", "原文发布 2026-11-17", 999999), topic: "偏好题材" };
  const unknown = row("unknown", "采集 2026-11-24");
  const expired = row("expired", "采集 2023-04-01", 999999);
  const copies = [ { ...expired, work: week.work }, { ...month, work: week.work } ];
  const order = (seen: Set<string>) => dailyOrder([...copies, unknown, expired, month, week], "test", seen,
    new Set([week.work]), new Set([month.topic]), "2026-11-24", Infinity, { focus: month.topic });
  assert.deepEqual(order(new Set()).map(i => i.id), [week.id, month.id]);
  assert.deepEqual(order(new Set([week.work])).map(i => i.id), [month.id]);
  assert.deepEqual(order(new Set([week.work, month.work])), []);
});

test("每日精选可提前准备，只发布一次，发布前再次排除撤回的作品", async () => {
  const { recommendationShortlist } = await import("../scripts/recommendation-shortlist");
  const { fixedRecommendationsOn, prepareDailySelection, publishDailySelection, recommendationsPublishedOn } = await import("../src/lib/reading-editions");
  const db = readingStore();
  const base = releasedStories().find(s => s.ranked)!;
  const make = (n: number, votes = 3000) => ({ ...base, id: "z" + n, sourceCreatedAt: "2026-11-22T12:00:00Z",
    answerPath: undefined, ranked: { ...base.ranked!, votes, url: "https://zhuanlan.zhihu.com/p/" + n } });
  const candidates = [make(8001), { ...make(8002, 99), sourceCreatedAt: "2026-09-01" }, make(8003), { ...make(8004, 100000), sourceCreatedAt: "2030-01-01" },
    { ...make(8005), sourceCreatedAt: undefined }, make(8006), base];
  db.prepare("INSERT INTO withdrawn VALUES(?)").run("z8003");
  const day = "2026-11-24";
  const select = () => recommendationShortlist(day, candidates);
  assert.equal(publishDailySelection(day, () => []), null);

  const original = prepareDailySelection(day, () => select().slice(0, 1))!;
  assert.equal(original.added, 1);
  const plan = prepareDailySelection(day, select, true)!;
  assert.equal(plan.added, 2);
  assert.notEqual(plan.version, original.version);
  assert.deepEqual(prepareDailySelection(day, () => { throw Error("不应重复准备"); }), { version: plan.version, added: 0 });
  assert.equal(fixedRecommendationsOn(day), undefined);
  assert.ok(!releasedStories().some(story => story.id === "z8001"));

  db.prepare("INSERT INTO withdrawn VALUES(?)").run("z8006");
  const release = publishDailySelection(day, () => { throw Error("应复用提前准备的版本"); })!;
  assert.equal(release.added, 1);
  assert.deepEqual(publishDailySelection(day, () => { throw Error("不应重复选题"); }), { version: release.version, added: 0 });
  assert.deepEqual(prepareDailySelection(day, () => { throw Error("不应覆盖已发布版本"); }, true), { version: release.version, added: 0 });
  assert.deepEqual(recommendationsPublishedOn(day), new Set(["z8001"]));
  assert.deepEqual(fixedRecommendationsOn(day)?.map(story => story.id), ["z8001"]);
  assert.ok(releasedStories().some(story => story.id === "z8001"));
  assert.ok(!releasedStories().some(story => story.id === "z8006"));
  assert.equal(db.prepare("SELECT version FROM published WHERE channel='recommended'").get()?.version, release.version);
});

test("近期的低赞文章优先进推荐，入选后按发布时间排序", async () => {
  const { recommendationShortlist } = await import("../scripts/recommendation-shortlist");
  const base = releasedStories().find(story => story.ranked)!;
  const excerpt = "那天我在车站等人，没想到朋友拿出另一张车票。我本来准备先离开，听完他的解释又决定留下。";
  const make = (id: number, date: string, votes: number, quiz = false) => ({
    ...base, id: "z" + id, answerPath: undefined, sourceCreatedAt: date, excerpt: excerpt.repeat(3),
    ranked: { ...base.ranked!, url: "https://zhuanlan.zhihu.com/p/" + id, votes, quizCandidate: quiz ? true as const : undefined },
  });
  const recent = make(9001, "2026-11-20", 35);
  const old = make(9002, "2020-04-03", 20000);
  const oldLow = make(9003, "2020-04-03", 35);
  const quiz = make(9004, "2025-09-12", 130, true);
  const shortlist = recommendationShortlist("2026-11-24", [old, oldLow, quiz, recent]);
  assert.deepEqual(shortlist.map(story => story.id), [recent.id, quiz.id, old.id]);

  const fresh = [make(9005, "2026-11-22", 31, true), make(9006, "2026-11-23", 31, true),
    make(9007, "2026-11-24", 31, true), make(9008, "2026-11-01", 9000), make(9009, "2026-11-02", 5000)];
  const classics = Array.from({ length: 12 }, (_, index) => make(9100 + index, "2020-01-01", 9000));
  const opening = recommendationShortlist("2026-11-24", [recent, quiz, ...fresh, ...classics]).slice(0, 12);
  assert.deepEqual(opening.slice(0, 7).map(story => story.id),
    [fresh[2], fresh[1], fresh[0], recent, fresh[4], fresh[3], quiz].map(story => story.id));

  const { fixedRecommendationsOn, prepareDailySelection, publishDailySelection } = await import("../src/lib/reading-editions");
  const day = "2026-11-25";
  const thinOpening = [...classics, ...fresh, recent];
  const revised = [...fresh, recent, ...classics];
  const prepared = prepareDailySelection(day, () => thinOpening)!;
  const published = publishDailySelection(day, () => revised)!;
  assert.equal(published.added, prepared.added);
  assert.notEqual(published.version, prepared.version);
  assert.deepEqual(fixedRecommendationsOn(day)?.slice(0, 4).map(story => story.id),
    revised.slice(0, 4).map(story => story.id));
});

test("连续有效曝光分别计数，重发幂等，快速打开全文保留打开事件",async () => {
  const { POST } = await import("../src/app/api/reading/events/route");
  const post = (data: object) => POST(new Request("http://localhost/api/reading/events",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)}));
  const session = "a".repeat(32);
  const base = {session, story:"z8001",event:"impression",visit:"b".repeat(32),ordinal:1,repeated:0};
  assert.equal((await post(base)).status,204);
  assert.equal((await post(base)).status,204);
  assert.equal((await post({...base,ordinal:2,repeated:1,repeatVersion:2})).status,204);
  const row = readingStore().prepare("SELECT count(*) AS n,sum(repeated) AS repeats FROM recommendation_impressions").get()!;
  assert.equal(row.n,2); assert.equal(row.repeats,1);
  assert.deepEqual(readingStore().prepare("SELECT repeat_version FROM recommendation_impressions ORDER BY ordinal").all()
    .map(impression => impression.repeat_version), [1, 2]);
  assert.equal((await post({session, story:"z8001",event:"open",position:1})).status,204);
  assert.ok(readingStore().prepare("SELECT 1 FROM events WHERE session=? AND event='open'").get(session));
});
