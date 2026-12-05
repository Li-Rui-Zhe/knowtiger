import assert from "node:assert/strict";
import test from "node:test";
import { creatorIdentity, isBody } from "../src/data/creator-content";
import { articleDate } from "../src/data/feed-story";
import { readBody, importAllCreations, importCreation } from "../src/lib/creator-import";
import { creatorSeries, liveEditions, publishEdition, releasedStories } from "../src/lib/reading-editions";
import { catalogItem } from "../src/lib/reading-order";
import { readStaticEdition } from "../src/lib/static-edition";
import { recommendationShortlist } from "../scripts/recommendation-shortlist";
import { readingStore } from "../src/lib/reading-store";
import { GET } from "../src/app/api/creator/route";
process.env.READING_DB = ":memory:";

test("只接受官方作品链接，正文保留段落与安全图片", () => {
  for (const path of ["answer/9234567890123456789","question/1/answer/2","p/3","pin/4","zvideo/5"])
    assert.ok(creatorIdentity("https://www.zhihu.com/"+path));
  for (const link of ["https://www.zhihu.com.evil.org/p/2","https://foo@www.zhihu.com/answer/3","https://www.zhihu.com/question/3","https://www.zhihu.com/question/1/zvideo/2"])
    assert.equal(creatorIdentity(link),null);
  const blocks = readBody('<p>第一&lt;段<br>第二行</p><script>忽略</script><img src="https://pic1.zhimg.com/a.jpg" alt="图"><p>第二段</p>');
  assert.deepEqual(blocks,[{text:"第一<段\n第二行"},{image:"https://pic1.zhimg.com/a.jpg",alt:"图"},{text:"第二段"}]);
  assert.ok(isBody(blocks));
  assert.deepEqual(readBody('<iframe src="https://example.org"></iframe>'),[]);
});

test("本人作品翻完清单，空中间页按游标继续，发布和撤回控制正文可见性",async t => {
  let badToken = false;
  const offsets: string[] = [];
  const urls: string[] = [];
  const link = "https://zhuanlan.zhihu.com/p/9234567890123456789";
  t.mock.method(globalThis,"fetch",async (u: URL) => {
    urls.push(u.pathname);
    let Data: unknown;
    if (u.pathname.endsWith("/quota")) Data = [{APIID:u.searchParams.get("APIIDs"),RemainingQuota:100}];
    else if (u.pathname.endsWith("/contents")) {
      assert.equal(u.searchParams.get("ContentType"),"article");
      const offset = u.searchParams.get("Offset")!;
      offsets.push(offset);
      Data = offset === "0" ? {Items:[],Paging:{IsEnd:false,NextOffset:"5"}} :
        {Items:[{ContentType:"article",Url:link,CreatedAt:1609459200},{ContentType:"question",Url:"https://www.zhihu.com/question/98"}],Paging:{IsEnd:true}};
    } else Data={ContentType:"article",ContentToken:badToken?"7":"9234567890123456789",Url:link,Title:"",Body:'<p>完整文字</p><img src="https://pic1.zhimg.com/cover.jpg">'};
    return Response.json({Code:0,Data});
  });
  const counts = await importAllCreations("fixture");
  assert.equal(counts.imported,1);assert.equal(counts.skippedOtherTypes,1);
  assert.deepEqual(offsets,["0","5"]);
  assert.equal((await importAllCreations("fixture")).existing,1);
  assert.equal(urls.filter(path=>path.endsWith("content_detail")).length,1);
  const id="z9234567890123456789";
  const get=()=>GET(new Request("http://localhost/api/creator?id="+id));
  assert.equal((await get()).status,404);
  const row=readingStore().prepare("SELECT id FROM editions WHERE channel='creator'").get()!;
  publishEdition(Number(row.id),[]);
  assert.equal(creatorSeries()[0].id,id);
  assert.equal(creatorSeries()[0].author,"作者");
  assert.equal(articleDate(creatorSeries()[0])?.day,"2021-01-01");
  assert.deepEqual(await (await get()).json(),[{text:"完整文字"},{image:"https://pic1.zhimg.com/cover.jpg",alt:""}]);
  assert.equal(creatorSeries()[0].image,"https://pic1.zhimg.com/cover.jpg");
  const series = creatorSeries();
  const live = liveEditions();
  const otherArticle = live.recommended.find(story => story.ranked && !story.answerPath)!;
  const rankedCopy = { ...otherArticle, id, ranked: { ...otherArticle.ranked!, url: link } };
  const recommendations = releasedStories({ ...live, recommended: [rankedCopy, otherArticle] }, series);
  assert.ok(recommendations.some(story => story.id === otherArticle.id));
  assert.ok(!recommendations.some(story => story.id === id));
  assert.ok(!recommendationShortlist("2026-11-24", [rankedCopy]).some(story => story.id === id));

  const legacyCards = [...series, otherArticle];
  const snapshot = readStaticEdition({
    publishedAt: "2026-11-23T00:00:00Z", series, recommended: legacyCards, daily: [], hot: [], withdrawn: [],
    catalog: legacyCards.map(story => ({ ...catalogItem(story), page: "a".repeat(64) })),
  });
  assert.deepEqual(snapshot.recommended.map(story => story.id), [otherArticle.id]);
  assert.deepEqual(snapshot.catalog?.map(item => item.id), [String(otherArticle.id)]);
  assert.deepEqual(snapshot.series, series);
  const calls = urls.length;
  await assert.rejects(importCreation("https://www.zhihu.com/answer/2","fixture"),/只接受知乎专栏文章/);
  assert.equal(urls.length,calls);
  badToken=true;
  await assert.rejects(importCreation(link,"fixture"),/不符/);
  readingStore().prepare("INSERT INTO withdrawn VALUES(?)").run(id);
  assert.equal((await get()).status,404);
});
