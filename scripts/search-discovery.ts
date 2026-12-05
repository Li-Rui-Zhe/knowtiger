import { allocatedQuery } from "./search-allocation";
import { randomUUID } from "node:crypto";
import { rankedStories, rankedTopic } from "../src/data/recommended-edition";
import { isFeedStory, workKey } from "../src/data/feed-story";
import { excludedQuizMaterial, quizNarrativeScore } from "../src/lib/quiz-material";
import { catalogItem, eligibleForRecommendation, recentOriginal, RECENT_RECOMMENDATION_MIN_VOTES } from "../src/lib/reading-order";
import { beijingDay, readFreeQuota, readingStore, transaction, withFreeQuota, ZHIHU_SEARCH_DAILY_LIMIT } from "../src/lib/reading-store";
import { rankedSearchUrl, recentSearchUrl } from "../src/lib/zhihu-ranked-search";
import { readRankedResults, topics } from "./hot-selection";
import { officialSearch } from "./official-search";

export const SEARCH_TARGET = ZHIHU_SEARCH_DAILY_LIMIT;

const volatileTitle = /刚刚|突发|热搜|紧急通报|重磅消息|热榜|(?:今天|昨日|本周).{0,8}(?:发布|官宣|回应|宣布)|(?:\d{4}年)?\d{1,2}月\d{1,2}日|截至目前/;
const promotionalTitle = /广告|优惠券|领取福利|领券|团购|下单|副业变现|赚钱秘籍|种草|爆红全网|【已完结】|(?:重生|穿书|影帝|霸总).{0,18}(?:完结|爽文|晋江|综艺|觉醒|隐婚)/;

export function frontierTitle(title: string) {
  const clean = title.normalize("NFKC").replace(/\s*-\s*知乎$/, "").replace(/\s+/g, " ").trim();
  return clean.length >= 6 && clean.length <= 40 && !volatileTitle.test(clean) && !promotionalTitle.test(clean) &&
    !excludedQuizMaterial({ headline: clean, question: "", excerpt: "", caption: "" }) ? clean : null;
}

function nextFrontier(day: string) {
  for (const row of readingStore().prepare(
    "SELECT query FROM query_frontier WHERE used=0 AND added>=date(?, '-6 days') ORDER BY added, query",
  ).iterate(day)) {
    const query = String(row.query);
    if (frontierTitle(query)) return query;
  }
}

