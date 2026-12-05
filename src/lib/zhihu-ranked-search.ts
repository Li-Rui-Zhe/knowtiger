/** Official Zhihu Search HTTP parameters. The MCP search tool has no sort argument. */
export function rankedSearchUrl(query: string, votes: boolean | { min: number; max?: number } = false) {
  const url = new URL("https://developer.zhihu.com/api/v1/content/zhihu_search");
  url.searchParams.set("Query", query);
  url.searchParams.set("Count", "10");
  const range = votes === true ? { min: 1000 } : votes;
  url.searchParams.set("SortBy", range ? `VoteUpCount:desc:(${range.min},${range.max ?? ""})` : "VoteUpCount:desc");
  return url;
}

export function recentSearchUrl(query: string, day: string, days: 7 | 30 = 30) {
  const url = rankedSearchUrl(query);
  const midnight = Date.parse(day + "T00:00:00+08:00") / 1000;
  url.searchParams.set("SortBy", `CreateTime:none:(${midnight - (days - 1) * 86400},${midnight + 86400 - 1})`);
  return url;
}
