import { z } from "zod";
import { beijingDate } from "../data/feed-story";
import { cleanText } from "./engine";
import { rankedSearchUrl } from "./zhihu-ranked-search";
import { zhihuHeaders } from "./server";
import snapshot from "../data/zhihu-hot-snapshot.json";

export const discoveryInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hot") }),
  z.strictObject({ kind: z.literal("search"), query: z.string().trim().min(1).max(100) }),
  z.strictObject({ kind: z.literal("answers"), questionId: z.string().regex(/^[1-9]\d{0,29}$/), offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0) }),
]);
export type DiscoveryInput = z.input<typeof discoveryInput>;
export type DiscoveryItem = { title: string; url: string; detail?: string; meta?: string; thumbnail?: string; collectedOn?: string };
export type DiscoveryResult = {
  mode: "live" | "archive";
  items: DiscoveryItem[];
  asOf?: string;
  source?: string;
  nextOffset?: number;
};
export class DiscoveryError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const envelope = z.object({ Code: z.number(), Data: z.unknown().optional() });
const hotItems = z.object({ Items: z.array(z.object({ Title: z.string(), Url: z.string(), ThumbnailUrl: z.string(), Summary: z.string() })) });
const searchItems = z.object({ Items: z.array(z.object({ Title: z.string(), Url: z.string(), ContentText: z.string(), AuthorName: z.string(), VoteUpCount: z.number().int().nonnegative() })) });
const answerItems = z.object({
  Items: z.array(z.object({ Url: z.string(), Summary: z.string() })),
  Paging: z.object({ IsEnd: z.boolean(), NextOffset: z.number().int().nonnegative().optional() }),
});

function allowedUrl(value: string, domain: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (url.hostname === domain || url.hostname.endsWith("." + domain));
  } catch { return false; }
}
export async function discover(input: z.output<typeof discoveryInput>, secret: string | undefined, signal?: AbortSignal): Promise<DiscoveryResult> {
  if (!secret) {
    if (input.kind !== "hot") throw new DiscoveryError("尚未配置知乎开放平台凭证。", 503);
    return { mode: "archive", asOf: snapshot.asOf, source: snapshot.source, items: snapshot.items.map(s => ({ title: s.title, url: s.url, meta: s.heat })) };
  }
  const url = input.kind === "search" ? rankedSearchUrl(input.query) : new URL(
    "https://developer.zhihu.com/api/v1/content/" + (input.kind === "hot" ? "hot_list" : "question_answers")
  );
  if (input.kind === "hot") url.searchParams.set("Limit", "20");
  if (input.kind === "answers") {
    url.searchParams.set("QuestionUrl", "https://www.zhihu.com/question/" + input.questionId);
    url.searchParams.set("Offset", String(input.offset));
    url.searchParams.set("Limit", "10");
  }
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(url, {
    headers: zhihuHeaders(secret), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: "no-store", redirect: "error",
  });
  if (!response.ok) throw new DiscoveryError(response.status === 429 ? "知乎请求已限流，稍后可以重试。" : "知乎开放平台暂未返回可用数据。", response.status === 429 ? 429 : 502);
  const body = envelope.parse(await response.json());
  if (body.Code === 20001) throw new DiscoveryError("知乎凭证未通过验证，请检查服务端配置。", 502);
  if ([30001,30002,30003].includes(body.Code)) throw new DiscoveryError("知乎额度或调用频率受限，请稍后重试。", 429);
  if (body.Code !== 0) throw new DiscoveryError("知乎没有完成本次查询。", 502);
  let items: DiscoveryItem[];
  let nextOffset: number | undefined;
  if (input.kind === "hot") {
    items = hotItems.parse(body.Data).Items.map(s => ({
      title: cleanText(s.Title), url: s.Url, detail: cleanText(s.Summary).slice(0,280),
      thumbnail: allowedUrl(s.ThumbnailUrl, "zhimg.com") ? s.ThumbnailUrl : undefined,
    }));
  } else if (input.kind === "search") {
    items = searchItems.parse(body.Data).Items.map(s => ({ title: cleanText(s.Title), url: s.Url, detail: cleanText(s.ContentText).slice(0,440), meta: [cleanText(s.AuthorName), s.VoteUpCount + " 赞同"].filter(Boolean).join(" · ") }));
  } else {
    const data = answerItems.parse(body.Data);
    items = data.Items.map(s => ({ title: cleanText(s.Summary), url: s.Url, collectedOn: beijingDate(new Date().toISOString()) }));
    if (!data.Paging.IsEnd) {
      nextOffset = data.Paging.NextOffset;
      if (nextOffset === undefined || nextOffset <= input.offset) throw new DiscoveryError("知乎返回的分页信息不完整，请稍后重试。", 502);
    }
  }
  return { mode: "live", items: items.filter(s => s.title && allowedUrl(s.url, "zhihu.com")), nextOffset };
}
