import { z } from "zod";
import { quizEditionDay } from "@/lib/feed-presentation";
import { quizReportReasons } from "@/lib/quiz-report";
import { readingStore } from "@/lib/reading-store";
import { acquireIpRequest, readLimitedJson, requestAllowed } from "@/lib/server";

const reportSchema = z.strictObject({
  day: z.string().refine(day => quizEditionDay(day) !== undefined),
  work: z.string().regex(/^[aqznv]?\d{1,30}$/),
  reporter: z.string().uuid(),
  reason: z.enum(Object.keys(quizReportReasons) as [keyof typeof quizReportReasons, ...Array<keyof typeof quizReportReasons>]),
});

function cors(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== process.env.QUIZ_REPORT_ALLOWED_ORIGIN?.trim()) return undefined;
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
}

export function OPTIONS(request: Request) {
  const headers = cors(request);
  if (!headers) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { ...headers,
    "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });
}

export async function POST(request: Request) {
  const headers = cors(request);
  if (!requestAllowed(request) && (!headers || !request.headers.get("content-type")?.includes("application/json")))
    return new Response(null, { status: 403 });
  try { acquireIpRequest(request); } catch { return new Response(null, { status: 429, headers }); }
  const data = reportSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!data.success) return new Response(null, { status: 400, headers });
  const { day, work, reporter, reason } = data.data;
  const db = readingStore();
  const todayReports = Number((db.prepare("SELECT COUNT(*) AS n FROM quiz_reports WHERE reported >= ?").get(Date.now() - 86_400_000) as { n?: number })?.n ?? 0);
  if (todayReports >= 2000) return new Response(null, { status: 429, headers });
  const saved = db.prepare(`INSERT INTO quiz_reports(day,work,reporter,reason,reported)
    SELECT ?,?,?,?,? WHERE EXISTS(
      SELECT 1 FROM quiz_items WHERE day=? AND work=? AND day IN (SELECT day FROM quiz_editions ORDER BY day DESC LIMIT 30)
    ) ON CONFLICT(day,work,reporter) DO UPDATE SET reason=excluded.reason,reported=excluded.reported`)
    .run(day, work, reporter, reason, Date.now(), day, work);
  return new Response(null, { status: saved.changes ? 204 : 404, headers });
}
