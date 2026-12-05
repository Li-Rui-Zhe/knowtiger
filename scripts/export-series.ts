import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import { isBody } from "../src/data/creator-content";
import { creatorSeries } from "../src/lib/reading-editions";
import { readingStore } from "../src/lib/reading-store";

loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const series = creatorSeries();
const bodies = new Map<string, string>();
const readBody = readingStore().prepare("SELECT blocks FROM creator_bodies WHERE digest=?");
for (const story of series) {
  const digest = story.creator!.digest;
  const blocks = readBody.get(digest)?.blocks;
  if (typeof blocks !== "string" || !isBody(JSON.parse(blocks)) ||
      createHash("sha256").update(blocks).digest("hex") !== digest) {
    throw new Error("连载正文缺失或无效：" + story.id);
  }
  bodies.set(digest + ".json", blocks);
}

const output = resolve(".cache/creator-export");
const dir = resolve(output, "series");
mkdirSync(dir, { recursive: true });
for (const [file, blocks] of bodies) writeFileSync(resolve(dir, file), blocks);
writeFileSync(resolve(output, "series-edition.json"), JSON.stringify(series, null, 2) + "\n");
for (const file of readdirSync(dir)) {
  if (/^[0-9a-f]{64}\.json$/.test(file) && !bodies.has(file)) rmSync(resolve(dir, file));
}
console.log("已导出", series.length, "篇前端连载到", output);
