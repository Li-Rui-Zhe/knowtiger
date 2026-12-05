import { acquireIpRequest, acquireLiveRequest, readLimitedJson, requestAllowed } from "@/lib/server";
import { beijingDay, BudgetError, countOperation, cachedReading, withFreeQuota } from "@/lib/reading-store";
import { discover, DiscoveryError, discoveryInput } from "@/lib/zhihu-discovery";

export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!requestAllowed(request)) return Response.json({ error: "请从本站发起查询。" }, { status: 403 });
  try { acquireIpRequest(request); } catch { return Response.json({ error: "请求过于频繁，请稍后再试。" }, { status: 429 }); }
  const input = discoveryInput.safeParse(await readLimitedJson(request).catch(() => null));
  if (!input.success) return Response.json({ error: "查询参数有误。" }, { status: 400 });
  const secret = process.env.ZHIHU_ACCESS_SECRET?.trim();
  let release: (() => void) | undefined;
  try {
    if (!secret) return Response.json(await discover(input.data, secret, request.signal));
    const data = input.data;
    const group = data.kind === "answers" ? "question_discovery" : data.kind === "search" ? "zhihu_search" : "hot_list";
    const day = beijingDay();
    const key = JSON.stringify([day, data]);
    const result = await cachedReading(key, data.kind === "hot" ? 900000 : 86400000, async () => {
      try { release = acquireLiveRequest(); }
      catch { throw new DiscoveryError("当前请求较多，请稍后重试。",429); }
      return withFreeQuota(group,secret,() => discover(data,secret));
    }, group);
    if (data.kind === "answers") {
      for (const item of result.items) item.collectedOn ??= day;
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BudgetError) {
      countOperation(input.data.kind + "_budget_blocked");
      return Response.json({error:error.message}, {status:429});
    }
    if (error instanceof DiscoveryError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "知乎连接失败或数据格式有变，可稍后重试。" }, { status: 502 });
  } finally { release?.(); }
}
