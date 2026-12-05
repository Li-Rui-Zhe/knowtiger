import { creatorSeries, liveEditions, releasedStories } from "./reading-editions";
import { catalogItem, indexSearchItem } from "./reading-order";
import { readingStore } from "./reading-store";

function buildCatalog(revision: string) {
  const live = liveEditions();
  const series = creatorSeries();
  const stories = releasedStories(live, series);
  const items = stories.map(catalogItem);
  return {
    revision, live, series, stories, items,
    byId: new Map(stories.map(story => [String(story.id), story])),
    searchIndex: items.map(indexSearchItem),
    topics: [...new Set(items.map(item => item.topic))],
  };
}

let catalog: ReturnType<typeof buildCatalog> | undefined;

export function releasedCatalog() {
  const db = readingStore();
  db.exec("BEGIN");
  try {
    // An edition's contents are immutable. Detect changes from workers and admin commands using the small publication tables.
    const revision = JSON.stringify(db.prepare(`SELECT
      (SELECT json_group_array(version) FROM (SELECT version FROM released_versions ORDER BY version)) AS released,
      (SELECT json_group_array(version) FROM (SELECT version FROM published ORDER BY channel)) AS published,
      (SELECT json_group_array(version) FROM (SELECT version FROM published_creations ORDER BY story_id)) AS creators,
      (SELECT json_group_array(id) FROM (SELECT id FROM withdrawn ORDER BY id)) AS withdrawn`).get());
    if (catalog?.revision !== revision) catalog = buildCatalog(revision);
    db.exec("COMMIT");
    return catalog;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
