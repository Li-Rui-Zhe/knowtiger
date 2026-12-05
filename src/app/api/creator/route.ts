import { creatorSeries } from "@/lib/reading-editions";
import { readingStore } from "@/lib/reading-store";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  const source = creatorSeries().find(s => s.id === id)?.creator;
  const body = source && readingStore().prepare("SELECT blocks FROM creator_bodies WHERE digest=?").get(source.digest);
  if (!body) return Response.json({ error:"作品暂不可读" },{status:404,headers:{"Cache-Control":"no-store"}});
  return new Response(String(body.blocks),{headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
}