const subjects: Record<string, [string, string]> = {
  科学与想象: ["天文学 深海 气象学 量子力学 航天 飞机 材料科学 光学 生物演化 数学 地质学 机器人 芯片 核物理 能源 地震 植物学 海洋 生物钟 声学 古生物 化学 密码学 仪器", "原理 实验 发现 发明 历史 争议 误解"],
  历史: ["秦汉 宋代 明代 唐代 清代 战国 魏晋 元代 隋代 春秋 拜占庭 古罗马 古希腊 波斯 古埃及 丝绸之路 工业革命 大航海 河西走廊 敦煌 两河流域 江南 北宋 晚清", "考古 制度 贸易 技术 生活 城市 史料"],
  教育: ["阅读 写作 数学教育 物理教学 科学教育 学前教育 高中教育 乡村教育 大学教育 职业教育 语言学习 音乐教育 体育教育 美术教育 特殊教育 历史教学 家庭教育 课堂讨论 自主学习 项目学习 课外阅读 双语教育 实验教学 学业评价", "方法 案例 研究 误区 实践 经验 反思"],
  行医手记: ["急诊 儿科 全科 护理 康复 老年医学 神经内科 心内科 麻醉 重症医学 外科 疼痛科 精神科 影像科 病理科 口腔科 感染科 眼科 肿瘤科 骨科 产科 安宁疗护 皮肤科 内分泌科", "亲历 病例 诊断 沟通 教学 进展 故事"],
  人文建筑: ["园林 古桥 民居 寺院 教堂 博物馆 图书馆 火车站 老城区 四合院 土楼 窑洞 木构建筑 石窟 城墙 宫殿 水利工程 工业遗产 剧院 市场 街道 书院 校园 公共住宅", "设计 历史 修复 材料 结构 空间 地域特色"],
  文学: ["鲁迅 红楼梦 唐诗 宋词 史记 苏轼 杜甫 张爱玲 沈从文 汪曾祺 老舍 钱钟书 莎士比亚 托尔斯泰 契诃夫 卡夫卡 博尔赫斯 马尔克斯 村上春树 科幻小说 推理小说 现代诗 儿童文学 民间故事", "作品 叙事 风格 意象 阅读 评论 语言"],
};
const bands = [{ min: 20000 }, { min: 10000, max: 19999 }, { min: 3000, max: 9999 }, { min: 1000, max: 2999 }, { min: 300, max: 999 }];
// Interleave the six subjects and exhaust distinct topic/angle/range combinations before revisiting them.
const topicQueues = topics.map(topic => {
  const [names, angles] = subjects[topic.topic];
  const queue = [];
  for (let pass = 0; pass < bands.length; pass++) {
    for (const angle of ["", ...angles.split(" ")]) {
      for (const [index, name] of names.split(" ").entries()) {
        const range = bands[(pass + index) % bands.length];
        queue.push({ ...topic, query: [name, angle].filter(Boolean).join(" "), range });
      }
    }
  }
  return queue;
});
export const discoveryQueries = Array.from({ length: Math.max(...topicQueues.map(q => q.length)) }, (_, i) =>
  topicQueues.flatMap(queue => queue[i] ? [queue[i]] : []),
).flat();

const freshAngles = ["见闻", "亲历记录", "日常观察", "变化", "复盘", "新进展"];
const recentQueries = [...new Map([...discoveryQueries, ...discoveryQueries.filter(item => !item.query.includes(" ")).flatMap(item =>
  freshAngles.map(angle => ({ ...item, query: item.query + " " + angle })),
)].map(item => [item.query, item])).values()];
const storySettings = "医院 急诊 门诊 学校 课堂 高考 大学 面试 职场 同事 邻居 亲戚 家里 父母 爷爷奶奶 同学 旅行 火车 酒店 餐馆 博物馆 球场 乡下 市场".split(" ");
const storyTurns = ["误会", "尴尬", "转折", "意外", "拒绝", "没想到", "临时决定", "帮忙", "被问住", "反应", "怎么收场", "虚惊一场"];
const storyQueries = ["", "我的经历", "亲历", "那天"].flatMap(prefix => storyTurns.flatMap(turn =>
  storySettings.map(setting => [prefix, setting, turn].filter(Boolean).join(" "))));
const searchCycle = ["week", "ranked", "quiz", "recent", "week", "frontier", "recent", "quiz", "ranked", "week"] as const;
type SearchKind = (typeof searchCycle)[number];
type SearchRequest = { query: string; topic: string; photoId: string; band: number | "week" | "recent" | "quiz" | "frontier"; url: URL; floor: number; ceiling?: number };
const recentKind = (kind: SearchKind) => kind === "week" || kind === "recent";

