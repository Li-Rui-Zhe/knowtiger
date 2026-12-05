import { createHash } from "node:crypto";
import { parse, HTMLElement, TextNode, type Node } from "node-html-parser";
import { z } from "zod";
import { articleCover, creatorIdentity, creatorImage, creatorLabels, type BodyBlock } from "../data/creator-content";
import { isFeedStory, type FeedStory } from "../data/feed-story";
import { zhihuHeaders } from "./server";
import { BudgetError, readingStore, transaction, withFreeQuota } from "./reading-store";

class CreatorError extends Error {
  constructor(readonly code: number) {
    super(({10001:"链接无效、非本人作品或正文不可用",20001:"创作凭证未获授权",30001:"调用频率或当日额度受限",30002:"创作次数已用尽",30003:"平台拒绝了本次请求",90001:"知乎服务暂不可用"} as Record<number,string>)[code] ?? "创作接口返回异常");
  }
}

async function getData(url: URL, secret: string) {
  const response = await fetch(url, { headers: zhihuHeaders(secret), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000) });
  const body = await response.json();
  if (Number.isInteger(body?.Code) && body.Code !== 0) throw new CreatorError(body.Code);
  if (!response.ok || body?.Code !== 0) throw new Error("知乎未返回有效作品数据");
  return body.Data as unknown;
}

export function readBody(html: string): BodyBlock[] {
  const root = parse(html);
  const result: BodyBlock[] = [];
  let text = "";
  function flush() {
    if (text.trim()) result.push({ text: text.trim() });
    text = "";
  }
  function visit(node: Node) {
    if (node instanceof TextNode) { text += node.text; return; }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.rawTagName?.toLowerCase();
    if (["script","style","iframe","object","svg","template","noscript","form"].includes(tag)) return;
    if (tag === "br") { text += "\n"; return; }
    if (tag === "img") {
      const alt = node.getAttribute("alt") ?? "";
      const url = ["data-original","data-actualsrc","src"].map(key => node.getAttribute(key)).find(creatorImage);
      if (url) { flush(); result.push({ image: url, alt }); } else text += alt;
      return;
    }
    const block = /^(p|div|blockquote|li|h[1-6]|pre|section|tr|figure|figcaption)$/.test(tag);
    if (block) flush();
    for (const child of node.childNodes) visit(child);
    if (block) flush();
  }
  for (const child of root.childNodes) visit(child);
  flush();
  return result;
}

const detail = z.object({ ContentType: z.enum(["answer","article","pin","zvideo"]), ContentToken: z.string(), Url: z.string(), Title: z.string(), Body: z.string() });
export async function importCreation(link: string, secret: string, createdAt?: number, listTitle?: string) {
  const requested = creatorIdentity(link);
  if (requested?.type !== "article") throw new Error("作者连载只接受知乎专栏文章链接");
  const url = new URL("https://developer.zhihu.com/api/v1/user/content_detail");
  url.searchParams.set("ContentUrl", requested.url);
  const data = await withFreeQuota("creator", secret, async () => detail.parse(await getData(url, secret)));
  const actual = creatorIdentity(data.Url);
  if (!actual || actual.id !== requested.id || actual.type !== data.ContentType || actual.token !== data.ContentToken ||
      actual.answerPath && requested.answerPath && actual.answerPath !== requested.answerPath) throw new Error("返回的作品与请求不符");
  const source = !actual.answerPath && requested.answerPath ? requested : actual;
  const blocks = readBody(data.Body);
  if (!blocks.length) throw new CreatorError(10001);
  const json = JSON.stringify(blocks), digest = createHash("sha256").update(json).digest("hex");
  const sample = blocks.find(block => "text" in block);
  const title = data.Title.trim() || listTitle?.trim() || (sample && "text" in sample ? sample.text.slice(0,48) : creatorLabels[actual.type]);
  const excerpt = sample && "text" in sample ? sample.text.slice(0,240) : title;
  const story: FeedStory = { id: source.id, answerPath: source.answerPath, author: "", avatar: "", headline: title, question: title, topic: "作者连载",
    image: articleCover(blocks), photoUrl: source.url, photoCredit: "", excerpt, caption: excerpt.slice(0,94), opening: "", reveal: "",
    sourceCreatedAt: createdAt && createdAt > 0 && createdAt <= Date.now()/1000 ? new Date(createdAt*1000).toISOString() : undefined,
    creator: { type: source.type, url: source.url, digest, importedAt: new Date().toISOString() } };
  if (!isFeedStory(story)) throw new Error("作品未通过入库校验");
  return transaction(db => {
    const previous = db.prepare("SELECT id,items FROM editions WHERE channel='creator' AND json_extract(items,'$[0].id')=? ORDER BY id DESC LIMIT 1").get(source.id);
    if (previous) {
      const [old] = JSON.parse(String(previous.items)) as FeedStory[];
      story.sourceCreatedAt ??= old.sourceCreatedAt;
      if (old.creator?.digest === digest && old.headline === title && old.image === story.image && old.sourceCreatedAt === story.sourceCreatedAt && old.creator.url === source.url) return Number(previous.id);
    }
    db.prepare("INSERT OR IGNORE INTO creator_bodies VALUES(?,?)").run(digest,json);
    return Number(db.prepare("INSERT INTO editions(channel,created,items) VALUES('creator',?,?)").run(story.creator!.importedAt,JSON.stringify([story])).lastInsertRowid);
  });
}

const pageSchema = z.object({ Items: z.array(z.object({ ContentType: z.string(), Url: z.string(), CreatedAt: z.number().int().optional(), Title: z.string().optional() })),
  Paging: z.object({ IsEnd: z.boolean(), NextOffset: z.union([z.string(),z.number().int().safe()]).optional() }) });
export async function importAllCreations(secret: string) {
  const counts = { listed: 0, imported: 0, existing: 0, skippedOtherTypes: 0, unavailable: 0 };
  const seen = new Set<string>();
  let offset = "0";
  for (;;) {
    const url = new URL("https://developer.zhihu.com/api/v1/user/contents");
    url.search = new URLSearchParams({ ContentType:"article", Limit:"50", Offset:offset, SortField:"ts", SortOrder:"desc" }).toString();
    const page = await withFreeQuota("user_data",secret,async () => pageSchema.parse(await getData(url,secret)));
    for (const item of page.Items) {
      counts.listed++;
      if (item.ContentType !== "article") { counts.skippedOtherTypes++; continue; }
      const source = creatorIdentity(item.Url);
      if (!source || source.type !== item.ContentType) { counts.unavailable++; continue; }
      if (seen.has(source.id)) continue;
      seen.add(source.id);
      if (readingStore().prepare("SELECT 1 FROM editions WHERE channel='creator' AND json_extract(items,'$[0].id')=? LIMIT 1").get(source.id)) { counts.existing++; continue; }
      try { await importCreation(source.url,secret,item.CreatedAt,item.Title); counts.imported++; }
      catch (e) { if (e instanceof CreatorError && e.code === 10001) counts.unavailable++; else throw e; }
    }
    if (page.Paging.IsEnd) return counts;
    const next = String(page.Paging.NextOffset);
    if (!/^\d+$/.test(next) || BigInt(next) <= BigInt(offset)) throw new Error("作品清单分页异常，已保存完成的作品");
    offset = next;
  }
}
export function importError(error: unknown) {
  return error instanceof CreatorError || error instanceof BudgetError ? error.message :
    error instanceof Error && !(error instanceof z.ZodError) ? error.message.replace(/Bearer\s+\S+/gi,"凭证") : "知乎作品数据格式不符";
}
