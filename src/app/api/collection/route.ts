import { randomUUID } from "node:crypto";
import { releasedCatalog } from "@/lib/released-catalog";
import { recommendationsPublishedOn } from "@/lib/reading-editions";
import { openingCatalog, PAGE_SIZE, rankSearch, searchTerms, type CatalogItem } from "@/lib/reading-order";

const headers = { "Cache-Control": "no-store" };
const searchSnapshots = new Map<string, { key: string; revision: string; items: CatalogItem[]; expires: number }>();
const searchPageSize = PAGE_SIZE * 2;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q");
  if (q !== null) {
    const terms = searchTerms(q.slice(0, 120));
    const topic = params.get("topic")?.slice(0, 80) ?? "";
    const all = params.get("all") === "1";
    const offset = Number(params.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0)
      return Response.json({ error: "搜索页码无效" }, { status: 400 });
    if (!terms.length && !topic && !all) return Response.json({ items: [], more: false }, { headers });
    const catalog = releasedCatalog();
    const key = JSON.stringify([terms, topic, all]);
    const now = Date.now();
    for (const [token, snapshot] of searchSnapshots)
      if (snapshot.expires <= now) searchSnapshots.delete(token);
    let token = params.get("snapshot");
    let snapshot = token ? searchSnapshots.get(token) : undefined;
    if (token && (!snapshot || snapshot.key !== key))
      return Response.json({ error: "本次搜索已过期，请重新搜索。" }, { status: 409, headers });
    if (!snapshot) {
      for (const [id, saved] of searchSnapshots) {
        if (saved.key === key && saved.revision === catalog.revision) { token = id; snapshot = saved; break; }
      }
      if (!snapshot) {
        token = randomUUID();
        const items = !terms.length && !topic ? catalog.items : rankSearch(catalog.searchIndex, terms, topic);
        snapshot = { key, revision: catalog.revision, items, expires: now + 600_000 };
        if (searchSnapshots.size >= 48) searchSnapshots.delete(searchSnapshots.keys().next().value!);
        searchSnapshots.set(token, snapshot);
      }
    }
    const end = offset + searchPageSize;
    const items = snapshot.items.slice(offset, end).filter(item => catalog.byId.has(item.id));
    return Response.json({ items, more: end < snapshot.items.length, snapshot: token }, { headers });
  }
  const index = params.get("index");
  if (index === "1" || index === "opening") {
    const { items } = releasedCatalog();
    if (index === "1") return Response.json(items, { headers });
    const today = recommendationsPublishedOn();
    return Response.json(openingCatalog(items.filter(item => today.has(item.work))), { headers });
  }
  const ids = params.get("ids")?.split(",") ?? [];
  if (!ids.length || ids.length > PAGE_SIZE || !ids.every(id => /^[aqznv]?\d{1,30}$/.test(id)))
    return Response.json({ error: "篇目编号无效" }, { status: 400 });
  const stories = releasedCatalog().byId;
  return Response.json(ids.flatMap(id => stories.has(id) ? [stories.get(id)] : []), { headers });
}
