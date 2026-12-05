import { loadEnvConfig } from "@next/env";
import { existsSync, mkdirSync, readFileSync, renameSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { cachedDailyPage, recentDate, warmDailyStories } from "../src/lib/daily-feed";
import { catalogItem, localDay, eligibleForRecommendation, orderRecommendationStories, PAGE_SIZE, type CatalogItem } from "../src/lib/reading-order";
import { creatorSeries, fixedRecommendationsOn, liveEditions, recommendationsPublishedOn, releasedStories } from "../src/lib/reading-editions";
import { publishedQuizDays, quizEntries } from "../src/lib/quiz-edition";
import { recommendationQuizWorks } from "../src/lib/recommendation-quizzes";
import { readingStore, transaction } from "../src/lib/reading-store";
import { packStaticCatalog, readStaticCatalog, readStaticDaily, readStaticEdition, readStaticQuizzes, readStaticRecommendationPage, type StaticEdition } from "../src/lib/static-edition";
import { demoContentUrl, workKey, type FeedStory } from "../src/data/feed-story";
import { seriesEdition } from "../src/data/series-edition";
const staticPageGraceMs = 24 * 60 * 60 * 1000;

function digestOf(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function archiveCatalog(pool: FeedStory[], pagesDir: string, activePages: Set<string>) {
  const pageByStory = new Map<FeedStory["id"], string>();
  const groups = new Map<string, FeedStory[]>();
  for (const story of pool) {
    // Group by work so unrelated groups keep their existing page URLs.
    const prefix = createHash("sha256").update(workKey(story)).digest("hex").slice(0, 2);
    const group = groups.get(prefix) ?? [];
    group.push(story);
    groups.set(prefix, group);
  }
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += PAGE_SIZE) {
      const items = group.slice(i, i + PAGE_SIZE);
      const page = writeVersionedJson(pagesDir, items);
      activePages.add(page + ".json");
      for (const story of items) pageByStory.set(story.id, page);
    }
  }
  return pool.map(story => ({ ...catalogItem(story), page: pageByStory.get(story.id) }));
}

function writeVersionedJson(dir: string, value: unknown) {
  const body = JSON.stringify(value);
  const digest = createHash("sha256").update(body).digest("hex");
  const file = resolve(dir, digest + ".json");
  if (!existsSync(file)) {
    writeFileSync(file + ".tmp", body);
    renameSync(file + ".tmp", file);
  }
  return digest;
}

function recommendationFiles(dir: string, first: string | null | undefined) {
  const files = new Set<string>();
  let next = first;
  while (next) {
    const file = next + ".json";
    if (files.has(file)) break;
    files.add(file);
    try { next = readStaticRecommendationPage(JSON.parse(readFileSync(resolve(dir, file), "utf8"))).next; }
    catch { break; }
  }
  return files;
}

function pruneStaticPages(dir: string, active: ReadonlySet<string>, previous: ReadonlySet<string>, purge: boolean) {
  const now = new Date();
  for (const name of readdirSync(dir)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name) || active.has(name)) continue;
    const file = resolve(dir, name);
    if (purge) rmSync(file, { force: true });
    else if (previous.has(name)) utimesSync(file, now, now);
    else if (statSync(file).mtimeMs < now.getTime() - staticPageGraceMs) rmSync(file, { force: true });
  }
}

