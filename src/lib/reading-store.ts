import { articleCover, type BodyBlock } from "../data/creator-content";
import { DatabaseSync } from "node:sqlite";
import { dirname, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

let connection: DatabaseSync | undefined;
export function readingStore() {
  if (connection) return connection;
  const path =
    process.env.READING_DB === ":memory:"
      ? ":memory:"
      : resolve(/* turbopackIgnore: true */ process.env.READING_DB || ".cache/reading.sqlite");
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS editions(id INTEGER PRIMARY KEY, channel TEXT NOT NULL, created TEXT NOT NULL, items TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS published(channel TEXT PRIMARY KEY, version INTEGER NOT NULL REFERENCES editions(id));
    CREATE TABLE IF NOT EXISTS released_versions(version INTEGER PRIMARY KEY);
    INSERT OR IGNORE INTO released_versions SELECT version FROM published WHERE channel='recommended';
    CREATE TRIGGER IF NOT EXISTS record_release AFTER INSERT ON published WHEN NEW.channel='recommended'
      BEGIN INSERT OR IGNORE INTO released_versions VALUES(NEW.version); END;
    CREATE TABLE IF NOT EXISTS search_plans(day TEXT PRIMARY KEY,start INTEGER,indices TEXT);
    CREATE TABLE IF NOT EXISTS query_stats(query TEXT, band INTEGER, calls INTEGER DEFAULT 0, fresh INTEGER DEFAULT 0,
      last_day TEXT, PRIMARY KEY(query,band));
    CREATE TABLE IF NOT EXISTS discovery_origin(work TEXT PRIMARY KEY,query TEXT,band INTEGER);
    CREATE TABLE IF NOT EXISTS creator_bodies(digest TEXT PRIMARY KEY,blocks TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS published_creations(story_id TEXT PRIMARY KEY,version INTEGER NOT NULL REFERENCES editions(id));
    CREATE TABLE IF NOT EXISTS withdrawn(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS budget(day TEXT, api TEXT, calls INTEGER NOT NULL, PRIMARY KEY(day,api));
    CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY, day TEXT, api TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY, value TEXT, expires INTEGER NOT NULL, owner TEXT);
    CREATE TABLE IF NOT EXISTS daily_rotation(day TEXT,session TEXT,cohort TEXT,size INTEGER,repeats INTEGER,unread INTEGER,PRIMARY KEY(day,session));
    CREATE TABLE IF NOT EXISTS recommendation_impressions(
      day TEXT NOT NULL, visit TEXT NOT NULL, ordinal INTEGER NOT NULL, story TEXT NOT NULL,
      repeated INTEGER NOT NULL, repeat_first INTEGER, PRIMARY KEY(visit,ordinal)
    );
    CREATE INDEX IF NOT EXISTS impressions_day ON recommendation_impressions(day);
    CREATE TABLE IF NOT EXISTS daily_recommendations(day TEXT PRIMARY KEY, version INTEGER NOT NULL REFERENCES editions(id));
    CREATE TABLE IF NOT EXISTS daily_recommendation_plans(day TEXT PRIMARY KEY, version INTEGER NOT NULL REFERENCES editions(id));
    CREATE TABLE IF NOT EXISTS recommendation_releases(work TEXT PRIMARY KEY, first_day TEXT);
    CREATE VIEW IF NOT EXISTS edition_works AS SELECT e.id AS version,
      CASE WHEN json_extract(j.value,'$.answerPath') IS NULL THEN CAST(json_extract(j.value,'$.id') AS TEXT)
        ELSE 'q'||substr(json_extract(j.value,'$.answerPath'),1,instr(json_extract(j.value,'$.answerPath'),'/')-1) END AS work
      FROM editions e,json_each(e.items) j WHERE e.channel='recommended';
    INSERT OR IGNORE INTO recommendation_releases(work)
      SELECT work FROM released_versions r JOIN edition_works e ON e.version=r.version;
    CREATE TRIGGER IF NOT EXISTS first_recommended_release AFTER INSERT ON released_versions
      BEGIN INSERT OR IGNORE INTO recommendation_releases(work,first_day)
        SELECT work,date('now','+8 hours') FROM edition_works WHERE version=NEW.version; END;
    CREATE TABLE IF NOT EXISTS events(day TEXT, session TEXT, story TEXT, position INTEGER, event TEXT, PRIMARY KEY(day,session,story,event));
    CREATE TABLE IF NOT EXISTS cohorts(day TEXT, session TEXT, cohort TEXT, PRIMARY KEY(day,session));
    CREATE TABLE IF NOT EXISTS totals(day TEXT, metric TEXT, total INTEGER NOT NULL, PRIMARY KEY(day,metric));
    CREATE TABLE IF NOT EXISTS jobs(slot TEXT PRIMARY KEY, state TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS search_discovery(id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL DEFAULT 0, owner TEXT, resume_at INTEGER NOT NULL DEFAULT 0);
    INSERT OR IGNORE INTO search_discovery(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS search_candidates(work TEXT PRIMARY KEY, story_id TEXT UNIQUE NOT NULL, votes INTEGER NOT NULL, story TEXT NOT NULL, first_seen TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS query_frontier(query TEXT PRIMARY KEY, added TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS quiz_items(day TEXT, work TEXT, payload TEXT NOT NULL, PRIMARY KEY(day, work));
    CREATE TABLE IF NOT EXISTS quiz_editions(day TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS quiz_attempts(day TEXT NOT NULL, work TEXT NOT NULL, attempted INTEGER NOT NULL, PRIMARY KEY(day, work));
    CREATE TABLE IF NOT EXISTS quiz_reports(day TEXT NOT NULL, work TEXT NOT NULL, reporter TEXT NOT NULL,
      reason TEXT NOT NULL, reported INTEGER NOT NULL, PRIMARY KEY(day, work, reporter));
  `);
  const hasQuizStory = db.prepare("SELECT 1 FROM pragma_table_info('quiz_items') WHERE name='story'");
  if (Number(db.prepare("PRAGMA user_version").get()?.user_version) < 3 || !hasQuizStory.get()) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
      if (version < 1) {
        db.exec(`DELETE FROM published_creations WHERE version IN (
          SELECT id FROM editions WHERE channel='creator' AND json_extract(items,'$[0].creator.type') <> 'article'
        )`);
        const legacy = db.prepare(`SELECT e.id, b.blocks FROM editions e
          JOIN creator_bodies b ON b.digest=json_extract(e.items,'$[0].creator.digest')
          WHERE e.channel='creator' AND json_extract(e.items,'$[0].creator.type')='article'
          AND json_extract(e.items,'$[0].image')=''`).all();
        const update = db.prepare("UPDATE editions SET items=json_set(items,'$[0].image',?) WHERE id=?");
        for (const row of legacy) {
          const cover = articleCover(JSON.parse(String(row.blocks)) as BodyBlock[]);
          if (cover) update.run(cover, row.id);
        }
      }
      if (!hasQuizStory.get()) db.exec("ALTER TABLE quiz_items ADD COLUMN story TEXT");
      if (version < 2) {
        const today = beijingDay();
        db.prepare(`INSERT OR IGNORE INTO quiz_editions(day)
          SELECT day FROM quiz_items WHERE day<=? GROUP BY day
          HAVING day<? OR count(*)>=? OR NOT EXISTS (SELECT 1 FROM quiz_items WHERE day<?)`)
          .run(today, today, Number(process.env.QUIZ_DAILY_TARGET) || 40, today);
      }
      if (version < 3) {
        db.exec("ALTER TABLE recommendation_impressions ADD COLUMN repeat_version INTEGER NOT NULL DEFAULT 1");
        db.exec("PRAGMA user_version=3");
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      db.close();
      throw error;
    }
  }
  connection = db;
  return db;
}

export function beijingDay(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

export function transaction<T>(run: (db: DatabaseSync) => T): T {
  const db = readingStore();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 删除过期的缓存与预占、7 天前的任务记录。只动这三张表，不影响已发布内容。 */
export function pruneReadingStore(now = Date.now()) {
  const cutoff = new Date(now + 8 * 3600000 - 7 * 86400000).toISOString().slice(0, 10);
  return transaction((db) => {
    const cache = db.prepare("DELETE FROM cache WHERE expires<=?").run(now).changes;
    const pending = db.prepare("DELETE FROM pending WHERE expires<=?").run(now).changes;
    const jobs = db.prepare("DELETE FROM jobs WHERE slot<?").run(cutoff + "/").changes;
    const queries = db.prepare("DELETE FROM query_frontier WHERE used>0 AND added<?").run(cutoff).changes;
    return { cache, pending, jobs, queries };
  });
}

export function countOperation(metric: string, day = beijingDay()) {
  readingStore()
    .prepare("INSERT INTO totals VALUES(?,?,1) ON CONFLICT(day,metric) DO UPDATE SET total=total+1")
    .run(day, metric);
}

export type BudgetGroup = "hot_list" | "zhihu_search" | "question_discovery" | "zhida_openai" | "creator" | "user_data";
export const ZHIHU_SEARCH_DAILY_LIMIT = 4700;
const dailyCaps: Record<BudgetGroup, number> = {
  creator: 500,
  user_data: 10000,
  hot_list: 60,
  zhihu_search: ZHIHU_SEARCH_DAILY_LIMIT,
  question_discovery: 60,
  zhida_openai: 100,
};
export class BudgetError extends Error {}

export async function readFreeQuota(group: BudgetGroup, secret: string) {
  const url = new URL("https://developer.zhihu.com/api/v1/quota");
  url.searchParams.set("APIIDs", group);
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${secret}`,
        "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
      },
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      cache: "no-store",
    });
    const body = await response.json();
    const row = body.Data?.find((row: { APIID: string }) => row.APIID === group);
    const value = row?.RemainingQuota;
    if (!response.ok || body.Code !== 0 || !Number.isSafeInteger(value) || value < 0) throw new Error();
    return { remaining: Number(value), total: Number.isSafeInteger(row.TotalQuota) ? Number(row.TotalQuota) : null, used: Number.isSafeInteger(row.TotalUsed) && row.TotalUsed >= 0 ? Number(row.TotalUsed) : null };
  } catch {
    throw new BudgetError("暂时无法确认免费额度");
  }
}

// Account quota is shared across credentials. Coordinates calls made by this deployment.
export async function withFreeQuota<T>(
  group: BudgetGroup,
  secret: string,
  call: () => Promise<T>,
  reservedCalls = 0,
): Promise<T> {
  const day = beijingDay(),
    id = randomUUID();
  const limit = dailyCaps[group] - reservedCalls;
  const db = readingStore();
  const used = db.prepare("SELECT calls FROM budget WHERE day=? AND api=?").get(day, group);
  const atStart = Number(used?.calls ?? 0);
  const alreadyPending = Number(
    db
      .prepare("SELECT COUNT(*) AS n FROM pending WHERE day=? AND api=? AND expires>?")
      .get(day, group, Date.now())!.n,
  );
  if (atStart >= limit) throw new BudgetError("本项目今日额度已用完");
  const { remaining, total } = await readFreeQuota(group, secret);
  const reserve = (group === "creator" || group === "user_data") && total !== null && total <= 10 ? 1 : 10;
  transaction((tx) => {
    const now = Date.now();
    if (day !== beijingDay(now)) throw new BudgetError("额度跨日，请重试");
    tx.prepare("DELETE FROM pending WHERE expires<=?").run(now);
    const allocated = tx.prepare("SELECT calls FROM budget WHERE day=? AND api=?").get(day, group);
    const requests = Number(allocated?.calls ?? 0);
    if (requests >= limit || remaining - alreadyPending - (requests - atStart) <= reserve)
      throw new BudgetError("今日可用的免费额度不足");
    tx.prepare("INSERT INTO budget VALUES (?,?,1) ON CONFLICT(day,api) DO UPDATE SET calls=calls+1").run(
      day,
      group,
    );
    tx.prepare("INSERT INTO pending VALUES (?,?,?,?)").run(id, day, group, now + 90000);
  });
  try {
    const result = await call();
    if (group === "zhihu_search") countOperation("search_success", day);
    return result;
  } finally {
    db.prepare("DELETE FROM pending WHERE id=?").run(id);
  }
}

export async function cachedReading<T>(
  key: string,
  ttl: number,
  load: () => Promise<T>,
  metric?: string,
): Promise<T> {
  const owner = randomUUID(),
    stop = Date.now() + 32000,
    db = readingStore();
  while (Date.now() < stop) {
    const row = transaction((tx) => {
      const now = Date.now();
      const prior = tx.prepare("SELECT value,expires FROM cache WHERE key=?").get(key);
      if (prior && Number(prior.expires) > now) return prior;
      tx.prepare("INSERT OR REPLACE INTO cache VALUES (?,NULL,?,?)").run(key, now + 40000, owner);
      return null;
    });
    if (!row) {
      try {
        const value = await load();
        db.prepare("UPDATE cache SET value=?, expires=?, owner=NULL WHERE key=? AND owner=?").run(
          JSON.stringify(value),
          Date.now() + ttl,
          key,
          owner,
        );
        return value;
      } catch (error) {
        db.prepare("DELETE FROM cache WHERE key=? AND owner=?").run(key, owner);
        throw error;
      }
    }
    if (typeof row.value === "string") {
      if (metric) countOperation(metric + "_cache_hit");
      return JSON.parse(row.value) as T;
    }
    await delay(180);
  }
  throw new Error("内容正在更新，请稍后重试");
}
