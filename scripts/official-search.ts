import { z } from "zod";
import { zhihuHeaders } from "../src/lib/server";

const responseBody = z.object({ Code: z.literal(0), Data: z.object({ Items: z.array(z.unknown()) }) });

export async function officialSearch(url: URL, token: string) {
  const response = await fetch(url, {
    headers: zhihuHeaders(token),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("知乎搜索请求失败，HTTP " + response.status);
  return responseBody.parse(await response.json()).Data.Items;
}
