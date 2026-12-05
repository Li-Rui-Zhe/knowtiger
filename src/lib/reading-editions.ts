import type { DatabaseSync } from "node:sqlite";
import type { FeedStory } from "../data/feed-story";
import { availableStory, isFeedStory, workKey } from "../data/feed-story";
import { hotEdition } from "../data/hot-edition";
import { edition } from "../data/pick-edition";
import { rankedStories, composeReading, rankedPresentation } from "../data/recommended-edition";
import snapshot from "../data/zhihu-ranked-picks.json";
import { catalogItem, PAGE_SIZE, recentOriginal, RECOMMENDATION_OPENING_RECENT_TARGET } from "./reading-order";
import { beijingDay, readingStore, transaction } from "./reading-store";

export function recommendationsPublishedOn(day = beijingDay()) {
  return new Set(readingStore().prepare("SELECT work FROM recommendation_releases WHERE first_day=?")
    .all(day).map(row => String(row.work)));
}

export function fixedRecommendationsOn(day = beijingDay()): FeedStory[] | undefined {
  const row = readingStore().prepare(`SELECT items FROM daily_recommendations
    JOIN daily_recommendation_plans USING(day)
    JOIN editions ON editions.id = daily_recommendations.version WHERE day=?`).get(day);
  if (!row) return undefined;
  const withdrawn = new Set(withdrawnIds());
  return (JSON.parse(String(row.items)) as FeedStory[])
    .filter(story => availableStory(story, withdrawn))
    .map(rankedPresentation);
}

export type Channel = "recommended" | "hot";
function saveEdition(db: DatabaseSync, channel: Channel, items: FeedStory[], publish: boolean) {
  if (
    !items.length ||
    !items.every((item) => isFeedStory(item) && (channel === "hot" ? item.hot : item.ranked))
  )
    throw new Error("本版内容未通过校验");
  const version = Number(db.prepare("INSERT INTO editions(channel,created,items) VALUES(?,?,?)")
    .run(channel, new Date().toISOString(), JSON.stringify(items)).lastInsertRowid);
  if (publish) db.prepare("INSERT OR REPLACE INTO published VALUES (?,?)").run(channel, version);
  return version;
}

export function stageEdition(channel: Channel, items: FeedStory[], publish = false) {
  return transaction(db => saveEdition(db, channel, items, publish));
}

export function prepareDailySelection(day: string, select: () => FeedStory[], replace = false) {
  return transaction(db => {
    const published = db.prepare("SELECT version FROM daily_recommendations WHERE day=?").get(day);
    if (published) return { version: Number(published.version), added: 0 };
    const previous = db.prepare("SELECT version FROM daily_recommendation_plans WHERE day=?").get(day);
    if (previous && !replace) return { version: Number(previous.version), added: 0 };
    const items = select();
    if (!items.length) return null;
    const version = saveEdition(db, "recommended", items, false);
    db.prepare(`INSERT INTO daily_recommendation_plans VALUES(?,?)
      ON CONFLICT(day) DO UPDATE SET version=excluded.version`).run(day, version);
    return { version, added: items.length };
  });
}

export function publishDailySelection(day: string, select: () => FeedStory[]) {
  return transaction(db => {
    const previous = db.prepare("SELECT version FROM daily_recommendations WHERE day=?").get(day);
    if (previous) return { version: Number(previous.version), added: 0 };
    const plan = db.prepare(`SELECT version,items FROM daily_recommendation_plans
      JOIN editions ON editions.id=version WHERE day=?`).get(day);
    const staged = plan ? JSON.parse(String(plan.items)) as FeedStory[] : [];
    const live = liveEditions();
    const hidden = new Set([...live.withdrawn, ...live.hot.map(workKey), ...creatorSeries().map(workKey)]);
    const released = db.prepare("SELECT 1 FROM recommendation_releases WHERE work=?");
    const available = (story: FeedStory) => availableStory(story, hidden) && !released.get(workKey(story));
    let items = staged.filter(available);
    if (!items.length) items = select().filter(available);
    else if (staged.length >= PAGE_SIZE) {
      const countRecent = (stories: FeedStory[]) => stories.slice(0, PAGE_SIZE)
        .filter(story => recentOriginal(catalogItem(story), day)).length;
      const recent = countRecent(items);
      if (recent < RECOMMENDATION_OPENING_RECENT_TARGET) {
        const replacement = select().filter(available);
        if (replacement.length >= items.length && countRecent(replacement) > recent) items = replacement;
      }
    }
    if (!items.length) return null;
    const version = plan && items.length === staged.length && items.every((story, index) => story === staged[index])
      ? Number(plan.version) : saveEdition(db, "recommended", items, false);
    const mark = db.prepare("INSERT OR IGNORE INTO recommendation_releases(work,first_day) VALUES(?,?)");
    for (const story of items) mark.run(workKey(story), day);
    db.prepare("INSERT OR IGNORE INTO released_versions VALUES (?)").run(version);
    db.prepare(`INSERT INTO published VALUES ('recommended',?)
      ON CONFLICT(channel) DO UPDATE SET version=excluded.version`).run(version);
    db.prepare("INSERT OR IGNORE INTO daily_recommendation_plans VALUES(?,?)").run(day, version);
    db.prepare("INSERT INTO daily_recommendations VALUES(?,?)").run(day, version);
    return { version, added: items.length };
  });
}