async function publish(root: string, includeDaily: boolean, demo: boolean) {
  const daily: FeedStory[] = [];
  let completeArchive = false;
  if (includeDaily) {
    try {
      let before: string | undefined;
      do {
        const page = await cachedDailyPage(before);
        daily.push(...page.items);
        before = page.next ?? undefined;
      } while (before && recentDate(before));
      completeArchive = true;
    } catch {
      console.warn("日报暂时不可用，继续使用之前发布的日报内容。");
    }
  }

  const dir = resolve(root, "data");
  const archiveDir = resolve(dir, "archive");
  mkdirSync(dir, { recursive: true });
  const latest = resolve(dir, "latest.json");
  const snapshot = transaction(db => {
    let previous: StaticEdition | undefined;
    let previousRevisions: { archiveRevision?: string; quizRevision?: string; recommendationOrder?: string } = {};
    try {
      const raw = JSON.parse(readFileSync(latest, "utf8"));
      previous = readStaticEdition(raw);
      previousRevisions = raw;
    }
    catch { /* A missing or damaged previous snapshot does not block publication. */ }
    if (!completeArchive) {
      let earlierDaily = previous?.daily;
      if (previous?.dailyArchive) {
        try { earlierDaily = readStaticDaily(JSON.parse(readFileSync(resolve(archiveDir, previous.dailyArchive + ".json"), "utf8"))); }
        catch { earlierDaily = earlierDaily?.length ? earlierDaily : undefined; }
      }
      daily.push(...(earlierDaily ?? warmDailyStories()));
    }
    const live = liveEditions(false);
    const { hot, withdrawn } = live;
    const series = [...seriesEdition, ...creatorSeries()];
    const previouslyWithdrawn = new Set(previous?.withdrawn);
    const purgeOldPages = !previous || withdrawn.some(id => !previouslyWithdrawn.has(id));
    const today = localDay();
    const todayWorks = recommendationsPublishedOn(today);
    const fixedToday = fixedRecommendationsOn(today);
    const lastPublishedDay = db.prepare("SELECT max(day) AS day FROM daily_recommendations WHERE day < ?").get(today)?.day;
    const previousDay = previous?.recommendationDay;
    const fallbackDay = previous && previousDay && previousDay < today && (previous.recommended.length || previous.recommendationNext)
      ? previousDay : lastPublishedDay;
    const recommendationDay = fixedToday || todayWorks.size || typeof fallbackDay !== "string" ? today : fallbackDay;
    const fixed = (recommendationDay === today ? fixedToday : fixedRecommendationsOn(recommendationDay))
      ?? (demo ? live.recommended.filter(story => demoContentUrl(story) && !hot.some(item => workKey(item) === workKey(story))) : undefined);
    const published = db.prepare("SELECT version FROM published WHERE channel='recommended'").get()?.version;
    const versions = db.prepare("SELECT count(*) AS size, max(version) AS newest FROM released_versions").get();
    // The history index includes released stories even while they appear in the hot list.
    const archiveRevision = digestOf([1, demo, published, versions, [...withdrawn].sort(), [...new Set(series.map(workKey))].sort()]);
    const pagesDir = resolve(dir, "collection");
    mkdirSync(pagesDir, { recursive: true });
    mkdirSync(archiveDir, { recursive: true });
    const activePages = new Set<string>();
    const archiveExists = (digest?: string) => Boolean(digest && existsSync(resolve(archiveDir, digest + ".json")));
    let archive = previous?.archive;
    let archivePacked = previous?.archivePacked;
    const reuseArchive = previousRevisions.archiveRevision === archiveRevision &&
      archiveExists(archive) && archiveExists(archivePacked);
    let pool: FeedStory[] | undefined;
    function getPool() {
      return pool ??= releasedStories({ ...live, hot: [] }, series);
    }
    let catalog: CatalogItem[] | undefined;
    if (!reuseArchive) {
      catalog = archiveCatalog(getPool(), pagesDir, activePages);
      archive = writeVersionedJson(archiveDir, catalog);
      archivePacked = writeVersionedJson(archiveDir, packStaticCatalog(catalog));
    }

    const quizDays = publishedQuizDays();
    const quizRows = db.prepare(`SELECT count(*) AS size, max(rowid) AS newest FROM quiz_items
      WHERE day IN (SELECT day FROM quiz_editions ORDER BY day DESC LIMIT 30)`).get();
    const quizRevision = digestOf([archiveRevision, quizDays, quizRows]);
    const quizDir = resolve(dir, "quiz");
    mkdirSync(quizDir, { recursive: true });
    const excluded = new Set([...withdrawn, ...hot.map(workKey), ...series.map(workKey)]);
    let quizDay: string | undefined;
    let quizzes: ReturnType<typeof readStaticQuizzes> = [];
    for (const day of quizDays) {
      const file = resolve(quizDir, day + ".json");
      let entries: unknown;
      if (previousRevisions.quizRevision === quizRevision) {
        try { entries = JSON.parse(readFileSync(file, "utf8")); } catch { /* Repair missing quiz files. */ }
      }
      if (entries === undefined) {
        entries = quizEntries(getPool(), day);
        const body = JSON.stringify(entries);
        if (!existsSync(file) || readFileSync(file, "utf8") !== body) {
          writeFileSync(file + ".tmp", body);
          renameSync(file + ".tmp", file);
        }
      }
      if (!quizDay) {
        quizzes = readStaticQuizzes(entries, excluded);
        if (quizzes.length) quizDay = day;
      }
    }

    let recommendationArchive = previous?.recommendationArchive;
    let recommendationNext = previous?.recommendationNext ?? null;
    let recommended = previous?.recommended ?? [];
    const reuseRecommendation = reuseArchive && previousRevisions.recommendationOrder === "published-desc" &&
      previous?.recommendationDay === recommendationDay &&
      previous.recommendationNext !== undefined && archiveExists(recommendationArchive) &&
      (!recommendationNext || existsSync(resolve(pagesDir, recommendationNext + ".json")));
    if (!reuseRecommendation) {
      catalog ??= readStaticCatalog(JSON.parse(readFileSync(resolve(archiveDir, archivePacked + ".json"), "utf8")));
      const byId = new Map(catalog.map(item => [item.id, item]));
      const works = recommendationDay === today ? todayWorks : recommendationsPublishedOn(recommendationDay);
      const issueCatalog = fixed
        ? fixed.map(story => ({ ...catalogItem(story), page: byId.get(String(story.id))?.page ??
          writeVersionedJson(pagesDir, [story]) }))
        : catalog.filter(item => works.has(item.work) && !excluded.has(item.work) && eligibleForRecommendation(item, recommendationDay));
      for (const item of issueCatalog) activePages.add(item.page + ".json");
      const storiesById = fixed ? undefined : new Map(getPool().map(story => [String(story.id), story]));
      const orderedStories = orderRecommendationStories(fixed ?? issueCatalog.map(item => storiesById!.get(item.id)!));
      recommended = orderedStories.slice(0, PAGE_SIZE);
      recommendationNext = null;
      for (let start = Math.floor((orderedStories.length - 1) / PAGE_SIZE) * PAGE_SIZE; start >= PAGE_SIZE; start -= PAGE_SIZE) {
        recommendationNext = writeVersionedJson(pagesDir, {
          items: orderedStories.slice(start, start + PAGE_SIZE), next: recommendationNext,
        });
        activePages.add(recommendationNext + ".json");
      }
      recommendationArchive = writeVersionedJson(archiveDir, packStaticCatalog(issueCatalog));
    }
    const previousArchives = new Set(
      [previous?.archive, previous?.archivePacked, previous?.dailyArchive, previous?.recommendationArchive]
        .filter(Boolean).map(digest => digest + ".json"),
    );
    const currentDaily = daily.filter(story => story.dailyDate && recentDate(story.dailyDate));
    // Pick quizzes that are in the same catalog the reader pages through, so the
    // placement below can actually pull them into the 2nd/4th/6th slots.
    let quizWorks: string[] | undefined;
    if (quizDay === recommendationDay && archivePacked) {
      catalog ??= readStaticCatalog(JSON.parse(readFileSync(resolve(archiveDir, archivePacked + ".json"), "utf8")));
      quizWorks = recommendationQuizWorks(quizzes, catalog, recommendationDay);
    }
    const next = readStaticEdition({
      publishedAt: new Date().toISOString(), hot, withdrawn, archive, archivePacked,
      recommendationDay, recommendationArchive, recommendationNext, recommendationFixed: !!fixed,
      recommendationQuizWorks: quizWorks,
      quizDay, quizzes,
      recommended, daily: currentDaily,
    });
    const dailyArchive = writeVersionedJson(archiveDir, next.daily);
    const temp = resolve(dir, ".latest-" + randomUUID() + ".tmp");
    try {
      writeFileSync(temp, JSON.stringify({ ...next, archiveRevision, quizRevision, recommendationOrder: "published-desc", dailyArchive, daily: [] }));
      renameSync(temp, latest);
    } finally {
      rmSync(temp, { force: true });
    }
    const health = { publishedAt: next.publishedAt, recommendationDay, quizDay,
      hot: hot.length, recommended: recommended.length, quizzes: quizzes.length,
      quizWorks: quizWorks?.length ?? 0 };
    const healthTemp = resolve(dir, ".health-" + randomUUID() + ".tmp");
    try {
      writeFileSync(healthTemp, JSON.stringify(health));
      renameSync(healthTemp, resolve(dir, "health.json"));
    } finally { rmSync(healthTemp, { force: true }); }
    try {
      if (!reuseArchive) {
        const previousPages = purgeOldPages ? new Set<string>() : recommendationFiles(pagesDir, previous?.recommendationNext);
        const previousDigest = previous?.archivePacked ?? previous?.archive;
        if (!purgeOldPages && previousDigest) {
          try {
            const previousCatalog = readStaticCatalog(JSON.parse(readFileSync(resolve(archiveDir, previousDigest + ".json"), "utf8")));
            for (const item of previousCatalog) previousPages.add(item.page + ".json");
          } catch { /* Old snapshots may predate the archive. */ }
        }
        pruneStaticPages(pagesDir, activePages, previousPages, purgeOldPages);
      }
      pruneStaticPages(archiveDir, new Set([archive, archivePacked, dailyArchive, recommendationArchive].map(digest => digest + ".json")), previousArchives, purgeOldPages);
      for (const name of readdirSync(quizDir))
        if (/^\d{4}-\d{2}-\d{2}\.json$/.test(name) && !quizDays.includes(name.slice(0, -5)))
          rmSync(resolve(quizDir, name), { force: true });
    } catch (error) {
      console.warn("静态文件已发布，旧文件清理失败：", error instanceof Error ? error.message : error);
    }
    console.log(reuseArchive ? "复用历史归档" : "已重建历史归档");
    return { hot: next.hot.length, recommended: next.recommended.length, daily: next.daily.length };
  });
  console.log("已发布", snapshot.hot, "条热榜、", snapshot.recommended, "篇推荐、", snapshot.daily, "篇日报到", latest);
}

async function main() {
  const args = process.argv.slice(2);
  const demo = args.includes("--demo");
  if (args.some(arg => !["--daily", "--demo"].includes(arg)) || (demo && args.includes("--daily")))
    throw new Error("静态发布参数无效");
  loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
  const root = resolve(process.env.READING_STATIC_DIR?.trim() || ".cache/dev-site");
  const lock = "static-export/" + root;
  const owner = randomUUID();
  const now = Date.now();
  const acquired = readingStore().prepare(`INSERT INTO jobs VALUES(?,?,?)
    ON CONFLICT(slot) DO UPDATE SET state=excluded.state, expires=excluded.expires WHERE jobs.expires<=?`)
    .run(lock, owner, now + 15 * 60_000, now).changes;
  if (!acquired) throw new Error("静态数据正在发布，下次任务会重试");
  try {
    await publish(root, args.includes("--daily"), demo);
  } finally {
    readingStore().prepare("DELETE FROM jobs WHERE slot=? AND state=?").run(lock, owner);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "静态数据发布失败");
  process.exitCode = 1;
});
