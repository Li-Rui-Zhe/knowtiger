import { loadEnvConfig } from "@next/env";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { officialSearch } from "./official-search";
import { rankedSearchUrl } from "../src/lib/zhihu-ranked-search";
import { recommendationShortlist } from "./recommendation-shortlist";
import { prepareDailySelection, publishDailySelection, stageEdition } from "../src/lib/reading-editions";
import { HOT_LIST_SIZE, zhihuQuestionId } from "../src/data/feed-story";
import { hotStories, type HotPick } from "../src/data/hot-edition";
import { beijingDay, cachedReading, withFreeQuota, BudgetError } from "../src/lib/reading-store";
import { dailyHotPick, hotQuestion } from "./hot-selection";

const envelope = z.object({ code: z.literal(0), data: z.object({ items: z.array(z.unknown()) }) });
class CollectionError extends Error {}

async function search(query: string, token: string) {
  const url = rankedSearchUrl(query, false);
  const key = JSON.stringify([beijingDay(), url.search]);
  return cachedReading(key, 86400000, () =>
    withFreeQuota("zhihu_search", token, () => officialSearch(url, token)),
  );
}

async function run() {
  const args = process.argv.slice(2);
  const replacePlan = args[0] === "--prepare-recommended" && args[1] === "--replace" && args.length === 2;
  if (!replacePlan && (args.length > 1 || (args.length === 1 && !["--refresh", "--recommended", "--prepare-recommended"].includes(args[0]))))
    throw new CollectionError("采集参数无效");
  const now = Date.now();
  const today = beijingDay(now);
  if (process.env.READING_SCHEDULE_DAY && today !== process.env.READING_SCHEDULE_DAY)
    throw new CollectionError("已跨日，等待下一轮任务");
  loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
  if (args[0] === "--prepare-recommended") {
    const day = beijingDay(now + 86_400_000);
    const plan = prepareDailySelection(day, () => recommendationShortlist(day), replacePlan);
    if (!plan) throw new CollectionError("暂无合适的候选准备下一期推荐");
    console.log("已准备", day, "推荐版本", plan.version, "，本次新增", plan.added, "篇");
    return;
  }
  if (args[0] === "--recommended") {
    const day = today;
    const release = publishDailySelection(day, () => recommendationShortlist(day));
    if (!release) throw new CollectionError("暂无符合发布规则的新候选，稍后重试");
    console.log("每日推荐版本", release.version, "，本次新增", release.added, "篇");
    return;
  }
  const token = process.env.ZHIHU_ACCESS_SECRET?.trim();
  if (!token) throw new CollectionError("本地缺少知乎凭证");

  const client = new Client({ name: "ouran-reader", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("https://developer.zhihu.com/api/mcp/v1"), {
    requestInit: { headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
  });
  try {
    await client.connect(transport, { timeout: 15000 });
    const { tools } = await client.listTools({}, { timeout: 15000 });
    const hot = tools.find((tool) => tool.name === "hot_list");
    if (!hot?.inputSchema.properties?.limit) throw new CollectionError("知乎热榜参数与选读流程不匹配");
    console.log("知乎 MCP 已连接：" + tools.map((tool) => tool.name).join("、"));
    if (args.length === 0) return;
    const reply = await withFreeQuota("hot_list", token, () =>
      client.callTool({ name: "hot_list", arguments: { limit: HOT_LIST_SIZE } }, undefined, { timeout: 20000 }),
    );
    const blocks = z.array(z.object({ type: z.string(), text: z.string().optional() })).parse(reply.content);
    const listing = blocks.find((block) => block.type === "text")?.text;
    if (reply.isError || !listing) throw new CollectionError("热榜获取失败，已保留原选读。");
    const candidates: HotPick[] = [];
    const seen = new Set<string>();
    const asOf = new Date().toISOString();
    const day = beijingDay(Date.parse(asOf));
    let searchBlocked = false;
    let failedSearches = 0;
    for (const [i, item] of envelope.parse(JSON.parse(listing)).data.items.slice(0, HOT_LIST_SIZE).entries()) {
      const q = hotQuestion.safeParse(item);
      if (!q.success) continue;
      const { title, url, thumbnail_url, summary } = q.data;
      const id = zhihuQuestionId(url);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const question = { rank: i + 1, question: title, questionUrl: url, cover: thumbnail_url, summary };
      try {
        const pick = await dailyHotPick(question, title => {
          if (searchBlocked) throw new BudgetError("本轮同题搜索已暂停");
          return search(title, token);
        }, day);
        candidates.push(pick);
      } catch (error) {
        if (!searchBlocked) failedSearches++;
        if (error instanceof BudgetError) searchBlocked = true;
        candidates.push(question);
      }
    }
    const items = hotStories(candidates, asOf);
    if (!items.length) throw new CollectionError("热榜未返回有效问题，已保留上期。");
    const answers = items.filter(item => item.hot?.answerUrl).length;
    console.log(`已发布热榜版本 ${stageEdition("hot", items, true)}，共 ${items.length} 条，含 ${answers} 篇同题回答。`);
    if (failedSearches) console.warn(`${failedSearches} 次同题搜索未完成，使用原问题链接。`);
  } finally {
    await client.close();
  }
}

run().catch((error) => {
  console.error(
    error instanceof CollectionError || error instanceof BudgetError
      ? error.message
      : "采集未完成，请检查本机配置、网络或接口格式。",
  );
  process.exitCode = 1;
});
