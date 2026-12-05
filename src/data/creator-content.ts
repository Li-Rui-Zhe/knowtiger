export const creatorLabels = { answer: "知乎回答", article: "知乎文章", pin: "知乎想法", zvideo: "视频正文" } as const;
export type CreatorType = keyof typeof creatorLabels;
export type CreatorSource = { type: CreatorType; url: string; importedAt: string; digest: string };
export type BodyBlock = { text: string } | { image: string; alt: string };

export function creatorIdentity(input: unknown) {
  if (typeof input !== "string") return null;
  const url = URL.parse(input);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const match = /^\/(?:question\/([1-9]\d{0,29})\/)?(answer|p|pin|zvideo)\/([1-9]\d{0,29})\/?$/.exec(url.pathname);
  if (!match) return null;
  const [, question, path, token] = match;
  if (question && path !== "answer") return null;
  if (url.hostname !== "www.zhihu.com" && !(url.hostname === "zhuanlan.zhihu.com" && path === "p")) return null;
  const type: CreatorType = path === "p" ? "article" : path as CreatorType;
  return { type, token, id: { answer: "a", article: "z", pin: "n", zvideo: "v" }[type] + token,
    url: url.origin + url.pathname.replace(/\/$/, ""), answerPath: question ? question + "/answer/" + token : undefined };
}
export function creatorImage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const url = URL.parse(value);
  return !!url && url.protocol === "https:" && !url.username && !url.password && !url.port && /^pic[a-z0-9]*\.zhimg\.com$/.test(url.hostname);
}
export function articleCover(blocks: BodyBlock[]) {
  for (const block of blocks) {
    if ("image" in block && creatorImage(block.image)) return block.image;
  }
  return "";
}

export function isBody(value: unknown): value is BodyBlock[] {
  return Array.isArray(value) && value.length > 0 && value.every(block => block && typeof block === "object" &&
    (typeof block.text === "string" && block.text.trim() || creatorImage(block.image) && typeof block.alt === "string"));
}
