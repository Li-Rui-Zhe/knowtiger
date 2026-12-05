import { isFeedStory, workKey, type FeedStory } from "../data/feed-story";
import type { CatalogItem } from "../lib/reading-order";
import { readStaticCatalog, readStaticEdition, readStaticRecommendationPage, type StaticEdition } from "../lib/static-edition";

async function json(url: string, signal?: AbortSignal, cache: RequestCache = "no-store", credentials: RequestCredentials = "omit") {
  const response = await fetch(url, { credentials, cache, signal });
  if (!response.ok) throw new Error("精选加载失败");
  return response.json();
}

const staticManifest = () => new URL("/demo-data/latest.json", location.href);
const manifestReuseMs = 60_000;
let lastManifest: { edition: StaticEdition; checkedAt: number } | undefined;
let manifestRequest: Promise<StaticEdition> | undefined;

export function loadStaticEdition(refresh = false): Promise<StaticEdition> {
  if (manifestRequest) return manifestRequest;
  if (!refresh && lastManifest && Date.now() - lastManifest.checkedAt < manifestReuseMs)
    return Promise.resolve(lastManifest.edition);
  manifestRequest = json(staticManifest().href, AbortSignal.timeout(8000), refresh ? "no-cache" : "default", "same-origin")
    .then(value => {
      const edition = readStaticEdition(value);
      lastManifest = { edition, checkedAt: Date.now() };
      return edition;
    }).finally(() => { manifestRequest = undefined; });
  return manifestRequest;
}

export async function staticArchive(signal?: AbortSignal) {
  const manifest = staticManifest();
  let latest = await loadStaticEdition();
  signal?.throwIfAborted();
  let digest = latest.archivePacked ?? latest.archive;
  if (!digest) return latest.catalog ?? [];
  const read = (digest: string) => fetch(new URL("archive/" + digest + ".json", manifest), { credentials: "omit", signal });
  let response = await read(digest);
  if (response.status === 404) {
    const updated = await loadStaticEdition(true);
    const replacement = updated.archivePacked ?? updated.archive;
    if (replacement !== digest) {
      latest = updated;
      digest = replacement;
      if (!digest) return latest.catalog ?? [];
      response = await read(digest);
    }
  }
  if (!response.ok) throw new Error("精选归档加载失败");
  const hidden = new Set([...latest.withdrawn, ...latest.hot.map(workKey), ...(latest.series ?? []).map(workKey)]);
  return readStaticCatalog(await response.json()).filter(item => !hidden.has(item.id) && !hidden.has(item.work));
}

export async function staticRecommendations(feed: StaticEdition, signal: AbortSignal) {
  return feed.recommendationArchive
    ? readStaticCatalog(await json(new URL("archive/" + feed.recommendationArchive + ".json", staticManifest()).href, signal, "default"))
    : feed.catalog;
}

export async function staticRecommendationPage(digest: string, signal: AbortSignal) {
  const page = readStaticRecommendationPage(await json(
    new URL("collection/" + digest + ".json", staticManifest()).href, signal, "default"));
  if (page.next === digest) throw new Error("推荐分页重复");
  return page;
}

export async function fetchCards(entries: CatalogItem[], signal?: AbortSignal): Promise<FeedStory[]> {
  if (!entries.length) return [];
  async function cards(url: string, cache?: RequestCache) {
    const items: unknown = await json(url, signal, cache);
    if (!Array.isArray(items) || !items.every(isFeedStory)) throw new Error("精选内容无效");
    return items;
  }
  const manifest = staticManifest();
  async function readPages(rows: CatalogItem[]) {
    const pages = [...new Set(rows.map(i => i.page))];
    const batches = await Promise.all(pages.map(page => {
      if (!page || !/^[0-9a-f]{64}$/.test(page)) throw new Error("精选索引无效");
      return cards(new URL("collection/" + page + ".json", manifest).href, "default");
    }));
    const byId = new Map(batches.flat().map(s => [String(s.id),s]));
    return rows.flatMap(i => byId.get(i.id) ?? []);
  }
  try { return await readPages(entries); }
  catch (error) {
    if (signal?.aborted) throw error;
    const byId = new Map((await staticArchive(signal)).map(i => [i.id,i]));
    return readPages(entries.flatMap(i => byId.get(i.id) ?? []));
  }
}