export function queryFor(day: string, cursor: number): SearchRequest {
  const slot = cursor % searchCycle.length;
  const kind = searchCycle[slot];
  if (recentKind(kind) || kind === "quiz") {
    const matches = kind === "quiz" ? (value: SearchKind) => value === "quiz" : recentKind;
    const matching = searchCycle.filter(matches).length;
    const index = Math.floor(cursor / searchCycle.length) * matching
      + searchCycle.slice(0, slot).filter(matches).length;
    if (kind !== "quiz") {
      const item = recentQueries[index % recentQueries.length];
      return { ...item, band: kind, url: recentSearchUrl(item.query, day, kind === "week" ? 7 : 30), floor: RECENT_RECOMMENDATION_MIN_VOTES };
    }
    const query = storyQueries[index % storyQueries.length];
    return { query, topic: "综合选读", photoId: "earthrise", band: kind, url: rankedSearchUrl(query, { min: 100 }), floor: 100 };
  }
  const frontier = kind === "frontier" ? nextFrontier(day) : undefined;
  if (frontier) return { query: frontier, topic: "综合选读", photoId: "earthrise", band: "frontier",
    url: rankedSearchUrl(frontier, { min: 100 }), floor: 100 };
  const item = discoveryQueries[allocatedQuery(discoveryQueries, day, cursor)];
  return { ...item, band: item.range.min, url: rankedSearchUrl(item.query, item.range), floor: item.range.min, ceiling: item.range.max };
}

