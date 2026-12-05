/** 清洗知乎返回中的 HTML 片段。 */
export function cleanText(text: string) {
  return text.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

/** 只接受 http/https 链接，其余一律丢弃。 */
export function safeUrl(input?: string): string | undefined {
  if (!input) return undefined;
  try {
    const url = new URL(input);
    return ["https:", "http:"].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
}