export function publishEdition(version: number, ids: string[]) {
  const db = readingStore();
  const row = db.prepare("SELECT channel,items FROM editions WHERE id=?").get(version);
  if (!row) throw new Error("找不到该版本");
  const items: FeedStory[] = JSON.parse(String(row.items));
  if (row.channel === "creator") {
    const [story] = items;
    if (items.length !== 1 || !isFeedStory(story) || story.creator?.type !== "article" || ids.some(id => id !== story.id))
      throw new Error("无效的连载版本");
    db.prepare("INSERT OR REPLACE INTO published_creations VALUES(?,?)").run(story.id,version);
    return version;
  }
  if (ids.length) {
    const subset = items.filter((item) => ids.includes(String(item.id)));
    if (subset.length !== new Set(ids).size) throw new Error("所选内容不属于该版本");
    return stageEdition(row.channel as Channel, subset, true);
  }
  db.prepare("INSERT OR REPLACE INTO published VALUES (?,?)").run(row.channel, version);
  return version;
}

export function withdrawnIds(): string[] {
  return readingStore()
    .prepare("SELECT id FROM withdrawn")
    .all()
    .map((row) => String(row.id));
}

export function liveEditions(excludeHot = true) {
  const db = readingStore();
  const hidden = new Set(withdrawnIds());
  const available = (item: FeedStory) => availableStory(item, hidden);
  const load = (channel: Channel, seed: FeedStory[]): FeedStory[] => {
    const row = db
      .prepare(
        "SELECT items FROM editions JOIN published ON editions.id=published.version WHERE published.channel=?",
      )
      .get(channel);
    return (row ? (JSON.parse(String(row.items)) as FeedStory[]) : seed).filter(available);
  };
  const hot = load("hot", hotEdition);
  const ranked = load("recommended", rankedStories(snapshot.picks, snapshot.asOf)).map(rankedPresentation).sort(
    (a, b) => b.ranked!.votes - a.ranked!.votes,
  );
  return { hot, withdrawn: [...hidden], recommended: composeReading(ranked, excludeHot ? hot : [], edition.filter(available)) };
}

export function creatorSeries() {
  const hidden = new Set(withdrawnIds());
  const avatar = process.env.CREATOR_AVATAR_URL?.trim();
  const result = readingStore().prepare("SELECT e.items FROM published_creations p JOIN editions e ON e.id=p.version").all()
    .flatMap(row => JSON.parse(String(row.items)) as FeedStory[])
    .filter(s => s.creator?.type === "article" && availableStory(s,hidden))
    .map(story => ({
      ...story,
      author: story.author || "作者",
      avatar: avatar || story.avatar || "",
      image: story.image,
    }));
  return result.sort((a,b) => (b.sourceCreatedAt ?? b.creator!.importedAt).localeCompare(a.sourceCreatedAt ?? a.creator!.importedAt));
}

export function releasedStories(live = liveEditions(), series = creatorSeries()) {
  const hidden = new Set(live.withdrawn);
  // A published series article can also have a ranked copy with the same work key.
  const works = new Set([...series, ...live.hot].map(workKey));
  const catalog: FeedStory[] = [];
  function add(items: FeedStory[]) {
    for (const story of items) {
      const key = workKey(story);
      if (story.hot || !availableStory(story, hidden) || works.has(key)) continue;
      works.add(key);
      catalog.push(rankedPresentation(story));
    }
  }
  add(live.recommended);
  for (const row of readingStore().prepare("SELECT items FROM released_versions JOIN editions ON editions.id=version ORDER BY version DESC").iterate())
    add(JSON.parse(String(row.items)) as FeedStory[]);
  // The bundled selection was published with the application.
  add(rankedStories(snapshot.picks, snapshot.asOf));
  return catalog;
}