export function searchPace(now: number) {
  const local = new Date(now + 8 * 3600000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes() + 1;
  // Aim to finish by 23:00, leaving the final hour for interrupted or delayed work.
  return Math.min(SEARCH_TARGET, Math.ceil(minute * SEARCH_TARGET / (23 * 60)));
}

export function searchSuccesses(day = beijingDay()) {
  return Number(readingStore().prepare("SELECT total FROM totals WHERE day=? AND metric='search_success'").get(day)?.total ?? 0);
}

export async function collectSearchBatch(secret: string) {
  const start = Date.now();
  const day = beijingDay(start);
  let target = searchPace(start);
  const completed = searchSuccesses(day);
  if (completed >= target && target < SEARCH_TARGET) return;
  const db = readingStore();
  const usedLocally = db.prepare("SELECT calls FROM budget WHERE day=? AND api='zhihu_search'").get(day);
  if (Number(usedLocally?.calls ?? 0) >= ZHIHU_SEARCH_DAILY_LIMIT) return;
  const seeded = Number(db.prepare("SELECT COUNT(*) AS n FROM query_frontier").get()?.n ?? 0);
  if (!seeded) transaction(tx => {
    const insert = tx.prepare("INSERT OR IGNORE INTO query_frontier(query,added,used) VALUES (?,?,1)");
    for (const q of new Set(discoveryQueries.map(item => item.query))) insert.run(q, day);
  });
  const owner = randomUUID();
  const lease = db.prepare("UPDATE search_discovery SET owner=?,resume_at=? WHERE id=1 AND resume_at<=? RETURNING cursor")
    .get(owner, start + 300000, start);
  if (!lease) return;
  let cursor = Number(lease.cursor);
  let retryAt = 0;
  try {
    if (completed >= SEARCH_TARGET) {
      const { used } = await readFreeQuota("zhihu_search", secret);
      if (used === null) throw new Error("无法核对知乎官方已用量");
      if (beijingDay() !== day) return;
      db.prepare("INSERT OR REPLACE INTO totals VALUES(?, 'search_official_used', ?)").run(day, used);
      if (used >= SEARCH_TARGET) {
        retryAt = Date.parse(day + "T00:00:00+08:00") + 86400000;
        return;
      }
      target = completed + Math.min(12, SEARCH_TARGET - used);
      retryAt = start + 5 * 60000;
    }
    for (let i = 0; i < 120 && Date.now() - start < 240000 && beijingDay() === day && searchSuccesses(day) < target; i++) {
      // The worker already owns the search lease. Keep the frontier item pending until the result commits.
      const base = queryFor(day, cursor);
      const { query, url, floor, ceiling, band } = base;
      const rows = await withFreeQuota("zhihu_search", secret, () => officialSearch(url, secret));
      const picks = readRankedResults(rows, band === "quiz" ? 600 : 240)
        .filter(item => item.votes >= floor && (ceiling === undefined || item.votes <= ceiling))
        .map(item => {
          const topic = rankedTopic(item.title, base.topic);
          const photoId = topic === base.topic ? base.photoId :
            topics.find(theme => theme.topic === topic)?.photoId ?? "earthrise";
          return { ...item, query, topic, photoId };
        });
      const asOf = new Date().toISOString();
      const stories = rankedStories(picks, asOf).filter(story => {
        if (!isFeedStory(story)) return false;
        if (band === "week" || band === "recent") {
          return recentOriginal(catalogItem(story), day, band === "week" ? 7 : 30) &&
            story.excerpt.trim().length >= 90 && !excludedQuizMaterial(story);
        }
        if (band === "quiz") return eligibleForRecommendation(catalogItem(story), day) && quizNarrativeScore(story) >= 3;
        return true;
      });
      if (band === "quiz") for (const story of stories) story.ranked!.quizCandidate = true;
      transaction(tx => {
        const advanced = tx.prepare("UPDATE search_discovery SET cursor=cursor+1 WHERE id=1 AND owner=? AND cursor=?")
          .run(owner, cursor);
        if (!advanced.changes) throw new Error("搜索任务已由另一进程接手");
        if (band === "frontier") tx.prepare("UPDATE query_frontier SET used=1 WHERE query=?").run(query);
        const save = tx.prepare(`INSERT INTO search_candidates(work,story_id,votes,story,first_seen) VALUES(?,?,?,?,?)
          ON CONFLICT(work) DO UPDATE SET story_id=excluded.story_id,votes=excluded.votes,
            story=CASE WHEN excluded.story_id<>search_candidates.story_id THEN excluded.story
              ELSE json_patch(excluded.story, json_object(
                'excerpt', CASE WHEN length(json_extract(excluded.story,'$.excerpt'))<length(json_extract(search_candidates.story,'$.excerpt'))
                  THEN json_extract(search_candidates.story,'$.excerpt') ELSE json_extract(excluded.story,'$.excerpt') END,
                'ranked', json_object('quizCandidate', CASE
                  WHEN json_extract(excluded.story,'$.ranked.quizCandidate')=1 OR json_extract(search_candidates.story,'$.ranked.quizCandidate')=1
                  THEN json('true') ELSE NULL END)
              )) END
          WHERE excluded.votes>search_candidates.votes OR excluded.story_id=search_candidates.story_id`);
        let added = 0;
        const exists = tx.prepare("SELECT 1 FROM search_candidates WHERE work=?");
        const origin = tx.prepare("INSERT OR IGNORE INTO discovery_origin VALUES(?,?,?)");
        for (const story of stories) {
          const work = workKey(story);
          if (!exists.get(work)) { origin.run(work, query, band); added++; }
          save.run(work, story.id, story.ranked!.votes, JSON.stringify(story), asOf);
        }
        const enqueue = tx.prepare("INSERT OR IGNORE INTO query_frontier(query,added,used) VALUES (?,?,0)");
        for (const story of stories.filter(item => item.excerpt.length >= 90 && !excludedQuizMaterial(item)).slice(0, 3)) {
          const next = frontierTitle(story.headline);
          if (next) enqueue.run(next, day);
        }
        tx.prepare(`INSERT INTO query_stats(query,band,calls,fresh,last_day) VALUES(?,?,1,?,?)
          ON CONFLICT(query,band) DO UPDATE SET calls=calls+1,fresh=fresh+excluded.fresh,last_day=excluded.last_day`).run(query, band, added, day);
      });
      cursor++;
    }
    // Allow the provider time to post the latest calls before reconciling the daily total.
    if (completed < SEARCH_TARGET && searchSuccesses(day) >= SEARCH_TARGET) retryAt = Date.now() + 5 * 60000;
  } catch (error) {
    retryAt = Date.now() + 5 * 60000;
    throw error;
  } finally {
    db.prepare("UPDATE search_discovery SET owner=NULL,resume_at=? WHERE id=1 AND owner=?")
      .run(Math.max(retryAt, start + 300000), owner);
  }
}
