import { z } from "zod";
import { beijingDay, readingStore } from "@/lib/reading-store";
import { readLimitedJson, requestAllowed } from "@/lib/server";

const eventSchema = z.strictObject({
  cohort: z.enum(["off", "control", "interest", "live"]).default("off"),
  session: z.string().regex(/^[0-9a-f]{32}$/),
  story: z.string().regex(/^[aqznv]?\d{1,30}$/),
  position: z.number().int().min(1).max(10000),
  event: z.enum(["view", "open", "save"]),
});
export async function POST(request: Request) {
  if (!requestAllowed(request)) return new Response(null, { status: 403 });
  const body = await readLimitedJson(request).catch(() => null);
  const impression = eventSchema.pick({session:true,cohort:true,story:true}).extend({
    event: z.literal("impression"), visit: z.string().regex(/^[0-9a-f]{32}$/),
    ordinal: z.number().int().min(1).max(100000), repeated: z.union([z.literal(0),z.literal(1)]),
    repeatFirst: z.union([z.literal(0),z.literal(1)]).optional(),
    repeatVersion: z.literal(2).optional(),
  }).safeParse(body);
  if (impression.success) {
    const { visit, ordinal, story, repeated, repeatFirst, repeatVersion } = impression.data;
    if (ordinal !== 1 && repeatFirst !== undefined) return new Response(null,{status:400});
    readingStore().prepare(`INSERT OR IGNORE INTO recommendation_impressions
      (day,visit,ordinal,story,repeated,repeat_first,repeat_version) VALUES(?,?,?,?,?,?,?)`)
      .run(beijingDay(),visit,ordinal,story,repeated,repeatFirst ?? null, repeatVersion ?? 1);
    return new Response(null,{status:204});
  }
  const rotation = eventSchema.pick({session:true,cohort:true}).extend({event:z.literal("rotation"),
    size:z.number().int().min(0).max(10), repeats:z.number().int().min(0).max(10), unread:z.number().int().nonnegative()}).safeParse(body);
  if (rotation.success) {
    const {session,cohort,size,repeats,unread} = rotation.data;
    if (repeats > size || size > unread) return Response.json({error:"推荐统计无效"},{status:400});
    readingStore().prepare("INSERT OR IGNORE INTO daily_rotation VALUES(?,?,?,?,?,?)").run(beijingDay(),session,cohort,size,repeats,unread);
    return new Response(null,{status:204});
  }
  const data = eventSchema.safeParse(body);
  if (!data.success) return new Response(null, { status: 400 });
  const { session, story, position, event } = data.data;
  const db = readingStore(),
    day = beijingDay();
  // Readers may open a card before the one-second exposure threshold.
  db.prepare("INSERT OR IGNORE INTO cohorts VALUES(?,?,?)").run(day, session, data.data.cohort);
  db.prepare("INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)").run(day, session, story, position, event);
  return new Response(null, { status: 204 });
}
