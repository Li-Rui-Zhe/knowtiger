import { readingStore, transaction } from "../src/lib/reading-store";

type Query = { query: string; topic: string; range: { min: number } };

export function queryReport() {
  return readingStore().prepare(`WITH released AS (
    SELECT DISTINCT CASE WHEN json_extract(j.value,'$.answerPath') IS NULL THEN json_extract(j.value,'$.id')
      ELSE 'q'||substr(json_extract(j.value,'$.answerPath'),1,instr(json_extract(j.value,'$.answerPath'),'/')-1) END AS work
    FROM released_versions JOIN editions ON editions.id=version, json_each(editions.items) AS j
  ), credits AS (
    SELECT o.query,o.band,count(*) AS published FROM discovery_origin o JOIN released r USING(work) GROUP BY o.query,o.band
  ) SELECT s.query,s.band,s.calls,s.fresh,coalesce(c.published,0) AS published,s.last_day
    FROM query_stats s LEFT JOIN credits c USING(query,band)
    ORDER BY published DESC,fresh DESC,calls ASC`).all();
}

// Freeze the allocation for the day, including restarts. Every third slot explores the rotating queue.
let cached: { day: string; start: number; indices: number[] } | undefined;
export function allocatedQuery(queries: Query[], day: string, cursor: number) {
  if (cached?.day !== day) cached = transaction(db => {
    const row = db.prepare("SELECT start,indices FROM search_plans WHERE day=?").get(day);
    if (row) return { day, start: Number(row.start), indices: JSON.parse(String(row.indices)) as number[] };
    const report = new Map(queryReport().map(r => [r.query + "/" + r.band, r]));
    const rotate = queries.map((_, i) => (cursor + i) % queries.length);
    const score = (i: number) => {
      const q = queries[i], r = report.get(q.query + "/" + q.range.min);
      return r ? (Number(r.published) + 1) / (Number(r.calls) + 4) : 0.25;
    };
    const ranked = [...rotate].sort((a,b) => score(b) - score(a));
    const used = new Set<number>();
    let explore = 0, exploit = 0;
    while (used.size < queries.length) {
      while (used.has(rotate[explore])) explore++;
      while (used.has(ranked[exploit])) exploit++;
      used.add(used.size % 3 === 0 ? rotate[explore] : ranked[exploit]);
    }
    const indices = [...used];
    db.prepare("INSERT INTO search_plans VALUES(?,?,?)").run(day,cursor,JSON.stringify(indices));
    db.prepare("DELETE FROM search_plans WHERE day<?").run(day);
    return { day, start: cursor, indices };
  });
  return cached.indices[(cursor - cached.start) % cached.indices.length];
}
