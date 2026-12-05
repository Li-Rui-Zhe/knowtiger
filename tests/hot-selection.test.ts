import test from "node:test";
import assert from "node:assert/strict";
import { dailyHotPick, hotQuestion, pickAnswer } from "../scripts/hot-selection";
import { hotEdition, hotStories } from "../src/data/hot-edition";
import { HOT_LIST_SIZE, isFeedStory, sourceUrl } from "../src/data/feed-story";
import { discoveryInput } from "../src/lib/zhihu-discovery";
process.env.READING_DB = ":memory:";

test("热榜只配对同题署名回答，保留超过 JS 安全整数范围的来源 ID", () => {
  const id = "998000000000000777";
  const question = hotQuestion.parse({ title: "原问题", url: "https://www.zhihu.com/question/" + id, thumbnail_url: "https://pic1.zhimg.com/photo.jpg" });
  const answer = { Title:"原问题", Url: question.url + "/answer/997000000000000777?utm_medium=openapi_platform", ContentType: "Answer", AuthorName: "作者", VoteUpCount: 150, ContentText: "文章的摘要" };
  const pick = { rank: 6, question: question.title, questionUrl: question.url, cover: question.thumbnail_url };
  const picked = pickAnswer(pick, [answer, { ...answer, VoteUpCount: 160 }, { ...answer, AuthorName: "", VoteUpCount: 200 }, { ...answer, Url: answer.Url.replace(id, id.slice(0, -1)), VoteUpCount: 300 }]);
  assert.equal(picked?.votes, 160);
  assert.equal(picked?.answerUrl, answer.Url);
  assert.equal(pickAnswer(pick, [{ ...answer, VoteUpCount: null }]), null);
});

test("改题名、换榜位和无匹配均按当日问题 ID 复用，次日重新搜索", async () => {
  const questionUrl = "https://www.zhihu.com/question/998000000000000777";
  const original = { rank: 8, question: "原来的标题", questionUrl };
  const updated = { ...original, rank: 3, question: "更新后的标题" };
  let calls = 0;
  const lookup = async () => {
    calls++;
    return [{ Title: original.question, Url: questionUrl + "/answer/42", ContentType: "Answer",
      AuthorName: "作者", VoteUpCount: 123, ContentText: "真实摘要" }];
  };
  await dailyHotPick(original, lookup, "2026-11-23");
  const reused = await dailyHotPick(updated, lookup, "2026-11-23");
  assert.deepEqual([reused.rank, reused.question, "votes" in reused && reused.votes], [3, updated.question, 123]);
  assert.equal(calls, 1);
  const other = { ...updated, questionUrl: "https://www.zhihu.com/question/99" };
  assert.deepEqual(await dailyHotPick(other, lookup, "2026-11-23"), other);
  assert.deepEqual(await dailyHotPick(other, lookup, "2026-11-23"), other);
  assert.equal(calls, 2);
  await dailyHotPick(updated, lookup, "2026-11-24");
  assert.equal(calls, 3);
});

test("采集到的热榜回答可回读和分享，来源路径必须与回答一致", () => {
  assert.ok(hotEdition.length > 0 && hotEdition.length <= HOT_LIST_SIZE);
  for (const item of hotEdition) {
    assert.ok(isFeedStory(item));
    assert.equal(sourceUrl(item), item.hot?.answerUrl);
    assert.equal(isFeedStory({ ...item, hot: { ...item.hot, questionUrl: "https://example.org/wrong" } }), false);
  }
});

test("热榜可保留没有同题回答和封面的原始榜位", () => {
  const questionUrl = "https://www.zhihu.com/question/998000000000000777/";
  const input = hotQuestion.parse({ title: "原问题", url: questionUrl, thumbnail_url: null });
  const [question] = hotStories([{ rank: 2, question: input.title, questionUrl, cover: input.thumbnail_url }], "2026-11-21T07:36:20Z");
  assert.ok(isFeedStory(JSON.parse(JSON.stringify(question))));
  assert.equal(question.id, "q998000000000000777");
  assert.equal(question.hot?.rank, 2);
  assert.equal(question.hot?.votes, undefined);
  assert.equal(sourceUrl(question), questionUrl);
  assert.equal(isFeedStory({ ...question, id: "q123" }), false);
  assert.equal(isFeedStory({ ...question, hot: { ...question.hot, votes: 100 } }), false);
});

test("拒绝无效的接口参数，避免拼写错误仍触发业务调用", () => {
  for (const item of [{ kind: "hot", limit: 500 }, { kind: "answers", questionId: "0" }, { kind: "search", query: "科普", unknown: 1 }]) {
    assert.equal(discoveryInput.safeParse(item).success, false);
  }
});
