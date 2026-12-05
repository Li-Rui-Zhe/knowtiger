import { edition } from "../src/data/pick-edition";
import { loadEnvConfig } from "@next/env";
import { creatorSeries, liveEditions, releasedStories, publishEdition, stageEdition } from "../src/lib/reading-editions";
import { SEARCH_TARGET, searchSuccesses } from "./search-discovery";
import { queryReport } from "./search-allocation";
import { readingStore, transaction } from "../src/lib/reading-store";
import { sourceUrl, type FeedStory } from "../src/data/feed-story";

loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const db = readingStore();
const [op, arg, ...ids] = process.argv.slice(2);
function run() {
  if (op === "series") {
    console.table(db.prepare(`SELECT e.id AS version,json_extract(items,'$[0].headline') AS title,
      json_extract(items,'$[0].id') AS story_id,EXISTS(SELECT 1 FROM published_creations WHERE version=e.id) AS selected
      FROM editions e WHERE channel='creator' AND json_extract(items,'$[0].creator.type')='article' ORDER BY e.id DESC`).all());
  } else if (op === "list") {
    console.table(
      db
        .prepare(
          "SELECT id,channel,created,json_array_length(items) AS stories, (EXISTS(SELECT 1 FROM published WHERE version=editions.id) OR EXISTS(SELECT 1 FROM published_creations WHERE version=editions.id)) AS live FROM editions ORDER BY id DESC LIMIT 30",
        )
        .all(),
    );
  } else if (op === "show" && /^\d+$/.test(arg)) {
    const row = db.prepare("SELECT items FROM editions WHERE id=?").get(Number(arg));
    if (!row) throw new Error("没有此版本");
    for (const s of JSON.parse(String(row.items)) as FeedStory[])
      console.log(s.id, s.ranked?.votes ?? s.hot?.votes, s.question, sourceUrl(s));
  } else if (op === "publish" && /^\d+$/.test(arg)) {
    console.log("已发布版本", publishEdition(Number(arg), ids));
  } else if (op === "withdraw" && /^[aqznv]?\d+$/.test(arg)) {
    const live = liveEditions();
    const candidate = [...creatorSeries(), ...releasedStories(live), ...live.hot].find(s => String(s.id) === arg);
    if (!candidate) throw new Error("没有找到已发布内容");
    transaction(tx => {
      for (const key of [arg, candidate.answerPath].filter((key): key is string => !!key))
        tx.prepare("INSERT OR IGNORE INTO withdrawn VALUES (?)").run(key);
    });
    console.log("已撤下", arg);
  } else if (op === "restore" && /^[aqznv]?\d+$/.test(arg)) {
    transaction(tx => {
      if (!tx.prepare("DELETE FROM withdrawn WHERE id=?").run(arg).changes) throw new Error("没有此撤下记录");
      if (/^a\d+$/.test(arg)) tx.prepare("DELETE FROM withdrawn WHERE id LIKE ?").run("%/answer/" + arg.slice(1));
      else if (/^\d+$/.test(arg)) {
        const path = db.prepare("SELECT json_extract(value,'$.answerPath') AS path FROM editions,json_each(items) WHERE json_extract(value,'$.id')=? LIMIT 1").get(Number(arg));
        const original = path?.path ?? edition.find(s => String(s.id) === arg)?.answerPath;
        if (original) tx.prepare("DELETE FROM withdrawn WHERE id=?").run(original);
      }
    });
    console.log("已恢复",arg);
  } else if (op === "queries") {
    console.table(queryReport().slice(0,100));
  } else if (op === "quiz-reports") {
    console.table(db.prepare(`SELECT r.day,r.work,r.reason,count(*) AS reports,
      CASE WHEN json_valid(q.payload) THEN json_extract(q.payload,'$.question') END AS question
      FROM quiz_reports r LEFT JOIN quiz_items q USING(day,work)
      GROUP BY r.day,r.work,r.reason ORDER BY max(r.reported) DESC LIMIT 100`).all());
  } else if (op === "candidates") {
    const page = Number(arg ?? 1);
    if (!Number.isSafeInteger(page) || page < 1) throw new Error("页码须为正整数");
    const pool = db.prepare(`SELECT story_id,votes,json_extract(story,'$.topic') AS topic,
      json_extract(story,'$.headline') AS title,json_extract(story,'$.ranked.url') AS url FROM search_candidates
      WHERE NOT EXISTS(SELECT 1 FROM withdrawn WHERE id IN (work,story_id,json_extract(story,'$.answerPath')))
      ORDER BY votes DESC,work LIMIT 30 OFFSET ?`).all((page - 1) * 30);
    console.table(pool);
  } else if (op === "stage" && arg) {
    const get = db.prepare(`SELECT story FROM search_candidates WHERE story_id=?
      AND NOT EXISTS(SELECT 1 FROM withdrawn WHERE id IN (work,story_id,json_extract(story,'$.answerPath')))`);
    const stories = [...new Set([arg, ...ids])].map(id => {
      const row = get.get(id);
      if (!row) throw new Error("找不到可用的候选篇目 " + id);
      return JSON.parse(String(row.story)) as FeedStory;
    });
    console.log("待发布的专题版本", stageEdition("recommended", stories));
  } else if (op === "report") {
    console.log("今日成功搜索 / 完整站目标", searchSuccesses(), "/", SEARCH_TARGET,
      "，去重候选总数", db.prepare("SELECT COUNT(*) AS n FROM search_candidates").get()!.n);
    console.table(db.prepare(`SELECT day,count(*) AS effective_impressions,
      sum(ordinal<=10) AS first_ten_impressions,
      count(CASE WHEN ordinal<=10 AND repeat_version=2 THEN 1 END) AS first_ten_repeat_samples,
      sum(CASE WHEN ordinal<=10 AND repeat_version=2 THEN repeated END) AS first_ten_seen_before,
      count(repeat_first) AS measured_returns, sum(repeat_first) AS same_first,
      round(100.0*avg(repeat_first),1) AS same_first_pct FROM recommendation_impressions
      GROUP BY day ORDER BY day DESC LIMIT 30`).all());
    console.table(db.prepare(`SELECT first_day,count(*) AS newly_released_works FROM recommendation_releases
      WHERE first_day IS NOT NULL GROUP BY first_day ORDER BY first_day DESC LIMIT 30`).all());
    console.table(db.prepare(`SELECT day,cohort,count(*) AS returning_sessions,sum(size) AS opening_items,
      sum(repeats) AS repeated_items,sum(unread<10) AS insufficient_unread FROM daily_rotation
      GROUP BY day,cohort ORDER BY day DESC LIMIT 30`).all());
    console.table(db.prepare("SELECT * FROM totals ORDER BY day DESC,metric LIMIT 60").all());
    console.table(db.prepare("SELECT day,api,calls FROM budget ORDER BY day DESC,api LIMIT 60").all());
    console.table(
      db
        .prepare(
          `SELECT COALESCE(c.cohort,'off') AS cohort,v.story,v.position,COUNT(*) AS views,COUNT(o.story) AS opens,COUNT(s.story) AS saves,
      round(100.0*COUNT(o.story)/COUNT(*),1) AS open_pct,round(100.0*COUNT(s.story)/COUNT(*),1) AS save_pct
      FROM events v LEFT JOIN cohorts c ON c.day=v.day AND c.session=v.session LEFT JOIN events o ON o.day=v.day AND o.session=v.session AND o.story=v.story AND o.event='open'
      LEFT JOIN events s ON s.day=v.day AND s.session=v.session AND s.story=v.story AND s.event='save'
      WHERE v.event='view' AND v.day>=date('now','+8 hours','-6 days') GROUP BY cohort,v.story,v.position ORDER BY views DESC`,
        )
        .all(),
    );
  } else throw new Error("用法：series | list | show 版本 | candidates [页码] | stage 篇目ID… | publish 版本 [篇目ID…] | withdraw 篇目ID | restore 篇目ID | queries | quiz-reports | report");
}
try {
  run();
} catch (error) {
  console.error(error instanceof Error ? error.message : "操作未完成");
  process.exitCode = 1;
}
