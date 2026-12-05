import test from "node:test";
import assert from "node:assert/strict";
import { isFeedStory, sourceUrl, workKey } from "../src/data/feed-story";
import { edition } from "../src/data/pick-edition";
import { quizEditionDay, quizShareDestination, readFeedPage, shareDestination } from "../src/lib/feed-presentation";
import { packStaticCatalog, readStaticCatalog, readStaticEdition, readStaticRecommendationPage, staticReading } from "../src/lib/static-edition";
import { catalogItem } from "../src/lib/reading-order";
import { rankedPresentation, rankedTopic, readingCovers } from "../src/data/recommended-edition";
import { loadStaticEdition, staticArchive, staticRecommendationPage, staticRecommendations } from "../src/components/reading-pages";

const story = edition[0];
test("推荐的地球兜底图只用于太空题材，其他文章使用可追溯的主题封面", () => {
  const ranked = {
    ...story, headline: "你见过哪些难忘的小事", image: "/encounter/earthrise.jpg", topic: "综合选读",
    ranked: { query: "测试", votes: 500, asOf: "2026-12-04T00:00:00Z", url: sourceUrl(story) },
  };
  const updated = rankedPresentation(ranked);
  assert.match(updated.image, /^\/picks\/(trail|garden|lodgings|memories|studio)\.webp$/);
  assert.equal(updated.photoUrl, edition.find(item => item.image === updated.image)?.photoUrl);
  assert.equal(rankedPresentation({ ...ranked, headline: "第一次看见月球是什么感受？" }).image, ranked.image);
});

test("按实际展示顺序为缺图文章换图，保留有来源的封面", () => {
  const hospital = edition.find(item => item.topic === "行医手记")!;
  const noImage = { ...hospital, id: "a21", image: "", photoCredit: "" };
  const theme = { ...hospital, id: "a22", photoCredit: "主题配图 · Unsplash" };
  const stories = [noImage, hospital, theme, { ...theme, id: "a23" }];
  for (const order of [stories, stories.slice(1), [...stories].reverse()]) {
    const display = readingCovers(order);
    for (const [index, cover] of display.entries()) {
      assert.equal(cover.id, order[index].id);
      assert.ok(cover.image);
      assert.notEqual(cover.image, display[index - 1]?.image);
      assert.equal(cover.photoUrl, edition.find(item => item.image === cover.image)?.photoUrl);
    }
    assert.equal(display[order.indexOf(hospital)], hospital);
  }
});

test("已有的通用兜底图进入更大的配图库", () => {
  const fallback = { ...story, topic: "综合选读", photoCredit: "主题配图 · Unsplash" };
  const display = readingCovers(Array.from({ length: 20 }, (_, index) => ({
    ...fallback, id: "a" + (100 + index), answerPath: `${100 + index}/answer/${100 + index}`,
  })));
  assert.equal(new Set(display.map(item => item.image)).size, 5);
});

