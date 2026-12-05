let windowStart = Date.now();
let requestCount = 0;
let active = 0;

/** 单进程内的读侧限流：每分钟最多 12 次、最多 3 个并发。 */
export function acquireLiveRequest() {
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; requestCount = 0; }
  const limit = Number(process.env.LIVE_REQUESTS_PER_MINUTE || 12);
  if (requestCount >= (Number.isFinite(limit) && limit > 0 ? limit : 12) || active >= 3) throw new Error("请求较多，请稍后再试。");
  requestCount++; active++;
  return () => { active = Math.max(0, active - 1); };
}

const ipWindows = new Map<string, { start: number; count: number }>();

/** 每个来源 IP 每分钟的写请求上限，防止单个脚本把额度或数据表刷满。 */
export function acquireIpRequest(request: Request) {
  const limit = Number(process.env.REQUESTS_PER_MINUTE_PER_IP || 30);
  if (!Number.isFinite(limit) || limit <= 0) return;
  const ip = request.headers.get("cf-connecting-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "local";
  const now = Date.now();
  const bucket = ipWindows.get(ip);
  if (!bucket || now - bucket.start > 60_000) ipWindows.set(ip, { start: now, count: 1 });
  else if (bucket.count >= limit) throw new Error("请求过于频繁，请稍后再试。");
  else bucket.count++;
  if (ipWindows.size > 5000) for (const [key, value] of ipWindows) if (now - value.start > 60_000) ipWindows.delete(key);
}

export function requestAllowed(request: Request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  // Next 在本地可能用 localhost 重建 URL；用实际 Host 保持 127.0.0.1 的同源请求可用。
  const host = request.headers.get("host");
  const publicOrigin = host ? `${url.protocol}//${host}` : url.origin;
  if (origin && origin !== publicOrigin) return false;
  // 浏览器会带 Sec-Fetch-Site；跨站请求直接拒绝。命令行客户端不带该头，交给 IP 限流兜底。
  const site = request.headers.get("sec-fetch-site");
  if (site && site === "cross-site") return false;
  return request.headers.get("content-type")?.includes("application/json") === true;
}

export async function readLimitedJson(request: Request) {
  const reader = request.body?.getReader(); if (!reader) throw new Error("请求内容为空。");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 160_000) { await reader.cancel(); throw new Error("内容过长。"); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function zhihuHeaders(secret: string) {
  return {
    Authorization: `Bearer ${secret}`,
    "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
    "Content-Type": "application/json",
  };
}
