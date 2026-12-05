import { availableStory, workKey } from "@/data/feed-story";
import { creatorSeries, liveEditions } from "@/lib/reading-editions";
import { cachedDailyPage, recentDate } from "@/lib/daily-feed";

export async function GET(request: Request) {
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !recentDate(before)) return Response.json({ error: "日期超出选读范围" }, { status: 400 });
  try {
    const page = await cachedDailyPage(before ?? undefined);
    const next = page.next && recentDate(page.next) ? page.next : null;
    const { hot, withdrawn } = liveEditions();
    const hidden = new Set([...withdrawn, ...hot.map(workKey), ...creatorSeries().map(workKey)]);
    const items = page.items.filter(s => availableStory(s, hidden));
    return Response.json({ items, next }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "日报暂时无法连接" }, { status: 502 });
  }
}