test("分享根据阅读地址和文章来源生成可用链接", () => {
  const story = { ...edition[0], answerPath: "1001/answer/2001" };
  assert.match(shareDestination(edition[0], new URL("http://localhost:3000")), /demo-content\.html#p101$/);
  for (const host of ["127.0.0.1:3000", "localhost", "192.168.1.22", "172.20.125.107", "[::1]"]) {
    assert.equal(shareDestination(story, new URL("http://" + host)), sourceUrl(story));
  }
  const publicPage = new URL("https://reader.example.org/?q=old#p1");
  assert.equal(shareDestination(story, publicPage), publicPage.origin + "/#p" + story.id);
  assert.equal(shareDestination({ ...story, dailyDate: "20261120" }, publicPage), sourceUrl(story));
});

test("接受已有书架内容，排除破损记录和不可用的来源链接", () => {
  assert.ok(edition.every(isFeedStory));
  for (const change of [{ id: -1 }, { author: null }, { photoUrl: "javascript:void(0)" }, { headline: "" }, { dailyDate: "20260230" }]) {
    assert.equal(isFeedStory({ ...story, ...change }), false);
  }
});

test("续读响应必须含有效文章和单向游标，允许真实空页或结束", () => {
  assert.deepEqual(readFeedPage({ items: [], next: null }, "latest"), { items: [], next: null });
  const page = { items: [{ ...story, dailyDate: "20261119" }], next: "20261119" };
  assert.deepEqual(readFeedPage(page, "20261120"), page);
  for (const data of [{ ...page, items: [null] }, { ...page, next: "20261120" }, { ...page, next: "20261309" }, {}]) {
    assert.throws(() => readFeedPage(data, "20261120"));
  }
});

test("静态日报和推荐共同排除热榜上的问题，回答不同也视为同题", () => {
  const hot = {
    ...story, id: "q111", answerPath: undefined, author: "", avatar: "",
    hot: { rank: 1, questionUrl: "https://www.zhihu.com/question/111", asOf: "2026-11-21T00:00:00Z" },
  };
  const duplicate = { ...story, id: 10, answerPath: "111/answer/22", sourceCreatedAt: "2026-11-20T12:00:00Z" };
  const daily = { ...story, id: 11, answerPath: "111/answer/33", dailyDate: "20261121" };
  assert.deepEqual(staticReading([duplicate], [hot], [daily], []), { recommended: [], daily: [] });
  const snapshot = { publishedAt: "2026-11-21T00:00:00Z", hot: [hot], recommended: [duplicate], daily: [], withdrawn: [] };
  assert.equal(readStaticEdition(snapshot).recommended.length, 0);
  assert.deepEqual(readStaticEdition({ ...snapshot, recommendationFixed: true }).recommended, [duplicate]);
  assert.equal(readStaticEdition({ ...snapshot, recommendationFixed: true, withdrawn: [workKey(duplicate)] }).recommended.length, 0);
});

test("静态快照读取归档索引和题目，撤回后不返回对应题目", () => {
  const item = {
    work: workKey(story), setup: "情境", question: "后来他做了什么？",
    options: ["留下", "走开", "停住"], answer: 1, hint: "看他的反应", quote: "他转身走开了。",
  };
  const archive = "a".repeat(64);
  const snapshot = {
    publishedAt: "2026-11-21T00:00:00Z", archive, recommended: [], hot: [], daily: [],
    quizzes: [{ story, item }, { story, item: { ...item, answer: -1 } }], withdrawn: [],
  };
  const parsed = readStaticEdition(snapshot);
  assert.equal(parsed.archive, archive);
  assert.deepEqual(parsed.quizzes, [{ story, item }]);
  assert.deepEqual(readStaticEdition({ ...snapshot, withdrawn: [workKey(story)] }).quizzes, []);
  const tutorial = { ...story, excerpt: "我们在官网可以下载 ABBYY FineReader，打开软件后，单击【OCR编辑器】。" };
  assert.deepEqual(readStaticEdition({ ...snapshot, quizzes: [
    { story, item: { ...item, quote: "走了没多久就…" } }, { story: tutorial, item },
    { story, item: { ...item, question: "女朋友为什么停下了脚步？", quote: "我发现红布上有两个字。" } },
  ] }).quizzes, []);
});

test("压缩归档索引兼容旧格式，单题链接带期次和同题标识", () => {
  const rows = edition.slice(0, 3).map(card => ({ ...catalogItem(card), page: "a".repeat(64) }));
  assert.deepEqual(readStaticCatalog(rows), rows);
  assert.deepEqual(readStaticCatalog(packStaticCatalog(rows)), rows);
  assert.equal(quizEditionDay("2026-02-30"), undefined);
  assert.equal(quizShareDestination(story, new URL("https://reader.example.org/?ignored=1"), "2026-11-30"),
    "https://reader.example.org/?mode=quiz&day=2026-11-30#q" + workKey(story));
});

test("明确的知乎创作和课程关键词覆盖采集题材，模糊的专题保留原标签", () => {
  assert.equal(rankedTopic("在知乎如何赚盐粒,怎么更容易赚到盐粒?", "人文建筑"), "知乎创作");
  assert.equal(rankedTopic("高中物理受力分析搞不明白?", "科学与想象"), "教育");
  assert.equal(rankedTopic("你见过哪些难忘的小事", "综合选读"), "综合选读");
});

test("静态续读复用发布清单，旧索引丢失后读取新版本", async t => {
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { href: "https://reader.example.org/" } });
  t.after(() => {
    if (location) Object.defineProperty(globalThis, "location", location);
    else Reflect.deleteProperty(globalThis, "location");
  });
  const previousArchive = "a".repeat(64);
  const currentArchive = "b".repeat(64);
  const dailyArchive = "c".repeat(64);
  const firstPage = "e".repeat(64);
  const row = { ...catalogItem(story), page: "d".repeat(64) };
  const snapshot = { publishedAt: "2026-11-21T00:00:00Z", archivePacked: previousArchive,
    recommendationArchive: dailyArchive, recommendationNext: firstPage, recommended: [story], hot: [], daily: [], withdrawn: [] };
  const fetchMock = t.mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/latest.json")) {
      return Response.json(options?.cache === "no-cache" ? { ...snapshot, archivePacked: currentArchive } : snapshot);
    }
    if (path.endsWith(previousArchive + ".json")) return new Response(null, { status: 404 });
    if (path.endsWith(firstPage + ".json")) return Response.json({ items: [story], next: null });
    assert.ok(path.endsWith(currentArchive + ".json") || path.endsWith(dailyArchive + ".json"));
    return Response.json(packStaticCatalog([row]));
  });

  const [opening, same] = await Promise.all([loadStaticEdition(), loadStaticEdition()]);
  assert.equal(opening, same);
  assert.equal(await loadStaticEdition(), opening);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(opening.recommendationNext, firstPage);
  assert.deepEqual(await staticRecommendationPage(firstPage, new AbortController().signal), { items: [story], next: null });
  assert.deepEqual(await staticRecommendations(opening, new AbortController().signal), [row]);
  assert.deepEqual(await staticArchive(), [row]);
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url, options] }) =>
    [new URL(url instanceof Request ? url.url : url).pathname.split("/").at(-1), options?.cache]), [
    ["latest.json", "default"], [firstPage + ".json", "default"], [dailyArchive + ".json", "default"], [previousArchive + ".json", undefined],
    ["latest.json", "no-cache"], [currentArchive + ".json", undefined],
  ]);
});

test("推荐分页只接受小批文章和合法的下一页地址", () => {
  assert.deepEqual(readStaticRecommendationPage({ items: [story], next: null }), { items: [story], next: null });
  for (const page of [{ items: [], next: null }, { items: [story], next: "../latest" }, { items: new Array(13).fill(story), next: null }]) {
    assert.throws(() => readStaticRecommendationPage(page), /推荐分页无效/);
  }
});
